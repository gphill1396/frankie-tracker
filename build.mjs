// Builds src/ into a single self-contained index.html at the repo root (what GitHub Pages serves).
// Usage: npm install && npm run build
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';

const result = await build({
  entryPoints: ['src/App.tsx'],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  target: ['safari15', 'chrome100'],
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  nodePaths: process.env.NODE_PATH ? process.env.NODE_PATH.split(':') : [],
  legalComments: 'none',
});

const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = readFileSync('src/styles.css', 'utf8');
const html = readFileSync('src/index.template.html', 'utf8')
  .replace('/*CSS*/', () => css)
  .replace('/*JS*/', () => js);
writeFileSync('index.html', html);
console.log(`index.html written (${Math.round(html.length / 1024)} KB)`);
