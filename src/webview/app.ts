import type { Action, Prefs, RepoInfo, Snapshot, ToHost, View } from '../shared/protocol';

declare function acquireVsCodeApi(): { postMessage(message: ToHost): void };

const vscode = acquireVsCodeApi();

/** State every part of the page can read. Only the page scripts change it, on host messages. */
export const app = {
  prefs: {} as Prefs,
  dateFormat: '',
  repos: [] as RepoInfo[],
  root: undefined as string | undefined,
  snapshot: undefined as Snapshot | undefined,
  view: { refs: [], all: false, firstParent: false, dateOrder: false, filter: '', filterScope: 'all' } as View
};

export const send = (message: ToHost) => vscode.postMessage(message);
export const act = (action: Action) => send({ type: 'action', action });
export const setView = (change: Partial<View>) => send({ type: 'setView', view: { ...app.view, ...change } });

export function savePrefs(change: Prefs): void {
  Object.assign(app.prefs, change);
  send({ type: 'prefs', prefs: change });
}

/** Name of the checked out branch, or HEAD when detached. */
export function currentName(): string {
  return app.snapshot?.head.ref?.replace('refs/heads/', '') ?? 'HEAD';
}
