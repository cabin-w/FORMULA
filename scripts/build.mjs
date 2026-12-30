// Static production build for GitHub Pages.
// The game has no bundler by design: ship the local source modules, fonts and
// vendor files unchanged, minus dev/test material. Run with `npm run build`.

import {
  cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const entries = ['index.html', 'css', 'js', 'vendor', 'assets', '.nojekyll'];

if (path.dirname(dist) !== root || path.basename(dist) !== 'dist') {
  throw new Error('Unexpected output directory');
}
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const files = [];
function walk(dir, rel = '') {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const relative = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(abs, relative);
    else files.push({ abs, relative, bytes: statSync(abs).size });
  }
}

for (const entry of entries) {
  const from = path.join(root, entry);
  if (!existsSync(from)) throw new Error(`Missing build input: ${entry}`);
  cpSync(from, path.join(dist, entry), { recursive: true });
}
walk(dist);

// Fail the build if a browser module or CSS resource points at a file that was
// not copied. This catches the classic "works in the repo, 404 on Pages" bug.
const missing = [];
const relativeRef = (from, spec) => {
  const clean = spec.split(/[?#]/)[0];
  if (!clean || !clean.startsWith('.') || !/\.(?:js|mjs|css|woff2?|png|jpg|svg)$/i.test(clean)) return;
  const target = path.normalize(path.join(path.dirname(from), clean));
  if (!existsSync(target)) missing.push(`${path.relative(dist, from)} -> ${spec}`);
};
for (const file of files.filter((f) => f.relative.startsWith('js/') && f.relative.endsWith('.js'))) {
  const text = readFileSync(file.abs, 'utf8');
  for (const match of text.matchAll(/(?:from\s+|import\s+)['"](\.[^'"]+)['"]/g)) relativeRef(file.abs, match[1]);
}
for (const file of files.filter((f) => f.relative.startsWith('css/') && f.relative.endsWith('.css'))) {
  const text = readFileSync(file.abs, 'utf8');
  for (const match of text.matchAll(/url\((['"]?)([^)'"]+)\1\)/g)) relativeRef(file.abs, match[2]);
}
const index = readFileSync(path.join(dist, 'index.html'), 'utf8');
for (const match of index.matchAll(/(?:href|src)=["']([^"'#]+)["']/g)) {
  const spec = match[1];
  if (spec.startsWith('.') || /^[a-z0-9_-]+\//i.test(spec)) relativeRef(path.join(dist, 'index.html'), spec);
}
if (missing.length) {
  console.error('Build validation failed. Missing references:\n' + missing.join('\n'));
  rmSync(dist, { recursive: true, force: true });
  process.exit(1);
}

const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const manifest = {
  name: pkg.name,
  version: pkg.version,
  builtAt: new Date().toISOString(),
  entries: entries,
  files: files.length,
  bytes: files.reduce((sum, f) => sum + f.bytes, 0),
};
writeFileSync(path.join(dist, 'build.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Built ${manifest.files} files (${(manifest.bytes / 1024).toFixed(0)} KiB) → dist/`);
