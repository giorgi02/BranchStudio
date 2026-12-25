/**
 * Finds icons in a VS Code file icon theme, by the rules VS Code uses itself.
 * Must not import `vscode`: the tests run this file in plain Node.
 */

export type ThemeKind = 'dark' | 'light' | 'highContrast';

export interface IconDefinition {
  iconPath?: string;
  /** Drawn over the icon in the text colour. */
  iconMaskPath?: string;
  fontCharacter?: string;
  fontColor?: string;
  fontSize?: string;
  fontId?: string;
}

export interface IconFont {
  id: string;
  src: { path: string; format: string }[];
  weight?: string;
  style?: string;
  size?: string;
}

const MAPS = ['fileNames', 'fileExtensions', 'languageIds', 'folderNames', 'folderNamesExpanded'] as const;
const DEFAULTS = ['file', 'folder', 'folderExpanded'] as const;

type Associations = Record<(typeof MAPS)[number], Map<string, string>> & Partial<Record<(typeof DEFAULTS)[number], string>>;

/** What the search needs to know about a path: names in lower case, without folders further up. */
function lastNames(path: string): { name: string; parent?: string } {
  const [name, parent] = path.toLowerCase().split('/').reverse();
  return { name, parent };
}

/** `a.b.c` gives `b.c` and `c`. */
const extensions = (name: string) => name.split('.').slice(1).map((_, i, all) => all.slice(i).join('.'));

export class IconTheme {
  readonly definitions: Map<string, IconDefinition>;
  readonly fonts: IconFont[];
  /** Images are drawn in the text colour. */
  readonly usesCurrentColor: boolean;
  private readonly base: Associations;
  private readonly overrides: Partial<Record<ThemeKind, Associations>>;

  constructor(text: string) {
    const json = parseJsonc(text);
    this.definitions = new Map(Object.entries(json.iconDefinitions ?? {}));
    this.fonts = Array.isArray(json.fonts) ? json.fonts : [];
    this.usesCurrentColor = json.usesCurrentColor === true;
    this.base = associations(json);
    this.overrides = { light: associations(json.light), highContrast: associations(json.highContrast) };
  }

  /** Id of the definition for a file. `language` is the VS Code language id. */
  file(path: string, language: string | undefined, kind: ThemeKind): string | undefined {
    const { name, parent } = lastNames(path);
    return this.find('fileNames', [name], parent, kind)
      ?? this.find('fileExtensions', extensions(name), parent, kind)
      ?? (language && this.find('languageIds', language === 'jsonc' ? ['jsonc', 'json'] : [language], undefined, kind))
      ?? this.fallback('file', kind);
  }

  folder(path: string, expanded: boolean, kind: ThemeKind): string | undefined {
    const { name, parent } = lastNames(path);
    return (expanded ? this.find('folderNamesExpanded', [name], parent, kind) : undefined)
      ?? this.find('folderNames', [name], parent, kind)
      ?? (expanded ? this.fallback('folderExpanded', kind) : undefined)
      ?? this.fallback('folder', kind);
  }

  private find(map: (typeof MAPS)[number], keys: string[], parent: string | undefined, kind: ThemeKind): string | undefined {
    for (const key of keys) {
      for (const k of parent === undefined ? [key] : [`${parent}/${key}`, key]) {
        const id = this.overrides[kind]?.[map].get(k) ?? this.base[map].get(k);
        if (id !== undefined) return id;
      }
    }
    return undefined;
  }

  private fallback(name: (typeof DEFAULTS)[number], kind: ThemeKind): string | undefined {
    return this.overrides[kind]?.[name] ?? this.base[name];
  }
}

function associations(json: any): Associations {
  const lowerCaseMap = (o: Record<string, string> = {}) => new Map(Object.entries(o).map(([key, id]) => [key.toLowerCase(), id]));
  return {
    ...Object.fromEntries(MAPS.map(name => [name, lowerCaseMap(json?.[name])])),
    ...Object.fromEntries(DEFAULTS.map(name => [name, json?.[name]]))
  } as Associations;
}

/** Icon themes may contain comments and trailing commas. */
function parseJsonc(text: string): any {
  const keepStrings = (_: string, string?: string) => string ?? '';
  return JSON.parse(text
    .replace(/^\uFEFF/, '')
    .replace(/("(?:\\.|[^"\\])*")|\/\/.*|\/\*[\s\S]*?\*\//g, keepStrings)
    .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, keepStrings));
}

/** The character a definition shows; themes write it as a CSS escape (`\E001`). */
export function glyph(fontCharacter: string): string {
  const code = /^\\([0-9a-f]{1,6})$/i.exec(fontCharacter);
  return code ? String.fromCodePoint(parseInt(code[1], 16)) : fontCharacter;
}

/** An entry of `contributes.languages` in an extension manifest. */
export interface LanguageContribution {
  id: string;
  extensions?: string[];
  filenames?: string[];
  filenamePatterns?: string[];
}

/** Guesses the language of a file from its name. VS Code has no API for files that are not open. */
export class Languages {
  private readonly names = new Map<string, string>();
  private readonly extensions = new Map<string, string>();
  private readonly patterns: { pattern: RegExp; id: string }[] = [];

  /** `associations` is the `files.associations` setting. */
  constructor(languages: LanguageContribution[], private readonly associations: Record<string, string> = {}) {
    for (const { id, extensions = [], filenames = [], filenamePatterns = [] } of languages) {
      for (const e of extensions) this.extensions.set(e.toLowerCase().replace(/^\./, ''), id);
      for (const n of filenames) this.names.set(n.toLowerCase(), id);
      for (const p of filenamePatterns) this.patterns.push({ pattern: glob(p), id });
    }
  }

  find(path: string): string | undefined {
    const { name } = lastNames(path);
    const lower = path.toLowerCase();
    return Object.entries(this.associations).filter(([p]) => glob(p).test(lower)).sort((a, b) => b[0].length - a[0].length)[0]?.[1]
      ?? this.names.get(name)
      ?? this.patterns.find(p => p.pattern.test(lower))?.id
      ?? extensions(name).map(e => this.extensions.get(e)).find(id => id !== undefined);
  }
}

/** A glob with `*`, `**` and `?`. Without a slash it is matched against the file name only. */
function glob(pattern: string): RegExp {
  const source = pattern.toLowerCase().replace(/\*\*\/|\*\*|\*|\?|[.+^${}()|[\]\\]/g, token =>
    token === '**/' ? '(?:.*/)?' : token === '**' ? '.*' : token === '*' ? '[^/]*' : token === '?' ? '[^/]' : `\\${token}`);
  return new RegExp(`${pattern.includes('/') ? '^/?' : '(?:^|/)'}${source}$`);
}
