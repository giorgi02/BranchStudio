import type { Event, Uri } from 'vscode';

/** The parts of the built-in `vscode.git` extension API (version 1) used here. */
export interface GitExtension {
  getAPI(version: 1): GitApi;
}

export interface GitApi {
  readonly git: { readonly path: string };
  readonly state: 'uninitialized' | 'initialized';
  readonly onDidChangeState: Event<'uninitialized' | 'initialized'>;
  readonly repositories: ApiRepository[];
  readonly onDidOpenRepository: Event<ApiRepository>;
  readonly onDidCloseRepository: Event<ApiRepository>;
  toGitUri(uri: Uri, ref: string): Uri;
  getRepository(uri: Uri): ApiRepository | null;
}

/**
 * Network commands go through this API rather than our own git process, because
 * it answers credential prompts with VS Code's sign-in.
 */
export interface ApiRepository {
  readonly rootUri: Uri;
  readonly state: { readonly onDidChange: Event<void> };
  status(): Promise<void>;
  fetch(options: { remote?: string; ref?: string; all?: boolean; prune?: boolean }): Promise<void>;
  pull(): Promise<void>;
  push(remoteName: string, refspec: string, setUpstream?: boolean, force?: ForcePushMode): Promise<void>;
}

export const enum ForcePushMode {
  Force = 0,
  ForceWithLease = 1
}
