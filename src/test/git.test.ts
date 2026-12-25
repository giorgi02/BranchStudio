import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { Git, GitError, parseNameStatus, parseRefs } from '../git';

describe('Git on a real repository', () => {
  let dir: string;
  let git: Git;
  let clock = 1_700_000_000;
  const run = (...args: string[]) => execFileSync('git', args, {
    cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_AUTHOR_DATE: `${++clock} +0000`, GIT_COMMITTER_DATE: `${clock} +0000` }
  }).trim();
  const commit = (file: string, text: string, message: string) => {
    writeFileSync(path.join(dir, file), text);
    run('add', '-A');
    run('commit', '-m', message);
    return run('rev-parse', 'HEAD');
  };
  const h: Record<string, string> = {};

  before(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'branch-studio-'));
    run('init', '-b', 'main');
    run('config', 'user.name', 'გიორგი');
    run('config', 'user.email', 'test@example.com');
    run('config', 'commit.gpgsign', 'false');
    run('config', 'core.autocrlf', 'false');
    git = new Git('git', dir);
    h.base = commit('ტექსტი.txt', 'one\n', 'საწყისი commit\n\nbody mentions BOSS-1');
    run('init', '--bare', path.join(dir, '.git', 'remote.git'));
    run('remote', 'add', 'origin', path.join(dir, '.git', 'remote.git'));
    run('push', '-u', 'origin', 'main');
    run('remote', 'set-head', 'origin', 'main');
    run('switch', '-c', 'features/x');
    h.feature = commit('b.txt', 'b\n', 'feature work');
    run('switch', 'main');
    h.main = commit('c.txt', 'c\n', 'main work');
    run('merge', '--no-edit', 'features/x');
    h.merge = run('rev-parse', 'HEAD');
    run('tag', '-a', 'v1', '-m', 'v1', h.base);
  });
  after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

  test('snapshot reads branches, tracking and tags', async () => {
    const s = await git.snapshot();
    assert.deepEqual(s.head, { ref: 'refs/heads/main', hash: h.merge });
    assert.deepEqual(s.branches.map(b => b.name), ['features/x', 'main', 'origin/main']);
    const main = s.branches[1];
    assert.equal(main.upstream, 'refs/remotes/origin/main');
    assert.equal(main.upstreamRemote, 'origin');
    assert.equal(main.upstreamRemoteRef, 'refs/heads/main');
    assert.deepEqual([main.ahead, main.behind], [3, 0]);
    assert.deepEqual(s.tags, [{ name: 'v1', hash: h.base }]);
    assert.equal(s.operation, undefined);
  });

  test('history pages, excludes and follows first parents', async () => {
    const first = await git.history({ tips: [h.merge], limit: 2 });
    assert.equal(first.commits[0].hash, h.merge);
    assert.deepEqual(first.commits[0].parents, [h.main, h.feature]);
    assert.equal(first.hasMore, true);
    const rest = await git.history({ tips: [h.merge], skip: 2, limit: 2 });
    assert.equal(rest.hasMore, false);
    assert.equal(rest.commits.at(-1)!.subject, 'საწყისი commit');
    assert.equal(rest.commits.at(-1)!.author, 'გიორგი');
    const excluded = await git.history({ tips: [h.merge], exclude: [h.main], limit: 10 });
    assert.deepEqual(excluded.commits.map(c => c.hash), [h.merge, h.feature]);
    const parents = await git.history({ tips: [h.merge], limit: 10, firstParent: true });
    assert.deepEqual(parents.commits.map(c => c.hash), [h.merge, h.main, h.base]);
    assert.deepEqual(await git.history({ tips: [], limit: 10 }), { commits: [], hasMore: false });
  });

  test('history filters by message body, author and id', async () => {
    const find = async (filter: string, filterScope: 'all' | 'message' | 'author' | 'id', limit = 10) => {
      const { commits, hasMore } = await git.history({ tips: [h.merge], limit, filter, filterScope });
      return [commits.map(c => c.hash), hasMore];
    };
    assert.deepEqual(await find('boss-1', 'message'), [[h.base], false]);
    assert.deepEqual(await find('boss-1', 'author'), [[], false]);
    assert.deepEqual(await find(h.main.slice(0, 7), 'id'), [[h.main], false]);
    assert.deepEqual(await find('გიორგი', 'all', 1), [[h.merge], true]);
  });

  test('details of normal, root and merge commits', async () => {
    const root = await git.details(h.base);
    assert.equal(root.message, 'საწყისი commit\n\nbody mentions BOSS-1');
    assert.deepEqual(root.files, [{ status: 'A', path: 'ტექსტი.txt' }]);
    assert.deepEqual((await git.details(h.merge)).files, [{ status: 'A', path: 'b.txt' }]);
  });

  test('a conflicted merge is reported and can be aborted', async () => {
    run('switch', '-c', 'left', h.base);
    commit('ტექსტი.txt', 'left\n', 'left');
    run('switch', '-c', 'right', h.base);
    commit('ტექსტი.txt', 'right\n', 'right');
    await assert.rejects(git.run('merge', 'refs/heads/left'), GitError);
    assert.deepEqual(await git.operation(), { kind: 'merge', conflicts: 1 });
    await git.run('merge', '--abort');
    assert.equal(await git.operation(), undefined);

    await assert.rejects(git.run('rebase', 'refs/heads/left'), GitError);
    assert.deepEqual(await git.operation(), { kind: 'rebase', conflicts: 1 });
    writeFileSync(path.join(dir, 'ტექსტი.txt'), 'both\n');
    run('add', '-A');
    assert.deepEqual(await git.operation(), { kind: 'rebase', conflicts: 0 });
    await git.run('rebase', '--continue');
    assert.equal(await git.operation(), undefined);
    assert.equal(run('log', '-1', '--format=%s'), 'right');

    await assert.rejects(git.run('cherry-pick', h.main, 'refs/heads/left', h.base), GitError);
    assert.equal((await git.operation())?.kind, 'cherry-pick');
    await git.run('cherry-pick', '--abort');
    run('switch', 'main');
  });

  test('branch names are validated', async () => {
    assert.equal(await git.isValidBranchName('features/ok'), true);
    for (const bad of ['a..b', 'a b', '-x', '@{-1}', 'x.lock']) assert.equal(await git.isValidBranchName(bad), false, bad);
  });

  test('an empty repository and a detached HEAD', async () => {
    run('init', '-b', 'main', 'empty');
    const empty = await new Git('git', path.join(dir, 'empty')).snapshot();
    assert.deepEqual([empty.head, empty.branches], [{ ref: 'refs/heads/main', hash: undefined }, []]);
    run('switch', '--detach', h.base);
    assert.deepEqual((await git.snapshot()).head, { ref: undefined, hash: h.base });
    run('switch', 'main');
  });
});

test('parseRefs matches remotes with slashes and notices deleted upstreams', () => {
  const line = (...fields: string[]) => [...fields, ...Array(8 - fields.length).fill('')].join('\0');
  const { branches } = parseRefs([
    line('refs/heads/old', 'h1', '', '', 'refs/remotes/origin/old', 'origin', 'refs/heads/old', 'gone'),
    line('refs/heads/new', 'h2', '', '', 'refs/remotes/origin/new', 'origin', 'refs/heads/new', 'ahead 2, behind 13'),
    line('refs/remotes/team/a/main', 'h3'),
    line('refs/remotes/origin/HEAD', 'h3', '', 'refs/remotes/origin/main')
  ].join('\n'), ['team', 'team/a', 'origin']);
  assert.equal(branches.length, 3);
  assert.deepEqual([branches[0].gone, branches[0].upstream], [true, undefined]);
  assert.deepEqual([branches[1].ahead, branches[1].behind], [2, 13]);
  assert.equal(branches[2].remote, 'team/a');
});

test('parseNameStatus', () => {
  assert.deepEqual(parseNameStatus('M\0a b.txt\0R087\0old.txt\0new.txt\0D\0gone\0'), [
    { status: 'M', path: 'a b.txt' },
    { status: 'R', oldPath: 'old.txt', path: 'new.txt' },
    { status: 'D', path: 'gone' }
  ]);
  assert.deepEqual(parseNameStatus(''), []);
});
