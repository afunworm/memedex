#!/usr/bin/env node
// wormkit check, copied into each app as frontend/src/wormkit/check.mjs. Run it first in the smoke test:
//   node frontend/src/wormkit/check.mjs
// Fails (exit 1) when:
//   - a kit file differs from what the last sync wrote (edited or deleted in the app), or
//   - the app doesn't follow the kit: it defines its own version of a kit component (np-modal next to wk-modal), its styles.scss
//     doesn't start from wormkit, the root has no <wk-host />, or index.html loads something from another site.
// Fix kit files by changing wormkit (in the hub) and syncing again, never by editing the copy. The app's CLAUDE.md is generated too:
// change instructions with the wormkit MCP tool update_instructions (or the hub's Instructions page).
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const LOCK = 'frontend/src/wormkit/wormkit.lock.json';
/** Hashes of the files that come from the hub and aren't committed (CLAUDE.md, the conventions, the wk- skills); not committed either. */
export const HUB_LOCK = 'frontend/src/wormkit/wormkit.hub.json';

/** Hash of a text file with line endings normalised, so a CRLF checkout still matches. */
export function hashText(text) { return createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex').slice(0, 16); }

/**
 * Compare the files listed in an app's locks with what is on disk. A file that comes from the hub may be absent (a fresh clone:
 * the next sync writes it); edited, it is reported like any kit file.
 */
export function verify(appRoot) {
  const lockPath = join(appRoot, LOCK);
  if (!existsSync(lockPath)) return { lock: null, changed: [], missing: [] };
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  const hubPath = join(appRoot, HUB_LOCK);
  const hubFiles = existsSync(hubPath) ? JSON.parse(readFileSync(hubPath, 'utf8')).files ?? {} : {};
  const changed = [], missing = [];
  for (const [rel, hash] of Object.entries({ ...lock.files, ...hubFiles })) {
    const p = join(appRoot, rel);
    if (!existsSync(p)) { if (!(rel in hubFiles)) missing.push(rel); }
    else if (hashText(readFileSync(p, 'utf8')) !== hash) changed.push(rel);
  }
  return { lock, changed, missing };
}

function walk(dir, ext) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'wormkit') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, ext)); else if (name.endsWith(ext)) out.push(p);
  }
  return out;
}

/** Does the app follow the kit? Returns a list of problems (empty = fine). */
export function conform(appRoot) {
  const problems = [];
  const src = join(appRoot, 'frontend', 'src');
  const rel = p => relative(appRoot, p).split('\\').join('/');

  // 1. No app copies of kit components.
  const kitNames = new Set();
  for (const f of walk(join(src, 'wormkit', 'angular'), '.ts')) {
    for (const m of readFileSync(f, 'utf8').matchAll(/selector:\s*'wk-([a-z-]+)'/g)) kitNames.add(m[1]);
  }
  const appTs = walk(join(src, 'app'), '.ts');
  for (const f of appTs) {
    for (const m of readFileSync(f, 'utf8').matchAll(/selector:\s*'([a-z][a-z0-9]*)-([a-z-]+)'/g)) {
      if (m[1] !== 'wk' && kitNames.has(m[2])) problems.push(`${rel(f)}: <${m[1]}-${m[2]}> duplicates the kit's <wk-${m[2]}>; use the kit's and delete this one`);
    }
  }

  // 2. Styles start from the kit.
  const styles = join(src, 'styles.scss');
  if (existsSync(styles) && !/@use\s+['"]wormkit\/wormkit['"]/.test(readFileSync(styles, 'utf8')))
    problems.push(`frontend/src/styles.scss: must start with @use 'wormkit/wormkit'; (brand and choices come from apps.json)`);

  // 3. Toasts and dialogs come from <wk-host />.
  if (appTs.length && !appTs.some(f => readFileSync(f, 'utf8').includes('<wk-host')))
    problems.push('frontend/src/app: put <wk-host /> once in the root component (toasts, confirm/prompt, theme)');

  // 4. Nothing loads from other sites (fonts, CDNs, analytics).
  const index = join(src, 'index.html');
  if (existsSync(index)) {
    const hosts = new Set([...readFileSync(index, 'utf8').matchAll(/<(?:link|script)\b[^>]*\b(?:href|src)=["'](?:https?:)?\/\/([^"'/]+)/gi)].map(m => m[1]));
    for (const h of hosts) problems.push(`frontend/src/index.html: loads from ${h}; the apps make no outside requests (system fonts, no CDNs)`);
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
  const { lock, changed, missing } = verify(appRoot);
  if (!lock) { console.error(`wormkit: no ${LOCK}. Run: node ~/.wormkit/wk.mjs adopt (an app not on wormkit yet) or … sync`); process.exit(1); }
  let bad = false;
  if (changed.length || missing.length) {
    bad = true;
    console.error(`wormkit ${lock.version}: kit files differ from the last sync.`);
    for (const f of changed) console.error(`  edited   ${f}${f === 'CLAUDE.md' ? '  (generated: use the wormkit MCP tool update_instructions, or apps/<Name>.md in wormkit)' : ''}`);
    for (const f of missing) console.error(`  missing  ${f}`);
    console.error('  Make the change in wormkit (the hub), then sync again (never edit the copy).');
  }
  const problems = conform(appRoot);
  if (problems.length) {
    bad = true;
    console.error(`wormkit ${lock.version}: the app doesn't follow the kit yet.`);
    for (const p of problems) console.error(`  ${p}`);
  }
  if (bad) process.exit(1);
  console.log(`wormkit ${lock.version}: ${Object.keys(lock.files).length} kit files match; the app follows the kit.`);
}
