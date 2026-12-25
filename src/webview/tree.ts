import type { Branch } from '../shared/protocol';
import { act, app, currentName, savePrefs, setView } from './app';
import { h, icon } from './dom';
import { MenuItem, showMenu } from './menu';

interface Folder {
  id: string;
  name: string;
  /** Set on the folder of a remote. */
  remote?: string;
  folders: Map<string, Folder>;
  branches: { label: string; branch: Branch }[];
}

type Row = { depth: number; folder: Folder; expanded: boolean; parent?: number } | { depth: number; label: string; branch: Branch; parent?: number };

const ROOT = '';
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

/** The branch tree of the side bar. */
export class BranchTree {
  readonly element = h('div', { className: 'tree', role: 'tree', tabIndex: 0, ariaLabel: 'Branches', ariaMultiSelectable: 'true' });
  filter = '';
  private rows: Row[] = [];
  private focused = 0;
  private lastClicked?: string;

  constructor() {
    this.element.addEventListener('keydown', e => this.onKey(e));
  }

  render(): void {
    const { snapshot } = app;
    if (!snapshot) {
      this.element.replaceChildren();
      return;
    }
    const focusedId = this.rows[this.focused] && rowId(this.rows[this.focused]);
    this.rows = [];
    this.flatten(this.build(snapshot.branches), 0);
    this.focused = Math.max(0, this.rows.findIndex(r => rowId(r) === focusedId));
    this.element.replaceChildren(...this.rows.map((row, i) => this.renderRow(row, i)));
    if (this.filter && !snapshot.branches.some(b => this.matches(b))) {
      this.element.append(h('div', { className: 'empty' }, 'No branches match the filter.'));
    }
    this.markFocus();
  }

  private matches(branch: Branch): boolean {
    return branch.name.toLowerCase().includes(this.filter.toLowerCase());
  }

  private build(branches: Branch[]): Folder {
    const folder = (id: string, name: string, remote?: string): Folder => ({ id, name, remote, folders: new Map(), branches: [] });
    const child = (parent: Folder, name: string, id = `${parent.id}/${name}`, remote?: string): Folder => {
      let found = parent.folders.get(id);
      if (!found) parent.folders.set(id, (found = folder(id, name, remote)));
      return found;
    };
    const root = folder(ROOT, app.repos.find(r => r.root === app.root)?.name ?? 'Repository');
    for (const branch of [...branches].sort((a, b) => byName(a.name, b.name))) {
      if (!this.matches(branch)) continue;
      let parent = root;
      let path = branch.name;
      if (branch.remote) {
        parent = child(root, `remotes/${branch.remote}`, `remotes:${branch.remote}`, branch.remote);
        path = path.slice(branch.remote.length + 1);
      }
      const parts = path.split('/');
      const label = parts.pop()!;
      for (const part of parts) parent = child(parent, part);
      parent.branches.push({ label, branch });
    }
    return root;
  }

  private flatten(folder: Folder, depth: number, parent?: number): void {
    const expanded = !!this.filter || !app.prefs.collapsed?.includes(folder.id);
    const index = this.rows.push({ depth, folder, expanded, parent }) - 1;
    if (!expanded) return;
    for (const { label, branch } of folder.branches) this.rows.push({ depth: depth + 1, label, branch, parent: index });
    const folders = [...folder.folders.values()].sort((a, b) => Number(!!a.remote) - Number(!!b.remote) || byName(a.name, b.name));
    for (const f of folders) this.flatten(f, depth + 1, index);
  }

  private renderRow(row: Row, index: number): HTMLElement {
    const element = h('div', { className: 'tree-row', role: 'treeitem', ariaLevel: String(row.depth + 1) });
    element.style.paddingLeft = `${4 + row.depth * 14}px`;
    element.addEventListener('mousedown', () => {
      this.focused = index;
      this.markFocus();
    });
    element.addEventListener('contextmenu', e => {
      e.preventDefault();
      this.openMenu(row, e.clientX, e.clientY);
    });

    if ('folder' in row) {
      const { folder } = row;
      element.ariaExpanded = String(row.expanded);
      element.append(
        icon(row.expanded ? 'chevron-down' : 'chevron-right', 'twistie'),
        icon(folder.id === ROOT ? 'repo' : folder.remote ? 'cloud' : row.expanded ? 'folder-opened' : 'folder', folder.id === ROOT ? 'repo-icon' : 'folder-icon'),
        h('span', { className: 'tree-label' }, folder.name)
      );
      if (folder.id === ROOT) element.append(h('span', { className: 'muted' }, `(${currentName()})`));
      element.addEventListener('click', () => this.toggle(folder.id));
      return element;
    }

    const { branch, label } = row;
    const isHead = branch.ref === app.snapshot!.head.ref;
    const viewed = app.view.all || app.view.refs.includes(branch.ref);
    element.classList.toggle('head', isHead);
    element.classList.toggle('selected', viewed && !app.view.all);
    element.ariaSelected = String(viewed);
    element.title = describe(branch, isHead);
    element.append(
      icon('blank', 'twistie'),
      icon('git-branch', branch.kind === 'remote' ? 'remote-icon' : branch.upstream ? 'local-icon' : 'local-icon local-only'),
      h('span', { className: 'tree-label' }, label)
    );
    if (branch.gone) element.append(h('span', { className: 'muted' }, '(upstream gone)'));
    if (branch.upstream && (isHead || branch.ahead || branch.behind)) {
      element.append(h('span', { className: 'counts' }, icon('arrow-up'), String(branch.ahead), icon('arrow-down'), String(branch.behind)));
    }
    if (viewed && !isHead && !app.view.all) element.append(icon('eye', 'eye'));
    element.addEventListener('click', e => {
      const add = e.ctrlKey || e.metaKey;
      // Not 'dblclick': the first click renders the tree again, so the two clicks hit different elements.
      const again = this.lastClicked === branch.ref;
      this.lastClicked = branch.ref;
      if (e.detail === 2 && again && !add) {
        if (!isHead) act({ name: 'checkout', ref: branch.ref });
      } else this.view(branch, add);
    });
    return element;
  }

  private view(branch: Branch, add: boolean): void {
    const { refs, all } = app.view;
    let next = [branch.ref];
    if (add && !all) {
      next = refs.includes(branch.ref) ? refs.filter(r => r !== branch.ref) : [...refs, branch.ref];
      if (!next.length) return;
    }
    // Sent even when nothing changes: it also brings up the history tab.
    setView({ refs: next, all: false });
  }

  private toggle(id: string): void {
    if (this.filter) return;
    const collapsed = new Set(app.prefs.collapsed);
    if (!collapsed.delete(id)) collapsed.add(id);
    savePrefs({ collapsed: [...collapsed] });
    this.render();
  }

  private openMenu(row: Row, x: number, y: number): void {
    if ('branch' in row) return showMenu(x, y, branchMenu(row.branch));
    const { remote, id } = row.folder;
    if (!remote && id !== ROOT) return;
    const ref = remote ? app.snapshot!.branches.find(b => b.remote === remote)?.ref : undefined;
    showMenu(x, y, [
      { label: remote ? `Fetch ${remote}` : 'Fetch All', run: () => act({ name: 'fetch', ref }) },
      { label: 'Fetch and Prune Deleted Branches', run: () => act({ name: 'fetchPrune', ref }) }
    ]);
  }

  private markFocus(): void {
    [...this.element.children].forEach((row, i) => row.classList.toggle('focused', i === this.focused));
  }

  private onKey(e: KeyboardEvent): void {
    const row = this.rows[this.focused];
    if (!row) return;
    const go = (index: number) => {
      this.focused = Math.max(0, Math.min(this.rows.length - 1, index));
      this.markFocus();
      this.element.children[this.focused].scrollIntoView({ block: 'nearest' });
    };
    const isFolder = 'folder' in row;
    switch (e.key) {
      case 'ArrowDown': go(this.focused + 1); break;
      case 'ArrowUp': go(this.focused - 1); break;
      case 'Home': go(0); break;
      case 'End': go(this.rows.length - 1); break;
      case 'ArrowRight':
        if (isFolder && !row.expanded) this.toggle(row.folder.id);
        else if (isFolder) go(this.focused + 1);
        break;
      case 'ArrowLeft':
        if (isFolder && row.expanded && !this.filter) this.toggle(row.folder.id);
        else if (row.parent !== undefined) go(row.parent);
        break;
      case ' ':
      case 'Enter':
        if (isFolder) this.toggle(row.folder.id);
        else this.view(row.branch, e.ctrlKey || e.metaKey);
        break;
      case 'F2':
        if (!isFolder && row.branch.kind === 'local') act({ name: 'rename', ref: row.branch.ref });
        break;
      case 'Delete':
        if (!isFolder && row.branch.ref !== app.snapshot!.head.ref) act({ name: 'delete', ref: row.branch.ref });
        break;
      case 'ContextMenu': {
        const box = this.element.children[this.focused].getBoundingClientRect();
        this.openMenu(row, box.left + 40, box.bottom);
        break;
      }
      default: return;
    }
    e.preventDefault();
  }
}

const rowId = (row: Row) => ('folder' in row ? `folder:${row.folder.id}` : row.branch.ref);

function describe(branch: Branch, isHead: boolean): string {
  const lines = [branch.name];
  if (isHead) lines.push('Checked out');
  if (branch.upstream) {
    lines.push(`Upstream: ${branch.upstream.replace('refs/remotes/', '')}`, `${branch.ahead} outgoing, ${branch.behind} incoming`);
  } else if (branch.kind === 'local') lines.push(branch.gone ? 'The upstream branch was deleted' : 'No upstream');
  return lines.join('\n');
}

export function branchMenu(branch: Branch): MenuItem[] {
  const { snapshot } = app;
  const isHead = branch.ref === snapshot!.head.ref;
  const local = branch.kind === 'local';
  const current = currentName();
  const busy = !!snapshot!.operation;
  const run = (name: Parameters<typeof act>[0]['name']) => () => act({ name, ref: branch.ref });

  const items: MenuItem[] = [
    { label: 'Checkout', run: run('checkout'), disabled: isHead },
    { label: 'New Local Branch From...', run: run('newBranch') },
    'separator',
    { label: `Merge into '${current}'...`, run: run('merge'), disabled: isHead || busy },
    { label: `Rebase '${current}' onto This...`, run: run('rebase'), disabled: isHead || busy },
    'separator',
    { label: 'Fetch', run: run('fetch') }
  ];
  if (local) {
    items.push(
      { label: 'Pull', run: run('pull'), disabled: !branch.upstream },
      { label: branch.upstream ? 'Push' : 'Push and Set Upstream', run: run('push') }
    );
    if (branch.upstream && branch.ahead && branch.behind) items.push({ label: 'Force Push (With Lease)...', run: run('forcePush') });
    items.push('separator', { label: 'Rename...', run: run('rename') });
  } else items.push('separator');
  items.push(
    { label: local ? 'Delete...' : `Delete from ${branch.remote}...`, run: run('delete'), disabled: isHead },
    'separator',
    { label: 'Copy Branch Name', run: () => act({ name: 'copy', text: branch.name }) }
  );
  return items;
}
