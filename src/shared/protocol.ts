/** Types shared by the extension host and the webview. */

export interface Branch {
  /** Full ref name, e.g. `refs/heads/features/x`. */
  ref: string;
  /** Short name; for remote branches it includes the remote (`origin/features/x`). */
  name: string;
  kind: 'local' | 'remote';
  hash: string;
  /** Remote branches only. */
  remote?: string;
  /** Local branches only: full ref name of the upstream, when it exists. */
  upstream?: string;
  /** The remote and ref on that remote that the upstream points to. */
  upstreamRemote?: string;
  upstreamRemoteRef?: string;
  /** The configured upstream no longer exists. */
  gone?: boolean;
  ahead: number;
  behind: number;
}

export interface Tag {
  name: string;
  hash: string;
}

export interface Head {
  /** Full ref name, or undefined when HEAD is detached. */
  ref?: string;
  /** Undefined in a repository without commits. */
  hash?: string;
}

export type OperationKind = 'merge' | 'rebase' | 'cherry-pick' | 'revert';

export interface Operation {
  kind: OperationKind;
  conflicts: number;
}

export interface Snapshot {
  head: Head;
  branches: Branch[];
  tags: Tag[];
  operation?: Operation;
}

export interface Commit {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  /** Unix seconds. */
  date: number;
  subject: string;
}

export type FilterScope = 'all' | 'message' | 'author' | 'id';

export interface View {
  /** Full ref names whose history is shown; `HEAD` when detached. */
  refs: string[];
  /** Show every branch; `refs` is ignored. */
  all: boolean;
  firstParent: boolean;
  dateOrder: boolean;
  filter: string;
  filterScope: FilterScope;
}

export interface FileChange {
  status: 'A' | 'M' | 'D' | 'R' | 'C' | 'T' | 'U';
  path: string;
  oldPath?: string;
}

export interface CommitDetails extends Commit {
  committer: string;
  committerEmail: string;
  commitDate: number;
  message: string;
  files: FileChange[];
}

/** One icon of a file icon theme: an image, a mask filled with the text colour, or a character of a font. */
export interface FileIcon {
  image?: string;
  mask?: string;
  text?: string;
  font?: string;
  color?: string;
  size?: string;
}

/** Icons for the files of a commit. Numbers are positions in `icons`, -1 when the theme has none. */
export interface FileIcons {
  icons: FileIcon[];
  fonts: { id: string; src: string; weight?: string; style?: string }[];
  /** In the order of the files. */
  files: number[];
  folders: [path: string, closed: number, open: number][];
}

/** UI preferences, owned by the pages and stored by the host. */
export interface Prefs {
  detailsHeight?: number;
  columns?: Record<string, number>;
  collapsed?: string[];
  showLocal?: boolean;
  showRemote?: boolean;
  showTags?: boolean;
  firstParent?: boolean;
  dateOrder?: boolean;
}

export type ActionName =
  | 'fetch' | 'fetchPrune' | 'pull' | 'push' | 'forcePush' | 'sync'
  | 'checkout' | 'newBranch' | 'merge' | 'rebase' | 'rename' | 'delete'
  | 'cherryPick' | 'revert' | 'reset' | 'checkoutCommit'
  | 'continue' | 'skip' | 'abort' | 'resolve'
  | 'copy' | 'showLog';

export interface Action {
  name: ActionName;
  /** Branch the action applies to (full ref name). */
  ref?: string;
  /** Commit the action applies to. */
  hash?: string;
  /** Text for `copy`. */
  text?: string;
}

export interface RepoInfo {
  root: string;
  name: string;
}

export type ToHost =
  | { type: 'ready' }
  | { type: 'refresh' }
  | { type: 'setRepo'; root: string }
  | { type: 'showBranches' }
  | { type: 'setView'; view: View }
  | { type: 'loadMore' }
  | { type: 'details'; hash: string }
  | { type: 'openFile'; hash: string; index: number }
  | { type: 'openAll'; hash: string }
  | { type: 'action'; action: Action }
  /** Only the preferences that changed. */
  | { type: 'prefs'; prefs: Prefs };

export type ToWebview =
  | { type: 'init'; prefs: Prefs; dateFormat: string }
  | { type: 'state'; repos: RepoInfo[]; root?: string; snapshot?: Snapshot; view: View }
  | {
      type: 'history';
      append: boolean;
      commits: Commit[];
      hasMore: boolean;
      /** Set when the view is a single branch with an upstream. */
      incoming?: Commit[];
      outgoing?: string[];
    }
  /** `icons` is missing when there is no file icon theme to use. */
  | { type: 'details'; details: CommitDetails; icons?: FileIcons }
  | { type: 'busy'; label?: string }
  | { type: 'loading'; loading: boolean }
  | { type: 'notice'; kind: 'info' | 'warning' | 'error'; text: string };
