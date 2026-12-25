import * as vscode from 'vscode';
import { glyph, IconTheme, Languages, type LanguageContribution, type ThemeKind } from './iconTheme';
import { buildFileTree, MAX_FILES, type FileFolder } from './shared/fileTree';
import type { FileChange, FileIcon, FileIcons } from './shared/protocol';

const VSCODE_ICONS = 'vscode-icons-team.vscode-icons';
const IMAGE_TYPES: Record<string, string> = { svg: 'image/svg+xml', png: 'image/png', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

interface LoadedTheme {
  theme: IconTheme;
  /** The folder that paths in the theme are relative to. */
  folder: vscode.Uri;
  languages: Languages;
  /** Files of the theme as `data:` URIs. */
  data: Map<string, Promise<string | undefined>>;
}

/**
 * Icons for changed files: from the vscode-icons extension when it is installed,
 * otherwise from the file icon theme that VS Code uses.
 *
 * The pages get the images as data. Their `localResourceRoots` would have to include the
 * folder of the theme, and changing those when the user picks another theme reloads the page.
 */
export class FileIconProvider {
  private loaded?: Promise<LoadedTheme | undefined>;

  constructor(private readonly log: (line: string) => void) {}

  /** Call when the theme, the extensions or the file associations changed. */
  reset(): void {
    this.loaded = undefined;
  }

  /** Undefined when there is no usable icon theme. */
  async resolve(allFiles: FileChange[]): Promise<FileIcons | undefined> {
    try {
      const loaded = await (this.loaded ??= this.load());
      return loaded && await collect(loaded, allFiles.slice(0, MAX_FILES));
    } catch (e) {
      this.log(`Cannot load the file icon theme: ${e instanceof Error ? e.message : e}`);
      return undefined;
    }
  }

  private async load(): Promise<LoadedTheme | undefined> {
    const uri = themeUri();
    if (!uri) return undefined;
    const theme = new IconTheme(new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)));
    const contributions = vscode.extensions.all.flatMap(e => (e.packageJSON.contributes?.languages ?? []) as LanguageContribution[]);
    const associations = vscode.workspace.getConfiguration('files').get<Record<string, string>>('associations', {});
    return { theme, folder: vscode.Uri.joinPath(uri, '..'), languages: new Languages(contributions, associations), data: new Map() };
  }
}

function themeUri(): vscode.Uri | undefined {
  const themes = (extension?: vscode.Extension<unknown>) =>
    ((extension?.packageJSON.contributes?.iconThemes ?? []) as { id: string; path: string }[])
      .map(({ id, path }) => ({ id, uri: vscode.Uri.joinPath(extension!.extensionUri, path) }));
  const [preferred] = themes(vscode.extensions.getExtension(VSCODE_ICONS));
  if (preferred) return preferred.uri;
  const active = vscode.workspace.getConfiguration('workbench').get<string | null>('iconTheme');
  return active ? vscode.extensions.all.flatMap(themes).find(t => t.id === active)?.uri : undefined;
}

function themeKind(): ThemeKind {
  switch (vscode.window.activeColorTheme.kind) {
    case vscode.ColorThemeKind.Light: return 'light';
    case vscode.ColorThemeKind.Dark: return 'dark';
    default: return 'highContrast';
  }
}

async function collect(loaded: LoadedTheme, files: FileChange[]): Promise<FileIcons> {
  const { theme, languages } = loaded;
  const kind = themeKind();
  // Many files share an icon, so the message has each icon once and refers to it by position.
  const ids: string[] = [];
  const positions = new Map<string, number>();
  const position = (id: string | undefined): number => {
    if (id === undefined || !theme.definitions.has(id)) return -1;
    let found = positions.get(id);
    if (found === undefined) positions.set(id, (found = ids.push(id) - 1));
    return found;
  };

  const folders: FileIcons['folders'] = [];
  const visit = (folder: FileFolder) => {
    for (const f of folder.folders) {
      folders.push([f.path, position(theme.folder(f.path, false, kind)), position(theme.folder(f.path, true, kind))]);
      visit(f);
    }
  };
  visit(buildFileTree(files));
  const fileIcons = files.map(f => position(theme.file(f.path, languages.find(f.path), kind)));

  const icons = await Promise.all(ids.map(id => toIcon(loaded, id)));
  const used = new Set(icons.map(i => i.font));
  const fonts = await Promise.all(theme.fonts.filter(f => used.has(f.id) && f.src?.length).map(async f => ({
    id: f.id, weight: f.weight, style: f.style, src: await dataUri(loaded, f.src[0].path, 'font/woff') ?? ''
  })));
  return { icons, fonts: fonts.filter(f => f.src), files: fileIcons, folders };
}

async function toIcon(loaded: LoadedTheme, id: string): Promise<FileIcon> {
  const { theme } = loaded;
  const definition = theme.definitions.get(id)!;
  const { iconPath, iconMaskPath, fontCharacter } = definition;
  if (iconPath || iconMaskPath) {
    if (theme.usesCurrentColor) return { mask: await dataUri(loaded, (iconPath || iconMaskPath)!) };
    const [image, mask] = await Promise.all([iconPath, iconMaskPath].map(p => (p ? dataUri(loaded, p) : undefined)));
    return { image, mask };
  }
  if (!fontCharacter) return {};
  const font = theme.fonts.find(f => f.id === definition.fontId) ?? theme.fonts[0];
  return { text: glyph(fontCharacter), font: font?.id, color: definition.fontColor, size: definition.fontSize ?? font?.size ?? '150%' };
}

function dataUri({ folder, data }: LoadedTheme, path: string, type?: string): Promise<string | undefined> {
  let uri = data.get(path);
  if (!uri) {
    const mime = type ?? IMAGE_TYPES[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ?? 'image/svg+xml';
    uri = Promise.resolve(vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder, path)))
      .then(bytes => `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`, () => undefined); // one missing image is no reason to show none
    data.set(path, uri);
  }
  return uri;
}
