import * as vscode from 'vscode';
import type { Git } from './git';
import { ApiRepository, ForcePushMode } from './gitApi';
import type { Action, Branch, Snapshot, ToWebview } from './shared/protocol';

interface Host {
  post(message: ToWebview): void;
  refresh(): Promise<void>;
  /** Shows the history of the checked out branch. */
  showHead(): Promise<void>;
  /** Brings up the history tab, where the banner for a stopped merge or rebase is. */
  showTab(): void;
}

interface Context {
  git: Git;
  api: ApiRepository;
  snapshot: Snapshot;
  /** Name of the checked out branch, or HEAD. */
  current: string;
}

const short = (hash: string) => hash.slice(0, 8);

/** Runs the commands of the toolbar and the context menus, asking the user where needed. */
export class Actions {
  private busy = false;

  constructor(private readonly output: vscode.OutputChannel, private readonly host: Host) {}

  async run(action: Action, git: Git, api: ApiRepository, snapshot: Snapshot): Promise<void> {
    const branch = snapshot.branches.find(b => b.ref === action.ref);
    const { hash } = action;
    const current = snapshot.branches.find(b => b.ref === snapshot.head.ref)?.name ?? 'HEAD';
    const c: Context = { git, api, snapshot, current };

    switch (action.name) {
      case 'copy': return void vscode.env.clipboard.writeText(action.text ?? '');
      case 'showLog': return this.output.show();
      case 'resolve': return void vscode.commands.executeCommand('workbench.view.scm');
      case 'fetch': return this.fetch(c, branch, false);
      case 'fetchPrune': return this.fetch(c, branch, true);
      case 'continue':
      case 'skip':
      case 'abort': return this.sequence(c, action.name);
      case 'newBranch': return this.newBranch(c, branch, hash);
    }
    if (branch) {
      switch (action.name) {
        case 'pull': return this.busyWhile(`Pulling ${branch.name}`, async () => void (await this.pullBranch(c, branch)));
        case 'push': return this.push(c, branch);
        case 'forcePush': return this.forcePush(c, branch);
        case 'sync': return this.sync(c, branch);
        case 'checkout': return this.checkout(c, branch);
        case 'merge': return this.merge(c, branch);
        case 'rebase': return this.rebase(c, branch);
        case 'rename': return this.rename(c, branch);
        case 'delete': return branch.kind === 'local' ? this.deleteLocal(c, branch) : this.deleteRemote(c, branch);
      }
    }
    if (hash) {
      switch (action.name) {
        case 'cherryPick': return this.pick(c, 'cherry-pick', hash);
        case 'revert': return this.pick(c, 'revert', hash);
        case 'reset': return this.reset(c, hash);
        case 'checkoutCommit': return this.switchTo(c, short(hash), ['--detach', hash]);
      }
    }
  }

  // --- Helpers --------------------------------------------------------------

  private info(text: string): void {
    this.host.post({ type: 'notice', kind: 'info', text });
  }

  private error(text: string): void {
    this.host.post({ type: 'notice', kind: 'error', text });
  }

  private async confirm(message: string, button: string, detail?: string): Promise<boolean> {
    return (await vscode.window.showWarningMessage(message, { modal: true, detail }, button)) === button;
  }

  /** Runs one operation at a time, shows its progress and errors, then refreshes. */
  private async busyWhile(label: string, work: () => Promise<void>): Promise<void> {
    if (this.busy) {
      this.host.post({ type: 'notice', kind: 'warning', text: 'Another Git operation is still running.' });
      return;
    }
    this.busy = true;
    this.host.post({ type: 'busy', label });
    try {
      await work();
    } catch (e) {
      this.error(describeError(e));
    } finally {
      this.busy = false;
      this.host.post({ type: 'busy' });
      await this.host.refresh();
    }
  }

  /** Runs a command that may stop on conflicts. The banner reports those, so they are not an error. */
  private async mayConflict({ git, api }: Context, work: () => Promise<unknown>): Promise<boolean> {
    try {
      await work();
      return true;
    } catch (e) {
      if (!(await git.operation())?.conflicts) throw e;
      this.host.showTab();
      return false;
    } finally {
      await api.status(); // so that Source Control shows the result right away
    }
  }

  private async askBranchName(git: Git, snapshot: Snapshot, prompt: string, value: string): Promise<string | undefined> {
    const taken = new Set(snapshot.branches.filter(b => b.kind === 'local').map(b => b.name));
    const name = await vscode.window.showInputBox({
      prompt,
      value,
      ignoreFocusOut: true,
      validateInput: async text => {
        const trimmed = text.trim();
        if (!trimmed || trimmed === value) return undefined;
        if (taken.has(trimmed)) return `A branch named '${trimmed}' already exists.`;
        return (await git.isValidBranchName(trimmed)) ? undefined : `'${trimmed}' is not a valid branch name.`;
      }
    });
    return name?.trim() || undefined;
  }

  // --- Network --------------------------------------------------------------

  private fetch({ api }: Context, branch: Branch | undefined, prune: boolean): Promise<void> {
    const remote = branch?.remote ?? branch?.upstreamRemote;
    return this.busyWhile(`Fetching ${remote ?? 'all remotes'}`, () =>
      api.fetch({ ...(remote && remote !== '.' ? { remote } : { all: true }), ...(prune ? { prune } : {}) })
    );
  }

  /** Returns false when the pull stopped on conflicts or could not be done. */
  private async pullBranch(c: Context, branch: Branch): Promise<boolean> {
    const { git, api, snapshot } = c;
    if (!branch.upstream) {
      this.error(`'${branch.name}' has no upstream branch to pull from.`);
      return false;
    }
    const before = branch.hash;
    let finished = true;
    if (branch.ref === snapshot.head.ref) {
      finished = await this.mayConflict(c, async () => {
        try {
          await api.pull();
        } catch (e) {
          // Git refuses to pull diverged branches until pull.rebase or pull.ff is configured.
          if (!/Need to specify how to reconcile/i.test(errorOutput(e))) throw e;
          const choice = await vscode.window.showWarningMessage(
            `'${branch.name}' and its upstream have diverged. How should they be combined?`, { modal: true }, 'Merge', 'Rebase'
          );
          if (!choice) return;
          await git.run(choice === 'Merge' ? 'merge' : 'rebase', branch.upstream!.replace('refs/remotes/', ''));
        }
      });
    } else {
      try {
        await api.fetch({ remote: branch.upstreamRemote!, ref: `${branch.upstreamRemoteRef}:${branch.ref}` });
      } catch (e) {
        if (!/non-fast-forward/.test(errorOutput(e))) throw e;
        this.error(`'${branch.name}' has diverged from its upstream. Check it out to pull.`);
        return false;
      }
    }
    if (finished) {
      const after = (await git.read('rev-parse', branch.ref)).trim();
      this.info(after === before ? 'Repository is already up to date. No changes to pull.' : `Pulled '${branch.name}': ${short(before)} → ${short(after)}.`);
    }
    return finished;
  }

  private async push(c: Context, branch: Branch): Promise<void> {
    const { git, api } = c;
    if (branch.upstream) {
      return this.busyWhile(`Pushing ${branch.name}`, () => this.pushBranch(c, branch));
    }
    const remotes = await git.remotes();
    if (!remotes.length) return this.error('This repository has no remotes to push to.');
    const remote = remotes.length === 1
      ? remotes[0]
      : await vscode.window.showQuickPick(remotes, { placeHolder: `Remote to publish '${branch.name}' to` });
    if (!remote) return;
    return this.busyWhile(`Publishing ${branch.name}`, async () => {
      await api.push(remote, `${branch.ref}:${branch.ref}`, true);
      this.info(`Published '${branch.name}' to ${remote}.`);
    });
  }

  private async pushBranch({ api }: Context, branch: Branch, force?: ForcePushMode): Promise<void> {
    try {
      await api.push(branch.upstreamRemote!, `${branch.ref}:${branch.upstreamRemoteRef}`, false, force);
    } catch (e) {
      if (force !== undefined || !/\[rejected\]/.test(errorOutput(e))) throw e;
      return this.error(`Push rejected: the remote has commits that '${branch.name}' does not. Pull first, then push again.`);
    }
    this.info(`Pushed '${branch.name}' to ${branch.upstreamRemote}.`);
  }

  private async forcePush(c: Context, branch: Branch): Promise<void> {
    if (!branch.upstream) return;
    const ok = await this.confirm(
      `Force push '${branch.name}' to ${branch.upstreamRemote}?`, 'Force Push',
      `This replaces the remote branch and drops ${branch.behind} commit(s) from it. It stops if the remote changed since your last fetch.`
    );
    if (ok) await this.busyWhile(`Force pushing ${branch.name}`, () => this.pushBranch(c, branch, ForcePushMode.ForceWithLease));
  }

  private sync(c: Context, branch: Branch): Promise<void> {
    if (!branch.upstream) return this.push(c, branch);
    return this.busyWhile(`Syncing ${branch.name}`, async () => {
      if (await this.pullBranch(c, branch)) await this.pushBranch(c, branch);
    });
  }

  // --- Branches -------------------------------------------------------------

  private checkout(c: Context, branch: Branch): Promise<void> {
    if (branch.kind === 'local') return this.switchTo(c, branch.name, [branch.name]);
    const name = branch.name.slice(branch.remote!.length + 1);
    const locals = c.snapshot.branches.filter(b => b.kind === 'local');
    const local = locals.find(b => b.upstream === branch.ref) ?? locals.find(b => b.name === name);
    if (local) return this.switchTo(c, local.name, [local.name]);
    return this.switchTo(c, name, ['-c', name, '--track', branch.ref]);
  }

  /** `git switch`, offering to stash when local changes are in the way. */
  private switchTo(c: Context, label: string, args: string[]): Promise<void> {
    const { git, api } = c;
    return this.busyWhile(`Checking out ${label}`, async () => {
      try {
        await git.run('switch', ...args);
      } catch (e) {
        if (!/would be overwritten by|commit your changes or stash them/i.test(errorOutput(e))) throw e;
        const stash = 'Stash and Checkout';
        const migrate = 'Bring Changes Along';
        const choice = await vscode.window.showWarningMessage(
          `Your local changes conflict with '${label}'.`,
          { modal: true, detail: `"${stash}" leaves the changes in a stash. "${migrate}" applies them again after the checkout.` },
          stash, migrate
        );
        if (!choice) return;
        await git.run('stash', 'push', '--include-untracked', '-m', `Before checkout of ${label}`);
        try {
          await git.run('switch', ...args);
        } catch (failed) {
          await git.run('stash', 'pop', '--index'); // put everything back
          throw failed;
        }
        if (choice === stash) this.info('Your local changes are in the latest stash.');
        else {
          try {
            await git.run('stash', 'pop');
          } catch {
            this.error('Your changes could not be applied cleanly to this branch. They are still in the latest stash.');
          }
        }
      }
      await api.status();
      await this.host.showHead();
    });
  }

  private async newBranch(c: Context, branch?: Branch, hash?: string): Promise<void> {
    const { git, snapshot } = c;
    const start = hash ?? branch?.hash ?? snapshot.head.hash;
    if (!start) return this.error('Create a commit before you create a branch.');
    const from = hash ? short(hash) : branch?.name ?? c.current;
    const name = await this.askBranchName(git, snapshot, `New branch from ${from}`, '');
    if (!name) return;
    const checkout = 'Create and checkout';
    const choice = await vscode.window.showQuickPick([checkout, 'Create only'], { placeHolder: `Create '${name}' from ${from}` });
    if (!choice) return;
    if (choice === checkout) return this.switchTo(c, name, ['--no-track', '-c', name, start]);
    return this.busyWhile(`Creating ${name}`, async () => {
      await git.run('branch', '--no-track', name, start);
      this.info(`Created '${name}' from ${from}.`);
    });
  }

  private async rename({ git, snapshot }: Context, branch: Branch): Promise<void> {
    const name = await this.askBranchName(git, snapshot, `New name for '${branch.name}'`, branch.name);
    if (!name || name === branch.name) return;
    await this.busyWhile(`Renaming ${branch.name}`, async () => {
      await git.run('branch', '-m', branch.name, name);
      this.info(`Renamed '${branch.name}' to '${name}'.${branch.upstream ? ' The remote branch keeps its name.' : ''}`);
    });
  }

  private async deleteLocal({ git }: Context, branch: Branch): Promise<void> {
    if (!(await this.confirm(`Delete the local branch '${branch.name}'?`, 'Delete'))) return;
    await this.busyWhile(`Deleting ${branch.name}`, async () => {
      try {
        await git.run('branch', '-d', branch.name);
      } catch (e) {
        if (!/not fully merged/.test(errorOutput(e))) throw e;
        const ok = await this.confirm(
          `'${branch.name}' has commits that are not merged. Delete it anyway?`, 'Delete Anyway', `Its last commit is ${branch.hash}.`
        );
        if (!ok) return;
        await git.run('branch', '-D', branch.name);
      }
      this.info(`Deleted '${branch.name}' (was ${short(branch.hash)}).`);
    });
  }

  private async deleteRemote({ api }: Context, branch: Branch): Promise<void> {
    const name = branch.name.slice(branch.remote!.length + 1);
    const ok = await this.confirm(
      `Delete '${name}' from ${branch.remote}?`, 'Delete', 'This removes the branch from the remote for everyone who uses it.'
    );
    if (!ok) return;
    await this.busyWhile(`Deleting ${branch.name}`, async () => {
      await api.push(branch.remote!, `:refs/heads/${name}`);
      this.info(`Deleted '${branch.name}' (was ${short(branch.hash)}).`);
    });
  }

  private async merge(c: Context, branch: Branch): Promise<void> {
    if (!(await this.confirm(`Merge '${branch.name}' into '${c.current}'?`, 'Merge'))) return;
    // The short name gives the usual "Merge branch 'x'" message; the full one is for when a tag has the same name.
    const target = c.snapshot.tags.some(t => t.name === branch.name) ? branch.ref : branch.name;
    await this.busyWhile(`Merging ${branch.name}`, async () => {
      let out = '';
      if (await this.mayConflict(c, async () => (out = await c.git.run('merge', target)))) {
        this.info(/already up to date/i.test(out) ? `'${c.current}' already contains '${branch.name}'.` : `Merged '${branch.name}' into '${c.current}'.`);
      }
    });
  }

  private async rebase(c: Context, branch: Branch): Promise<void> {
    const ok = await this.confirm(
      `Rebase '${c.current}' onto '${branch.name}'?`, 'Rebase', `This rewrites the commits of '${c.current}' that '${branch.name}' does not have.`
    );
    if (!ok) return;
    await this.busyWhile(`Rebasing onto ${branch.name}`, async () => {
      if (await this.mayConflict(c, () => c.git.run('rebase', branch.ref))) this.info(`Rebased '${c.current}' onto '${branch.name}'.`);
    });
  }

  // --- Commits --------------------------------------------------------------

  private async pick(c: Context, command: 'cherry-pick' | 'revert', hash: string): Promise<void> {
    const parents = (await c.git.read('show', '-s', '--format=%P', hash)).trim().split(' ').filter(Boolean);
    const args: string[] = [];
    if (parents.length > 1) {
      const items = await Promise.all(parents.map(async (p, i) => ({
        label: `Parent ${i + 1}`,
        description: (await c.git.read('show', '-s', '--format=%h %s', p)).trim(),
        index: i + 1
      })));
      const parent = await vscode.window.showQuickPick(items, { placeHolder: `${short(hash)} is a merge. Which parent is the mainline?` });
      if (!parent) return;
      args.push('-m', String(parent.index));
    }
    if (command === 'revert') args.push('--no-edit');
    const [doing, done] = command === 'revert' ? ['Reverting', 'Reverted'] : ['Cherry-picking', 'Cherry-picked'];
    await this.busyWhile(`${doing} ${short(hash)}`, async () => {
      if (await this.mayConflict(c, () => c.git.run(command, ...args, hash))) this.info(`${done} ${short(hash)} on '${c.current}'.`);
    });
  }

  private async reset(c: Context, hash: string): Promise<void> {
    const mode = await vscode.window.showQuickPick(
      [
        { label: 'Mixed', description: 'Keep changes in the working folder, unstaged', flag: '--mixed' },
        { label: 'Soft', description: 'Keep changes staged', flag: '--soft' },
        { label: 'Hard', description: 'Delete all changes', flag: '--hard' }
      ],
      { placeHolder: `Reset '${c.current}' to ${short(hash)}` }
    );
    if (!mode) return;
    if (mode.flag === '--hard') {
      const ok = await this.confirm(
        `Hard reset '${c.current}' to ${short(hash)}?`, 'Reset', 'Uncommitted changes to tracked files are lost and cannot be recovered.'
      );
      if (!ok) return;
    }
    await this.busyWhile(`Resetting to ${short(hash)}`, async () => {
      await c.git.run('reset', mode.flag, hash, '--');
      await c.api.status();
      this.info(`Reset '${c.current}' from ${short(c.snapshot.head.hash ?? '')} to ${short(hash)}.`);
    });
  }

  /** Continues, skips or aborts the merge, rebase, cherry-pick or revert in progress. */
  private async sequence(c: Context, step: 'continue' | 'skip' | 'abort'): Promise<void> {
    const operation = await c.git.operation();
    if (!operation) return this.host.refresh();
    const { kind } = operation;
    if (step === 'abort' && !(await this.confirm(`Abort the ${kind}?`, 'Abort', 'Conflict resolutions made so far are lost.'))) return;
    await this.busyWhile(`${kind}: ${step}`, async () => {
      if (await this.mayConflict(c, () => c.git.run(kind, `--${step}`))) {
        this.info(step === 'abort' ? `Aborted the ${kind}.` : `The ${kind} is complete.`);
      }
    });
  }
}

/** Everything git printed; errors of the Git extension carry the same fields as ours. */
function errorOutput(e: unknown): string {
  const { stdout = '', stderr = '', message = '' } = (e ?? {}) as { stdout?: string; stderr?: string; message?: string };
  return [stderr, stdout, message].join('\n');
}

function describeError(e: unknown): string {
  const { stdout, stderr, message } = (e ?? {}) as { stdout?: string; stderr?: string; message?: string };
  const text = stderr?.trim() || stdout?.trim() || message || String(e);
  const lines = text.split('\n').filter(line => line.trim() && !line.startsWith('hint:'));
  return lines.slice(0, 6).join('\n') || text;
}
