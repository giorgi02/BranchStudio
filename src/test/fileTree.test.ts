import assert from 'node:assert/strict';
import { test } from 'node:test';
import { glyph, IconTheme, Languages } from '../iconTheme';
import { buildFileTree, type FileFolder } from '../shared/fileTree';

const files = (...paths: string[]) => paths.map(path => ({ status: 'M' as const, path }));
const print = (folder: FileFolder, indent = ''): string[] => [
  ...folder.folders.flatMap(f => [`${indent}${f.name}/`, ...print(f, `${indent}  `)]),
  ...folder.files.map(f => `${indent}${f.name}#${f.index}`)
];

test('files are arranged by folder, folders first', () => {
  assert.deepEqual(print(buildFileTree(files('README.md', 'src/z.ts', 'a.txt', 'src/web/b10.ts', 'src/web/b2.ts'))), [
    'src/', '  web/', '    b2.ts#4', '    b10.ts#3', '  z.ts#1', 'a.txt#2', 'README.md#0'
  ]);
});

test('folders that only hold another folder are joined', () => {
  const tree = buildFileTree(files('a/b/c/x', 'a/b/d/y', 'constructor/__proto__/z'));
  assert.deepEqual(print(tree), ['a/b/', '  c/', '    x#0', '  d/', '    y#1', 'constructor/__proto__/', '  z#2']);
  assert.equal(tree.folders[0].path, 'a/b');
});

const theme = new IconTheme(`{
  // comments and trailing commas are allowed
  "iconDefinitions": { "a": { "iconPath": "./http://x.svg" }, },
  "file": "file", "folder": "folder", "folderExpanded": "folderOpen",
  "fileNames": { "Package.json": "npm", ".github/config.yml": "github" },
  "fileExtensions": { "ts": "ts", "d.ts": "dts" },
  "languageIds": { "json": "json", "markdown": "md" }, /* block */
  "folderNames": { "src": "src" }, "folderNamesExpanded": { "src": "srcOpen" },
  "light": { "file": "fileLight", "fileExtensions": { "ts": "tsLight" } }
}`);

test('the most specific icon wins', () => {
  const file = (path: string, language?: string) => theme.file(path, language, 'dark');
  assert.equal(file('x/package.json', 'json'), 'npm');
  assert.equal(file('.github/config.yml'), 'github');
  assert.equal(file('config.yml'), 'file');
  assert.equal(file('a.test.ts'), 'ts');
  assert.equal(file('a.d.ts'), 'dts');
  assert.equal(file('tsconfig.json', 'jsonc'), 'json');
  assert.equal(file('constructor'), 'file');
  assert.equal(theme.definitions.get('a')?.iconPath, './http://x.svg');
});

test('folders and light themes', () => {
  assert.equal(theme.folder('a/src', false, 'dark'), 'src');
  assert.equal(theme.folder('a/src', true, 'dark'), 'srcOpen');
  assert.equal(theme.folder('a/other', true, 'dark'), 'folderOpen');
  assert.equal(theme.file('a.ts', undefined, 'light'), 'tsLight');
  assert.equal(theme.file('a.d.ts', undefined, 'light'), 'dts');
  assert.equal(theme.file('a', undefined, 'light'), 'fileLight');
  assert.equal(theme.file('a', undefined, 'highContrast'), 'file');
});

test('languages are found by name, pattern and extension', () => {
  const languages = new Languages([
    { id: 'typescript', extensions: ['.ts'] },
    { id: 'dockerfile', filenames: ['Dockerfile'], filenamePatterns: ['Dockerfile.*'] },
    { id: 'jsonc', filenamePatterns: ['**/.vscode/*.json'] },
    { id: 'json', extensions: ['.json'] }
  ], { '*.foo': 'typescript', '**/special/**': 'json' });
  const cases: [string, string | undefined][] = [
    ['src/A.TS', 'typescript'], ['x/dockerfile', 'dockerfile'], ['Dockerfile.dev', 'dockerfile'], ['.vscode/launch.json', 'jsonc'],
    ['launch.json', 'json'], ['a.foo', 'typescript'], ['x/special/a.ts', 'json'], ['Makefile', undefined]
  ];
  for (const [path, id] of cases) assert.equal(languages.find(path), id, path);
});

test('font characters are written as CSS escapes', () => {
  assert.equal(glyph('\\E001'), '\uE001');
  assert.equal(glyph('x'), 'x');
});
