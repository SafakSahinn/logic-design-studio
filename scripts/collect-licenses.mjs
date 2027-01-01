#!/usr/bin/env node
// Collects the licence texts of the npm packages that ship in the desktop installer
// and writes build/licenses-js/THIRD-PARTY-JS.txt (shipped as <resources>/licenses/js).
//
// What ships:
//   * The renderer bundle dist/ (vite): the runtime packages imported by src/ and what
//     they import (React, React DOM, scheduler, i18next, react-i18next, lucide-react, ...),
//     plus the CSS that Tailwind generates.
//   * electron-builder also copies the production `dependencies` of package.json, with
//     their whole dependency tree, into app.asar/node_modules (the `files` list does not
//     stop that). So every package reachable from `dependencies` (and the installed
//     `optionalDependencies` along the way, e.g. native .node binaries) is a copy we
//     distribute and needs its notice.
// devDependencies are not walked: electron-builder leaves them out and vite only bundles
// what src/ imports. The main process (electron/*.cjs) requires only Node built-ins and
// `electron`, so it adds nothing.
//
// Usage: node scripts/collect-licenses.mjs   (npm run licenses:collect)
// Fails (exit 1) when a package has no licence field or no licence file.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'build', 'licenses-js');
const OUT_FILE = path.join(OUT_DIR, 'THIRD-PARTY-JS.txt');

const LICENSE_FILE_RE = /^(licen[cs]e|copying|notice|unlicense)([-._].*)?$/i;

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

// Node-style resolution of a package directory from a requesting package directory.
function resolvePackageDir(name, fromDir) {
  let dir = fromDir;
  for (;;) {
    const candidate = path.join(dir, 'node_modules', name, 'package.json');
    if (fs.existsSync(candidate)) return path.dirname(candidate);
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function licenseId(pkg) {
  if (typeof pkg.license === 'string') return pkg.license.trim();
  if (pkg.license && typeof pkg.license.type === 'string') return pkg.license.type.trim();
  if (Array.isArray(pkg.licenses) && pkg.licenses.length) {
    const ids = pkg.licenses.map((l) => (typeof l === 'string' ? l : l && l.type)).filter(Boolean);
    if (ids.length) return ids.length === 1 ? ids[0] : `(${ids.join(' OR ')})`;
  }
  return null;
}

function repositoryUrl(pkg) {
  let r = pkg.repository;
  if (!r) return pkg.homepage || '(none given)';
  if (typeof r === 'object') r = r.url || '';
  r = String(r).trim();
  if (/^github:/.test(r)) r = 'https://github.com/' + r.slice(7);
  else if (/^[\w.-]+\/[\w.-]+$/.test(r)) r = 'https://github.com/' + r;
  r = r.replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/^ssh:\/\/git@/, 'https://').replace(/\.git$/, '');
  const dir = typeof pkg.repository === 'object' && pkg.repository.directory;
  return dir ? `${r} (directory ${dir})` : r;
}

function licenseFiles(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && LICENSE_FILE_RE.test(e.name))
    .map((e) => e.name)
    .sort();
}

function normalizeText(t) {
  return t.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n+$/, '') + '\n';
}

// Bare module specifiers imported by src/ (renderer) -> package names.
function rendererImports() {
  const names = new Set();
  const re = /(?:from\s+|import\s*\(\s*|@import\s+|import\s+)['"]([^'".\/][^'"]*)['"]/g;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(tsx?|m?js|css)$/.test(e.name)) {
        const src = fs.readFileSync(p, 'utf8');
        for (const m of src.matchAll(re)) {
          const spec = m[1];
          const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
          if (/^[@a-z0-9][\w.@/-]*$/i.test(name) && resolvePackageDir(name, ROOT)) names.add(name);
        }
      }
    }
  };
  walk(path.join(ROOT, 'src'));
  return names;
}

// Walk dependencies + installed optionalDependencies transitively from `roots`.
function walk(roots, fromDir) {
  const seen = new Map(); // dir -> info
  const missing = [];
  const queue = roots.map((name) => ({ name, fromDir, parent: 'package.json', optional: false }));
  while (queue.length) {
    const { name, fromDir: from, parent, optional } = queue.shift();
    const dir = resolvePackageDir(name, from);
    if (!dir) {
      if (!optional) missing.push(`${name} (required by ${parent})`);
      continue;
    }
    if (seen.has(dir)) continue;
    const pkg = readJson(path.join(dir, 'package.json'));
    seen.set(dir, { dir, pkg });
    for (const dep of Object.keys(pkg.dependencies || {})) {
      queue.push({ name: dep, fromDir: dir, parent: pkg.name, optional: false });
    }
    for (const dep of Object.keys(pkg.optionalDependencies || {})) {
      queue.push({ name: dep, fromDir: dir, parent: pkg.name, optional: true });
    }
  }
  return { seen, missing };
}

const rootPkg = readJson(path.join(ROOT, 'package.json'));
const prodRoots = Object.keys(rootPkg.dependencies || {}).sort();
const { seen: shipped, missing } = walk(prodRoots, ROOT);
const rendererRoots = [...rendererImports()].sort();
const { seen: renderer } = walk(rendererRoots, ROOT);

const problems = [];
for (const m of missing) problems.push(`not installed: ${m} (run npm install)`);

const entries = [];
for (const { dir, pkg } of [...shipped.values(), ...[...renderer.values()].filter((r) => !shipped.has(r.dir))]) {
  const id = licenseId(pkg);
  const files = licenseFiles(dir);
  const label = `${pkg.name}@${pkg.version}`;
  if (!id) problems.push(`${label}: no "license" field in ${path.relative(ROOT, dir)}/package.json`);
  if (!files.length) problems.push(`${label}: no licence file in ${path.relative(ROOT, dir)}`);
  const where = renderer.has(dir)
    ? 'renderer bundle (dist/) and app.asar/node_modules'
    : 'app.asar/node_modules (production dependency tree; not used by the renderer at run time)';
  entries.push({
    name: pkg.name,
    version: pkg.version,
    license: id || '(missing)',
    repository: repositoryUrl(pkg),
    where,
    texts: files.map((f) => ({ file: f, text: normalizeText(fs.readFileSync(path.join(dir, f), 'utf8')) })),
  });
}
// Tailwind's generated CSS is covered by the tailwindcss entry (it is a dependency).

if (problems.length) {
  console.error('collect-licenses: FAILED');
  for (const p of problems) console.error('  - ' + p);
  process.exit(1);
}

// Deduplicate identical name@version reached through different paths.
const byKey = new Map();
for (const e of entries) {
  const key = `${e.name}@${e.version}`;
  if (!byKey.has(key)) byKey.set(key, e);
}
const list = [...byKey.values()].sort((a, b) =>
  a.name === b.name ? (a.version < b.version ? -1 : a.version > b.version ? 1 : 0) : a.name < b.name ? -1 : 1,
);

const counts = {};
for (const e of list) counts[e.license] = (counts[e.license] || 0) + 1;
const countLines = Object.entries(counts)
  .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
  .map(([id, n]) => `  ${id}: ${n}`);

const SEP = '='.repeat(78);
const out = [];
out.push('Third-party JavaScript packages in Logic Design Studio ' + rootPkg.version);
out.push('');
out.push('Generated by scripts/collect-licenses.mjs (npm run licenses:collect). Do not edit.');
out.push('These packages are bundled into the renderer (dist/, inside resources/app.asar) and/or');
out.push('copied by electron-builder into resources/app.asar/node_modules as the production');
out.push('dependency tree of package.json. Each entry gives the package licence text(s) as found');
out.push('in the package. The CSS generated by Tailwind CSS is covered by the tailwindcss entry.');
out.push('');
out.push(`Packages: ${list.length}`);
out.push('Licences:');
out.push(...countLines);
out.push('');
out.push('Index:');
for (const e of list) out.push(`  ${e.name}@${e.version}  ${e.license}`);
for (const e of list) {
  out.push('');
  out.push(SEP);
  out.push(`${e.name}@${e.version}`);
  out.push(`License: ${e.license}`);
  out.push(`Repository: ${e.repository}`);
  out.push(`Shipped in: ${e.where}`);
  for (const t of e.texts) {
    out.push('');
    out.push(`--- ${t.file} ---`);
    out.push(t.text.replace(/\n$/, ''));
  }
}
out.push('');

fs.mkdirSync(OUT_DIR, { recursive: true });
// The whole folder ships as <resources>/licenses/js: keep only the one file in it.
for (const f of fs.readdirSync(OUT_DIR)) if (f !== path.basename(OUT_FILE)) fs.rmSync(path.join(OUT_DIR, f), { recursive: true, force: true });
fs.writeFileSync(OUT_FILE, out.join('\n'), 'utf8');

console.log(`collect-licenses: ${list.length} packages -> ${path.relative(ROOT, OUT_FILE)}`);
for (const e of list) console.log(`  ${e.name}@${e.version}  ${e.license}${e.where.startsWith('renderer') ? '  [renderer]' : ''}`);
console.log('Licences:');
console.log(countLines.join('\n'));
