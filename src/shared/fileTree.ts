import type { FileChange } from './protocol';

/** Commits can change any number of files; the pages list only this many. */
export const MAX_FILES = 1000;

export interface FileFolder {
  /** Several names (`a/b`) when the folders between hold nothing else. */
  name: string;
  path: string;
  folders: FileFolder[];
  files: { name: string; file: FileChange; /** Position in the list the tree was built from. */ index: number }[];
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });

/** Arranges changed files by folder. The returned root has no name of its own. */
export function buildFileTree(files: FileChange[]): FileFolder {
  const root: FileFolder = { name: '', path: '', folders: [], files: [] };
  const known = new Map([['', root]]);
  const folderAt = (path: string): FileFolder => {
    let folder = known.get(path);
    if (!folder) {
      const slash = path.lastIndexOf('/');
      folder = { name: path.slice(slash + 1), path, folders: [], files: [] };
      known.set(path, folder);
      folderAt(path.slice(0, Math.max(0, slash))).folders.push(folder);
    }
    return folder;
  };
  files.forEach((file, index) => {
    const slash = file.path.lastIndexOf('/');
    folderAt(file.path.slice(0, Math.max(0, slash))).files.push({ name: file.path.slice(slash + 1), file, index });
  });
  root.folders = root.folders.map(compact).sort(byName);
  root.files.sort(byName);
  return root;
}

function compact(folder: FileFolder): FileFolder {
  let { name } = folder;
  while (folder.folders.length === 1 && !folder.files.length) {
    folder = folder.folders[0];
    name += `/${folder.name}`;
  }
  return { ...folder, name, folders: folder.folders.map(compact).sort(byName), files: folder.files.sort(byName) };
}
