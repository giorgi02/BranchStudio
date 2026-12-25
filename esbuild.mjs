import * as esbuild from 'esbuild';
import { readdirSync } from 'node:fs';

const production = process.argv.includes('--production');
const common = { bundle: true, logLevel: 'info', minify: production, sourcemap: production ? false : 'linked' };

if (process.argv.includes('--tests')) {
  await esbuild.build({
    ...common,
    entryPoints: readdirSync('src/test').filter(f => f.endsWith('.test.ts')).map(f => `src/test/${f}`),
    outdir: 'dist-test',
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    logLevel: 'warning'
  });
} else {
  const configs = [
    {
      ...common,
      entryPoints: ['src/extension.ts'],
      outfile: 'dist/extension.js',
      platform: 'node',
      format: 'cjs',
      target: 'node20',
      external: ['vscode']
    },
    {
      ...common,
      entryPoints: { sidebar: 'src/webview/sidebarPage.ts', history: 'src/webview/historyPage.ts', style: 'src/webview/style.css' },
      outdir: 'dist',
      platform: 'browser',
      format: 'iife',
      target: 'es2022',
      assetNames: '[name]',
      loader: { '.ttf': 'file' }
    }
  ];
  if (process.argv.includes('--watch')) {
    for (const config of configs) await (await esbuild.context(config)).watch();
  } else {
    await Promise.all(configs.map(config => esbuild.build(config)));
  }
}
