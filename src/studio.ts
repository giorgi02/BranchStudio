import { randomBytes } from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { Actions } from './actions';
import { FileIconProvider } from './fileIcons';
import { Git, GitError } from './git';
import type { ApiRepository, GitApi, GitExtension } from './gitApi';
import type { Action, CommitDetails, Prefs, Snapshot, ToHost, ToWebview, View } from './shared/protocol';

const PAGE = 400;
const MAX_OUTGOING = 1000;
const PREFS_KEY = 'branchStudio.prefs';
const EMPTY_SCHEME = 'branch-studio-empty';

interface Repo {
  api: ApiRepository;
  git: Git;
  root: string;
  snapshot?: Snapshot;
  view: View;
  /** The commits the loaded history starts from; paging must not follow moving branches. */
  tips: string[];
  loaded: number;
  hasMore: boolean;
  /** What the loaded history depends on. */
  signature?: string;
  subscription: vscode.Disposable;
}

/** A page that is connected to the shared state. */
interface Page {
  webview: vscode.Webview;
  isVisible(): boolean;
  /** The page has loaded and listens for messages. */
  ready: boolean;
}

/**
 * The state behind both pages: the Branches view in the side bar and the
 * history tab in the editor area. Either can exist without the other.
 */
export class Studio implements vscode.WebviewViewProvider, vscode.WebviewPanelSerializer, vscode.Disposable {
  static readonly viewId = 'branchStudio.branches';
  static readonly panelType = 'branchStudio';

  private readonly disposables: vscode.Disposable[] = [];
  private readonly actions: Actions;
  private readonly fileIcons: FileIconProvider;
  private api?: GitApi;
  private sidebar?: Page;
  private tab?: Page & { panel: vscode.WebviewPanel };
  private repo?: Repo;
  private wantedRoot?: string;
  private details?: CommitDetails;
  private detailsSeq = 0;
  private historySeq = 0;
  private loadingMore = false;
  private refreshing?: Promise<void>;
  private refreshAgain = false;
  private stale = false;
  private timer?: NodeJS.Timeout;

  constructor(private readonly context: vscode.ExtensionContext, private readonly output: vscode.OutputChannel) {
    this.actions = new Actions(output, {
      post: m => (m.type === 'notice' ? this.notify(m.kind, m.text) : this.post(m)),
      refresh: () => this.refresh(),
      showHead: () => this.showHead(),
      showTab: () => this.openTab(true)
    });
    this.fileIcons = new FileIconProvider(line => output.appendLine(line));
    this.disposables.push(
      // The Git extension is slow to notice changes made while the window is in the background.
      vscode.window.onDidChangeWindowState(e => {
        if (e.focused) this.scheduleRefresh();
      }),
      vscode.workspace.onDidChangeConfiguration(e => {
        if (e.affectsConfiguration('branchStudio')) this.postInit(this.tab);
        if (e.affectsConfiguration('workbench.iconTheme') || e.affectsConfiguration('files.associations')) this.updateFileIcons();
      }),
      vscode.window.onDidChangeActiveColorTheme(() => this.updateFileIcons()),
      vscode.extensions.onDidChange(() => this.updateFileIcons()),
      vscode.workspace.registerTextDocumentContentProvider(EMPTY_SCHEME, { provideTextDocumentContent: () => '' })
    );
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.repo?.subscription.dispose();
    this.repo = undefined;
    for (const d of this.disposables) d.dispose();
  }

  /** Connects to the built-in Git extension; returns undefined when it is not usable. */
  private async connect(): Promise<GitApi | undefined> {
    if (this.api) return this.api;
    let api: GitApi;
    try {
      api = (await vscode.extensions.getExtension<GitExtension>('vscode.git')!.activate()).getAPI(1);
    } catch {
      // getAPI throws when `git.enabled` is false or git is not installed.
      void vscode.window.showErrorMessage('Branch Studio needs the built-in Git extension. Check that Git is installed and "git.enabled" is on.');
      return undefined;
    }
    if (this.api) return this.api; // another call was faster
    this.api = api;
    const editor = vscode.window.activeTextEditor;
    this.wantedRoot ??= editor && api.getRepository(editor.document.uri)?.rootUri.fsPath;
    this.disposables.push(api.onDidOpenRepository(() => this.selectRepo()), api.onDidCloseRepository(() => this.selectRepo()));
    this.selectRepo();
    return api;
  }

  // --- Pages ----------------------------------------------------------------

  /** Shows the branches and the history, for one repository when `root` is given. */
  async open(root?: vscode.Uri): Promise<void> {
    if (root) this.wantedRoot = root.fsPath;
    this.openTab(true);
    await vscode.commands.executeCommand(`${Studio.viewId}.focus`);
    if (root && this.api) this.selectRepo();
  }

  async newBranch(): Promise<void> {
    if (!this.repo?.snapshot) return this.open();
    await this.runAction({ name: 'newBranch' });
  }

  async fetch(): Promise<void> {
    await this.runAction({ name: 'fetch' });
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    const page: Page = { webview: view.webview, isVisible: () => view.visible, ready: false };
    this.sidebar = page;
    view.onDidChangeVisibility(() => {
      if (!view.visible) return;
      if (this.stale) this.scheduleRefresh();
      this.openTab(true);
    });
    view.onDidDispose(() => {
      if (this.sidebar === page) this.sidebar = undefined;
    });
    this.load(page, 'sidebar');
    // At startup VS Code may restore this view before a history tab in the background. Leave that tab alone.
    if (!savedTabs().length) this.openTab(true);
  }

  async deserializeWebviewPanel(panel: vscode.WebviewPanel): Promise<void> {
    this.tab?.panel.dispose();
    this.attachTab(panel);
  }

  private openTab(preserveFocus: boolean): void {
    if (this.tab) {
      if (!this.tab.panel.visible) this.tab.panel.reveal(undefined, preserveFocus);
      return;
    }
    // A tab that VS Code restored but has not loaded cannot be shown from here, so replace it.
    const saved = savedTabs();
    this.attachTab(vscode.window.createWebviewPanel(
      Studio.panelType, 'Branch Studio', { viewColumn: vscode.ViewColumn.Active, preserveFocus }, { retainContextWhenHidden: true }
    ));
    if (saved.length) void vscode.window.tabGroups.close(saved, true);
  }

  private attachTab(panel: vscode.WebviewPanel): void {
    const tab = { panel, webview: panel.webview, isVisible: () => panel.visible, ready: false };
    this.tab = tab;
    panel.iconPath = {
      light: vscode.Uri.joinPath(this.context.extensionUri, 'media', 'branch-light.svg'),
      dark: vscode.Uri.joinPath(this.context.extensionUri, 'media', 'branch-dark.svg')
    };
    panel.onDidChangeViewState(() => {
      if (panel.visible && this.stale) this.scheduleRefresh();
    });
    panel.onDidDispose(() => {
      if (this.tab !== tab) return;
      this.tab = undefined;
      this.historySeq++;
      if (this.repo) Object.assign(this.repo, { signature: undefined, loaded: 0 });
    });
    this.load(tab, 'history');
  }

  private load(page: Page, name: 'sidebar' | 'history'): void {
    const { webview } = page;
    webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')] };
    webview.onDidReceiveMessage((m: ToHost) => this.onMessage(m, page).catch(e => this.reportError(e)));
    webview.html = this.html(webview, name);
  }

  private post(message: ToWebview, page?: Page): void {
    for (const p of page ? [page] : [this.sidebar, this.tab]) {
      if (p?.ready) void p.webview.postMessage(message);
    }
  }

  /** Shows a message in the tab, or as a VS Code notification when the tab is not on screen. */
  private notify(kind: 'info' | 'warning' | 'error', text: string): void {
    if (this.tab?.ready && this.tab.isVisible()) return this.post({ type: 'notice', kind, text }, this.tab);
    if (kind === 'info') void vscode.window.showInformationMessage(text);
    else if (kind === 'warning') void vscode.window.showWarningMessage(text);
    else {
      void vscode.window.showErrorMessage(text, 'Show Log').then(choice => {
        if (choice) this.output.show();
      });
    }
  }

  private reportError(e: unknown): void {
    const text = e instanceof Error ? e.message : String(e);
    this.output.appendLine(e instanceof GitError ? `git ${e.args.join(' ')}\n${text}` : text);
    this.notify('error', text);
  }

  private get prefs(): Prefs {
    return this.context.globalState.get<Prefs>(PREFS_KEY, {});
  }

  private postInit(page?: Page): void {
    if (!page?.ready) return;
    const dateFormat = vscode.workspace.getConfiguration('branchStudio').get('dateFormat', 'dd/MM/yyyy h:mm:ss tt');
    this.post({ type: 'init', prefs: this.prefs, dateFormat }, page);
  }

  private async onMessage(m: ToHost, page: Page): Promise<void> {
    const repo = this.repo;
    switch (m.type) {
      case 'ready':
        page.ready = true;
        this.postInit(page);
        if (!(await this.connect())) return;
        this.postState(page);
        if (page === this.tab) await this.refresh(true); // the sidebar can have loaded everything but the history
        return;
      case 'refresh':
        return this.refresh(true);
      case 'prefs':
        await this.context.globalState.update(PREFS_KEY, { ...this.prefs, ...m.prefs });
        return;
      case 'setRepo':
        this.wantedRoot = m.root;
        return this.selectRepo();
      case 'showBranches':
        return void vscode.commands.executeCommand(`${Studio.viewId}.focus`);
      case 'setView':
        if (!repo) return;
        if (page === this.sidebar) this.openTab(true);
        if (JSON.stringify(repo.view) === JSON.stringify(m.view)) return;
        repo.view = m.view;
        this.postState();
        return this.loadHistory(repo, PAGE);
      case 'loadMore':
        return repo && this.loadMore(repo);
      case 'details': {
        if (!repo) return;
        const seq = ++this.detailsSeq;
        const details = await repo.git.details(m.hash);
        if (repo !== this.repo || seq !== this.detailsSeq) return;
        this.details = details;
        return this.postDetails();
      }
      case 'openFile':
        if (repo && this.details?.hash === m.hash) await this.openFile(repo, this.details, m.index);
        return;
      case 'openAll':
        if (repo && this.details?.hash === m.hash) await this.openAll(repo, this.details);
        return;
      case 'action':
        return this.runAction(m.action);
    }
  }

  private async postDetails(): Promise<void> {
    const { details } = this;
    if (!details) return;
    const icons = await this.fileIcons.resolve(details.files);
    if (details === this.details) this.post({ type: 'details', details, icons }, this.tab);
  }

  private updateFileIcons(): void {
    this.fileIcons.reset();
    void this.postDetails();
  }

  private async runAction(action: Action): Promise<void> {
    const { repo } = this;
    if (repo?.snapshot) await this.actions.run(action, repo.git, repo.api, repo.snapshot);
  }

  // --- Repositories ---------------------------------------------------------

  /** Opens the wanted repository, or keeps the current one, or falls back to the first. */
  private selectRepo(): void {
    const repos = this.api!.repositories;
    const find = (root?: string) => repos.find(r => r.rootUri.fsPath === root);
    const wanted = find(this.wantedRoot);
    if (wanted) this.wantedRoot = undefined;
    const next = wanted ?? find(this.repo?.root) ?? repos[0];

    if (next && next.rootUri.fsPath === this.repo?.root) {
      this.postState();
      return;
    }
    this.repo?.subscription.dispose();
    this.repo = undefined;
    this.details = undefined;
    this.detailsSeq++;
    this.historySeq++;
    if (next) {
      const root = next.rootUri.fsPath;
      const { firstParent = false, dateOrder = false } = this.prefs;
      this.repo = {
        api: next,
        root,
        git: new Git(this.api!.git.path, root, line => this.output.appendLine(line)),
        view: { refs: [], all: false, firstParent, dateOrder, filter: '', filterScope: 'all' },
        tips: [],
        loaded: 0,
        hasMore: false,
        // Fires whenever VS Code notices a change in the repository, also from outside.
        subscription: next.state.onDidChange(() => this.scheduleRefresh())
      };
    }
    this.postState();
    this.refresh(true).catch(e => this.reportError(e));
  }

  private postState(page?: Page): void {
    const repo = this.repo;
    this.post({
      type: 'state',
      repos: this.api!.repositories.map(r => ({ root: r.rootUri.fsPath, name: path.basename(r.rootUri.fsPath) })),
      root: repo?.root,
      snapshot: repo?.snapshot,
      view: repo?.view ?? { refs: [], all: false, firstParent: false, dateOrder: false, filter: '', filterScope: 'all' }
    }, page);
  }

  // --- Refresh and history --------------------------------------------------

  private scheduleRefresh(): void {
    if (!this.sidebar?.isVisible() && !this.tab?.isVisible()) {
      this.stale = true;
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.refresh().catch(e => this.reportError(e)), 300);
  }

  /** Re-reads the refs, and the history if it changed. Overlapping calls are merged. */
  async refresh(force = false): Promise<void> {
    if (force && this.repo) this.repo.signature = undefined;
    if (this.refreshing) {
      this.refreshAgain = true;
      return this.refreshing;
    }
    this.refreshing = (async () => {
      do {
        this.refreshAgain = false;
        this.stale = false;
        await this.refreshOnce();
      } while (this.refreshAgain);
    })().finally(() => (this.refreshing = undefined));
    return this.refreshing;
  }

  private async refreshOnce(): Promise<void> {
    const repo = this.repo;
    if (!repo) return;
    const previousHead = repo.snapshot?.head.ref ?? 'HEAD';
    const snapshot = await repo.git.snapshot();
    if (repo !== this.repo) return;
    repo.snapshot = snapshot;

    const head = snapshot.head.ref ?? 'HEAD';
    const followsHead = repo.view.refs.length === 1 && repo.view.refs[0] === previousHead && previousHead !== head;
    const refs = repo.view.refs.filter(r => (r === 'HEAD' ? !snapshot.head.ref : snapshot.branches.some(b => b.ref === r)));
    repo.view = { ...repo.view, refs: followsHead || !refs.length ? [head] : refs };
    this.postState();

    if (this.signature(repo) !== repo.signature) await this.loadHistory(repo, Math.max(PAGE, repo.loaded));
  }

  private async showHead(): Promise<void> {
    if (this.repo) this.repo.view = { ...this.repo.view, refs: [], all: false };
    await this.refresh();
  }

  private resolveTips(repo: Repo): string[] {
    const { head, branches } = repo.snapshot!;
    const hashes = repo.view.all
      ? [head.hash, ...branches.map(b => b.hash)]
      : repo.view.refs.map(r => (r === 'HEAD' ? head.hash : branches.find(b => b.ref === r)?.hash));
    return [...new Set(hashes.filter(h => h !== undefined))];
  }

  /** The upstream of the branch shown, when the view is one local branch. */
  private upstream(repo: Repo) {
    const { branches } = repo.snapshot!;
    if (repo.view.all || repo.view.refs.length !== 1) return undefined;
    const upstream = branches.find(b => b.ref === repo.view.refs[0])?.upstream;
    return upstream ? branches.find(b => b.ref === upstream) : undefined;
  }

  private signature(repo: Repo): string {
    return JSON.stringify([repo.view, this.resolveTips(repo), this.upstream(repo)?.hash]);
  }

  private async loadHistory(repo: Repo, limit: number): Promise<void> {
    if (!repo.snapshot || !this.tab?.ready) return;
    const seq = ++this.historySeq;
    const { view } = repo;
    const signature = this.signature(repo);
    const tips = this.resolveTips(repo);
    const upstream = this.upstream(repo)?.hash;
    this.post({ type: 'loading', loading: true });
    try {
      const options = { firstParent: view.firstParent, dateOrder: view.dateOrder, filter: view.filter, filterScope: view.filterScope };
      const [page, incoming, outgoing] = await Promise.all([
        repo.git.history({ ...options, tips, limit }),
        upstream ? repo.git.history({ ...options, tips: [upstream], exclude: tips, limit: PAGE }) : undefined,
        upstream ? repo.git.revList(tips[0], upstream, MAX_OUTGOING) : undefined
      ]);
      if (seq !== this.historySeq) return;
      Object.assign(repo, { tips, signature, loaded: page.commits.length, hasMore: page.hasMore });
      this.post({ type: 'history', append: false, ...page, incoming: incoming?.commits, outgoing });
    } finally {
      if (seq === this.historySeq) this.post({ type: 'loading', loading: false });
    }
  }

  private async loadMore(repo: Repo): Promise<void> {
    if (this.loadingMore || !repo.hasMore) return;
    this.loadingMore = true;
    const seq = this.historySeq;
    try {
      const { firstParent, dateOrder, filter, filterScope } = repo.view;
      const page = await repo.git.history({
        tips: repo.tips, skip: repo.loaded, limit: PAGE, firstParent, dateOrder, filter, filterScope
      });
      if (seq !== this.historySeq) return;
      repo.loaded += page.commits.length;
      repo.hasMore = page.hasMore;
      this.post({ type: 'history', append: true, ...page });
    } finally {
      this.loadingMore = false;
    }
  }

  // --- Diffs ----------------------------------------------------------------

  /** Both sides of a changed file; a side is undefined when the file does not exist there. */
  private fileUris(repo: Repo, details: CommitDetails, index: number) {
    const file = details.files[index];
    const uri = vscode.Uri.file(path.join(repo.root, file.path));
    const oldUri = vscode.Uri.file(path.join(repo.root, file.oldPath ?? file.path));
    return {
      uri,
      left: file.status === 'A' || !details.parents.length ? undefined : this.api!.toGitUri(oldUri, details.parents[0]),
      right: file.status === 'D' ? undefined : this.api!.toGitUri(uri, details.hash)
    };
  }

  private async openFile(repo: Repo, details: CommitDetails, index: number): Promise<void> {
    if (!details.files[index]) return;
    const { uri, left, right } = this.fileUris(repo, details, index);
    const empty = uri.with({ scheme: EMPTY_SCHEME });
    const title = `${path.basename(uri.fsPath)} (${details.hash.slice(0, 8)})`;
    await vscode.commands.executeCommand('vscode.diff', left ?? empty, right ?? empty, title, { preview: true });
  }

  private async openAll(repo: Repo, details: CommitDetails): Promise<void> {
    const resources = details.files.map((_, i) => {
      const { uri, left, right } = this.fileUris(repo, details, i);
      return [uri, left, right];
    });
    await vscode.commands.executeCommand('vscode.changes', `${details.hash.slice(0, 8)} ${details.subject}`, resources);
  }

  private html(webview: vscode.Webview, name: 'sidebar' | 'history'): string {
    const uri = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', file));
    const nonce = randomBytes(16).toString('hex');
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource} data:; img-src data:; script-src 'nonce-${nonce}'">
  <link rel="stylesheet" href="${uri('style.css')}">
  <title>Branch Studio</title>
</head>
<body class="${name}-page" data-vscode-context='{"preventDefaultContextMenuItems": true}'>
  <script nonce="${nonce}" src="${uri(`${name}.js`)}"></script>
</body>
</html>`;
  }
}

/** History tabs that VS Code restored; after a restart they stay unloaded until the user opens them. */
function savedTabs(): vscode.Tab[] {
  return vscode.window.tabGroups.all.flatMap(g => g.tabs).filter(t =>
    t.input instanceof vscode.TabInputWebview && t.input.viewType.endsWith(`-${Studio.panelType}`));
}
