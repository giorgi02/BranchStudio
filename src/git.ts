import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import type {
  Branch, Commit, CommitDetails, FileChange, FilterScope, Operation, OperationKind, Snapshot, Tag
} from './shared/protocol';

export class GitError extends Error {
  constructor(readonly args: string[], readonly exitCode: number | null, readonly stdout: string, readonly stderr: string) {
    super(stderr.trim() || stdout.trim() || `git ${args[0]} failed (exit code ${exitCode})`);
  }
}

export interface LogOptions {
  /** Commit hashes to start from. */
  tips: string[];
  /** Commits whose history is excluded. */
  exclude?: string[];
  skip?: number;
  limit: number;
  firstParent?: boolean;
  dateOrder?: boolean;
  filter?: string;
  filterScope?: FilterScope;
}

const LOG_FORMAT = '%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s';

/** Git commands for one repository. Knows nothing about VS Code. */
export class Git {
  private gitDir?: Promise<string>;

  constructor(
    private readonly gitPath: string,
    readonly root: string,
    private readonly log: (line: string) => void = () => {}
  ) {}

  private spawn(args: string[], readOnly: boolean) {
    return spawn(this.gitPath, args, {
      cwd: this.root,
      windowsHide: true,
      env: {
        ...process.env,
        LC_ALL: 'en_US.UTF-8',
        LANG: 'en_US.UTF-8',
        GIT_TERMINAL_PROMPT: '0',
        // Accept the prepared message when merge/rebase/cherry-pick would open an editor.
        GIT_EDITOR: 'true',
        GIT_SEQUENCE_EDITOR: 'true',
        ...(readOnly ? { GIT_OPTIONAL_LOCKS: '0' } : {})
      }
    });
  }

  private exec(args: string[], readOnly: boolean): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = this.spawn(args, readOnly);
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', d => (stdout += d));
      child.stderr.setEncoding('utf8').on('data', d => (stderr += d));
      child.on('error', reject);
      child.on('close', code => {
        if (code === 0) resolve(stdout);
        else reject(new GitError(args, code, stdout, stderr));
      });
      child.stdin.end();
    });
  }

  read(...args: string[]): Promise<string> {
    return this.exec(args, true);
  }

  /** Runs a command that changes the repository and logs it. */
  async run(...args: string[]): Promise<string> {
    this.log(`> git ${args.join(' ')}`);
    try {
      const out = await this.exec(args, false);
      if (out.trim()) this.log(out.trim());
      return out;
    } catch (e) {
      if (e instanceof GitError) this.log([e.stdout.trim(), e.stderr.trim()].filter(Boolean).join('\n'));
      throw e;
    }
  }

  private async tryRead(...args: string[]): Promise<string | undefined> {
    try {
      return (await this.read(...args)).trim() || undefined;
    } catch (e) {
      if (e instanceof GitError) return undefined;
      throw e;
    }
  }

  async snapshot(): Promise<Snapshot> {
    const [headRef, headHash, remotes, refs, operation] = await Promise.all([
      this.tryRead('symbolic-ref', '-q', 'HEAD'),
      this.tryRead('rev-parse', '-q', '--verify', 'HEAD'),
      this.remotes(),
      this.read(
        'for-each-ref',
        '--format=%(refname)%00%(objectname)%00%(*objectname)%00%(symref)%00%(upstream)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(upstream:track,nobracket)',
        'refs/heads', 'refs/remotes', 'refs/tags'
      ),
      this.operation()
    ]);
    return { head: { ref: headRef, hash: headHash }, ...parseRefs(refs, remotes), operation };
  }

  async remotes(): Promise<string[]> {
    return (await this.read('remote')).split('\n').filter(Boolean);
  }

  async operation(): Promise<Operation | undefined> {
    this.gitDir ??= this.read('rev-parse', '--absolute-git-dir').then(s => s.trim());
    const dir = await this.gitDir;
    const has = (name: string) => existsSync(path.join(dir, name));
    let kind: OperationKind | undefined;
    // A rebase that stops on a conflict can leave CHERRY_PICK_HEAD behind, so check it first.
    if (has('rebase-merge') || has('rebase-apply')) kind = 'rebase';
    else if (has('MERGE_HEAD')) kind = 'merge';
    else if (has('CHERRY_PICK_HEAD')) kind = 'cherry-pick';
    else if (has('REVERT_HEAD')) kind = 'revert';
    if (!kind) return undefined;
    const unmerged = await this.read('diff', '--name-only', '--diff-filter=U', '-z');
    return { kind, conflicts: unmerged.split('\0').filter(Boolean).length };
  }

  /** Reads `limit` commits; stops git as soon as there are enough. */
  history(options: LogOptions): Promise<{ commits: Commit[]; hasMore: boolean }> {
    if (!options.tips.length) return Promise.resolve({ commits: [], hasMore: false });
    const skip = options.skip ?? 0;
    const matches = createFilter(options.filter, options.filterScope);
    const args = ['log', '-z', '--stdin', `--format=${LOG_FORMAT}${matches ? '%x1f%b' : ''}`,
      options.dateOrder ? '--date-order' : '--topo-order'];
    if (options.firstParent) args.push('--first-parent');
    if (!matches) args.push(`--skip=${skip}`, `--max-count=${options.limit + 1}`);

    return new Promise((resolve, reject) => {
      const child = this.spawn(args, true);
      const commits: Commit[] = [];
      let toSkip = matches ? skip : 0;
      let buffer = '';
      let stderr = '';
      let done = false;

      const take = (record: string) => {
        if (done || !record) return;
        const fields = record.split('\x1f');
        const commit = parseCommit(fields);
        if (matches && !matches(commit, fields[6] ?? '')) return;
        if (toSkip > 0) {
          toSkip--;
          return;
        }
        if (commits.length === options.limit) {
          done = true;
          child.kill();
          resolve({ commits, hasMore: true });
          return;
        }
        commits.push(commit);
      };

      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        const records = (buffer + chunk).split('\0');
        buffer = records.pop()!;
        records.forEach(take);
      });
      child.stderr.setEncoding('utf8').on('data', d => (stderr += d));
      child.stdin.on('error', () => {}); // git may exit before it reads everything
      child.on('error', reject);
      child.on('close', code => {
        if (done) return;
        if (code !== 0) return reject(new GitError(args, code, '', stderr));
        take(buffer);
        if (!done) resolve({ commits, hasMore: false });
      });
      child.stdin.end([...options.tips, ...(options.exclude ?? []).map(h => `^${h}`)].join('\n') + '\n');
    });
  }

  async revList(from: string, exclude: string, limit: number): Promise<string[]> {
    return (await this.read('rev-list', `--max-count=${limit}`, from, `^${exclude}`)).split('\n').filter(Boolean);
  }

  async details(hash: string): Promise<CommitDetails> {
    const info = await this.read('show', '-s', `--format=${LOG_FORMAT}%x1f%cn%x1f%ce%x1f%ct%x1f%B`, hash, '--');
    const fields = info.split('\x1f');
    const commit = parseCommit(fields);
    const range = commit.parents.length ? [commit.parents[0], hash] : ['--root', '--no-commit-id', hash];
    const files = await this.read('diff-tree', '-r', '-M', '--name-status', '-z', ...range);
    return {
      ...commit,
      committer: fields[6],
      committerEmail: fields[7],
      commitDate: Number(fields[8]),
      message: fields.slice(9).join('\x1f').trim(),
      files: parseNameStatus(files)
    };
  }

  async isValidBranchName(name: string): Promise<boolean> {
    return (await this.tryRead('check-ref-format', '--branch', name)) === name;
  }
}

function parseCommit(f: string[]): Commit {
  return {
    hash: f[0],
    parents: f[1] ? f[1].split(' ') : [],
    author: f[2],
    email: f[3],
    date: Number(f[4]),
    subject: f[5]
  };
}

function createFilter(text = '', scope: FilterScope = 'all'): ((c: Commit, body: string) => boolean) | undefined {
  const needle = text.trim().toLowerCase();
  if (!needle) return undefined;
  const has = (s: string) => s.toLowerCase().includes(needle);
  const byMessage = (c: Commit, body: string) => has(c.subject) || has(body);
  const byAuthor = (c: Commit) => has(c.author) || has(c.email);
  const byId = (c: Commit) => c.hash.startsWith(needle);
  switch (scope) {
    case 'message': return byMessage;
    case 'author': return byAuthor;
    case 'id': return byId;
    default: return (c, body) => byMessage(c, body) || byAuthor(c) || byId(c);
  }
}

export function parseRefs(output: string, remotes: string[]): { branches: Branch[]; tags: Tag[] } {
  const branches: Branch[] = [];
  const tags: Tag[] = [];
  // Longest first, so that a remote called `a/b` wins over `a`.
  const byLength = [...remotes].sort((a, b) => b.length - a.length);
  for (const line of output.split('\n')) {
    if (!line) continue;
    const [ref, hash, peeled, symref, upstream, upstreamRemote, upstreamRemoteRef, track] = line.split('\0');
    if (ref.startsWith('refs/heads/')) {
      const gone = track === 'gone';
      branches.push({
        ref,
        name: ref.slice('refs/heads/'.length),
        kind: 'local',
        hash,
        ...(upstream && !gone ? { upstream, upstreamRemote, upstreamRemoteRef } : {}),
        ...(gone ? { gone } : {}),
        ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
        behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0)
      });
    } else if (ref.startsWith('refs/remotes/')) {
      if (symref) continue; // origin/HEAD
      const name = ref.slice('refs/remotes/'.length);
      const remote = byLength.find(r => name.startsWith(`${r}/`)) ?? name.split('/')[0];
      branches.push({ ref, name, kind: 'remote', hash, remote, ahead: 0, behind: 0 });
    } else {
      tags.push({ name: ref.slice('refs/tags/'.length), hash: peeled || hash });
    }
  }
  return { branches, tags };
}

export function parseNameStatus(output: string): FileChange[] {
  const parts = output.split('\0');
  const files: FileChange[] = [];
  for (let i = 0; i + 1 < parts.length; ) {
    const status = parts[i++][0] as FileChange['status'];
    if (status === 'R' || status === 'C') files.push({ status, oldPath: parts[i++], path: parts[i++] });
    else files.push({ status, path: parts[i++] });
  }
  return files;
}
