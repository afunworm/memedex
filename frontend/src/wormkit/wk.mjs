#!/usr/bin/env node
// wormkit client: talks to the wormkit hub with an API key. No dependencies (Node 18+).
// Synced into every app as frontend/src/wormkit/wk.mjs and installed per computer as ~/.wormkit/wk.mjs.
//
//   node wk.mjs setup --url https://wormkit.example.com --key wk_… [--no-mcp] [--no-session-sync]   once per computer: saves the key,
//                                              installs Claude's skills, the ~/.claude/CLAUDE.md note, the hooks and the MCP server
//   node wk.mjs sync [--force] [--app Name]    in an app: bring its kit copy (styles, components, conventions, CLAUDE.md) up to date
//   node wk.mjs status                         in an app: its kit version against the hub's
//   node wk.mjs new <Name> --description "…" [--title "…"] [--port N] [--prefix ab] [--accent #hex --accent2 #hex] [--dir path]
//                  [--no-install] [--uses design]           a new app from the starter (--uses design: it keeps its own CLAUDE.md)
//   node wk.mjs adopt [Name] --uses all|instructions|design [--house-rules | --no-house-rules] [--description "…"] [--prefix ab]
//                  [--port N] [--accent #hex --accent2 #hex]
//                                              in an existing project not on wormkit yet: register it and do the first sync.
//                                              all: design + instructions; instructions: only its CLAUDE.md (any project);
//                                              design: only the design (it keeps its own CLAUDE.md). Its CLAUDE.md becomes its
//                                              instructions in the hub; --house-rules adds the template's house rules to them
//   node wk.mjs sync --version 0.5.1           in an app: hold it at an earlier release (while a problem is sorted out)
//   node wk.mjs releases                       every kit release, newest first
//   node wk.mjs rollback 0.5.1 ["why"]         restore the design to a release (admin key); works when the hub's pages don't
//   node wk.mjs whoami                         which hub and key this computer uses
//   node wk.mjs hook                           (Claude Code PreToolUse hook: blocks edits to generated CLAUDE.md files)
//   node wk.mjs session                        (Claude Code SessionStart hook: syncs the app a session starts in)
// The key comes from WORMKIT_KEY / WORMKIT_URL, else ~/.wormkit/config.json (written by setup).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOME = join(homedir(), '.wormkit');
const CONFIG = join(HOME, 'config.json');
// Where an app's locks are: with the kit next to it, or (an app that only takes its instructions, maybe not a web app at all) in
// .wormkit/ at the project root. `lock` is committed; `hub` lists the files that come from the hub and is not.
const KIT_LOCKS = { lock: 'frontend/src/wormkit/wormkit.lock.json', hub: 'frontend/src/wormkit/wormkit.hub.json' };
const BARE_LOCKS = { lock: '.wormkit/lock.json', hub: '.wormkit/hub.json' };
const LOCK = KIT_LOCKS.lock;
const locksFor = uses => uses === 'instructions' ? BARE_LOCKS : KIT_LOCKS;
/** What a design-only app's own CLAUDE.md gets, so Claude knows the kit's rules (the same section a generated CLAUDE.md ends with). */
const KIT_SECTION = `## The kit (wormkit)

Built on wormkit: the shared design, \`wk-\` components and how apps built on them work, versioned with the design and imported here.

@frontend/src/wormkit/CONVENTIONS.md
`;
const args = process.argv.slice(3);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const flag = n => args.includes(n);
const say = m => console.log(`\x1b[32m[wormkit]\x1b[0m ${m}`);
const die = m => { console.error(`\x1b[31m[wormkit]\x1b[0m ${m}`); process.exit(1); };
const hashText = t => createHash('sha256').update(t.replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
const write = (p, text) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };

/** The hub and key. `quiet` returns null instead of stopping when there is none (hooks must never fail). */
function config(quiet = false) {
  let file = {};
  try { file = existsSync(CONFIG) ? JSON.parse(readFileSync(CONFIG, 'utf8')) : {}; } catch { if (!quiet) die(`${CONFIG} is not valid JSON.`); }
  const url = (process.env.WORMKIT_URL || file.url || '').replace(/\/+$/, '');
  const key = process.env.WORMKIT_KEY || file.key || '';
  if (!url || !key) return quiet ? null : die('No hub configured. Run: node wk.mjs setup --url <hub address> --key <API key from the hub\'s API keys page>');
  return { url, key };
}

/** What a bundle would change in an app: files new or different (or hub-only files not on disk), and files it no longer has. */
function diffLock(lock, bundle, absent = []) {
  const theirs = bundle.lock.files, ours = lock?.files ?? {};
  return {
    newer: Object.keys(theirs).filter(f => ours[f] !== theirs[f] || absent.includes(f)),
    gone: Object.keys(ours).filter(f => !(f in theirs) && f !== 'CLAUDE.md'),
  };
}
const describe = f => f === 'CLAUDE.md' ? 'CLAUDE.md (instructions)' : f === 'frontend/src/wormkit/wormkit.scss' ? `${f} (brand, variants, local parts)` : f;

/** Keep this computer's installed client (the one the hooks run) as new as the one the hub ships. */
function refreshClient(bundle) {
  const installed = join(HOME, 'wk.mjs'), text = bundle.files['frontend/src/wormkit/wk.mjs'];
  // never with an older client (a hub not yet redeployed) that lacks a command the installed hooks run
  if (!text || !['async hook()', 'async session()'].every(c => text.includes(c))) return;
  try {
    if (existsSync(installed) && readFileSync(installed, 'utf8').replace(/\r\n/g, '\n') !== text) writeFileSync(installed, text);
  } catch { /* best effort */ }
}

async function api(method, path, body, cfg = config()) {
  let r;
  try {
    r = await fetch(cfg.url + path, { method, headers: { authorization: `Bearer ${cfg.key}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch (e) { die(`Can't reach the hub at ${cfg.url} (${e.cause?.code || e.message}).`); }
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = { message: text.slice(0, 300) }; }
  if (!r.ok) die(`${method} ${path}: ${r.status} ${Array.isArray(data.message) ? data.message.join(', ') : data.message || r.statusText}`);
  return data;
}

/** The app folder this command runs in: the nearest parent with frontend/src. */
function appRoot(start = process.cwd()) {
  let d = resolve(start);
  for (;;) {
    if (existsSync(join(d, 'frontend', 'src'))) return d;
    const up = dirname(d);
    if (up === d) return null;
    d = up;
  }
}

const readJson = p => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };

/** The wormkit app this folder is in: the nearest parent with a lock (either kind). { root, locks } or null. */
function findApp(start = process.cwd()) {
  let d = resolve(start);
  for (;;) {
    if (existsSync(join(d, KIT_LOCKS.lock))) return { root: d, locks: KIT_LOCKS };
    if (existsSync(join(d, BARE_LOCKS.lock))) return { root: d, locks: BARE_LOCKS };
    const up = dirname(d);
    if (up === d) return null;
    d = up;
  }
}

/**
 * The app's last sync and what changed on disk since. Two locks: the committed one (what the build needs) and, for an app whose
 * instructions come from the hub, the hub-only one (not committed: CLAUDE.md, the kit's rules, the wk- skills). `lock` merges them. A
 * hub-only file that isn't there (a fresh clone) is `absent`, not missing: the next sync writes it.
 */
function localEdits(root, locks = findApp(root)?.locks ?? KIT_LOCKS) {
  const committed = readJson(join(root, locks.lock));
  if (!committed) return { lock: null, changed: [], missing: [], absent: [] };
  const hubFiles = readJson(join(root, locks.hub))?.files ?? {};
  const files = { ...committed.files, ...hubFiles };
  const changed = [], missing = [], absent = [];
  for (const [rel, h] of Object.entries(files)) {
    const f = join(root, rel);
    if (!existsSync(f)) (rel in hubFiles ? absent : missing).push(rel);
    else if (hashText(readFileSync(f, 'utf8')) !== h) changed.push(rel);
  }
  return { lock: { ...committed, files }, changed, missing, absent };
}

/** Keep the hub-only files out of git: a block in the app's .gitignore that this client owns. Returns whether it changed. */
function gitIgnore(root, paths) {
  const START = '# wormkit: written from the hub, not committed (wk.mjs keeps this block)', END = '# wormkit end';
  const file = join(root, '.gitignore');
  const cur = existsSync(file) ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : '';
  const i = cur.indexOf(START), j = cur.indexOf(END, i);
  const rest = (i >= 0 && j > i ? cur.slice(0, i) + cur.slice(j + END.length) : cur).replace(/\n{3,}/g, '\n\n').replace(/\n*$/, '');
  const block = paths.length ? `${START}\n${paths.map(p => `/${p}`).join('\n')}\n${END}` : '';
  const next = [rest, block].filter(Boolean).join('\n\n') + (rest || block ? '\n' : '');
  if (next === cur) return false;
  writeFileSync(file, next);
  return true;
}

/** Stop tracking files git still has (the switch to instructions from the hub); they stay on disk. Returns how many. */
function untrack(root, paths) {
  const git = a => spawnSync('git', a, { cwd: root, encoding: 'utf8' });
  const ls = git(['ls-files', '--', ...paths]);
  const tracked = ls.status === 0 ? ls.stdout.split('\n').map(s => s.trim()).filter(Boolean) : [];
  if (tracked.length) git(['rm', '-q', '--cached', '--', ...tracked]);
  return tracked.length;
}

/**
 * Write a bundle from the hub into an app folder. Returns { text: a one-line summary, commit: whether the app's repository changed }.
 * When only hub-only files (or just the kit's version number) changed, the committed lock is left as it is: nothing to commit.
 */
function applyBundle(root, bundle, oldLock) {
  const hubOnly = new Set(bundle.lock.hubOnly ?? []);
  const locks = locksFor(bundle.uses), other = locks === KIT_LOCKS ? BARE_LOCKS : KIT_LOCKS;
  let added = 0, updated = 0, same = 0, removed = 0, commit = false;
  // the app changed what it uses (its locks move): drop the old ones
  for (const p of [other.lock, other.hub]) if (existsSync(join(root, p))) { rmSync(join(root, p)); commit = true; }
  // it no longer takes its CLAUDE.md from wormkit (design only): the file stays and becomes the app's own, without the generated note
  const md = join(root, 'CLAUDE.md');
  if (oldLock?.files?.['CLAUDE.md'] && bundle.files['CLAUDE.md'] === undefined && existsSync(md)) {
    writeFileSync(md, readFileSync(md, 'utf8').replace(/^<!-- Generated by wormkit[\s\S]*?-->\s*/, ''));
  }
  for (const [rel, text] of Object.entries(bundle.files)) {
    const p = join(root, rel);
    const old = existsSync(p) ? readFileSync(p, 'utf8').replace(/\r\n/g, '\n') : null;
    if (old === text) same++;
    else { write(p, text); old === null ? added++ : updated++; if (!hubOnly.has(rel)) commit = true; }
  }
  for (const rel of Object.keys(oldLock?.files ?? {})) {
    if (bundle.files[rel] !== undefined || rel === 'CLAUDE.md') continue;
    if (existsSync(join(root, rel))) { rmSync(join(root, rel)); removed++; commit = true; }
  }
  const pick = hub => Object.fromEntries(Object.entries(bundle.lock.files).filter(([p]) => hubOnly.has(p) === hub));
  // `uses` is written only when it isn't the default, so existing apps' locks (and repositories) stay as they are
  const { hubOnly: _, uses, ...head } = bundle.lock;
  const committed = { ...head, ...(uses && uses !== 'all' ? { uses } : {}), files: pick(false) };
  const prev = readJson(join(root, locks.lock));
  const sameFiles = (a = {}, b = {}) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v);
  if (!(prev && prev.app === committed.app && prev.held === committed.held && prev.uses === committed.uses && sameFiles(prev.files, committed.files))) {
    write(join(root, locks.lock), JSON.stringify(committed, null, 2) + '\n');
    commit = true;
  }
  if (hubOnly.size) write(join(root, locks.hub), JSON.stringify({ app: bundle.app, version: bundle.version, files: pick(true) }, null, 2) + '\n');
  else if (existsSync(join(root, locks.hub))) rmSync(join(root, locks.hub));
  if (gitIgnore(root, hubOnly.size ? [...hubOnly, locks.hub] : [])) commit = true;
  if (hubOnly.size && untrack(root, [...hubOnly, locks.hub])) commit = true;
  return { text: `${added} added, ${updated} updated, ${removed} removed, ${same} unchanged`, commit };
}

function runCheck(root) {
  const check = join(root, 'frontend', 'src', 'wormkit', 'check.mjs');
  if (!existsSync(check)) return true; // an app that only takes its instructions has no kit to check
  const r = spawnSync(process.execPath, [check], { encoding: 'utf8' });
  (r.status === 0 ? say : m => console.error(m))((r.stdout + r.stderr).trim());
  return r.status === 0;
}

/* ---------- commands ---------- */

const commands = {
  async sync() {
    const root = findApp()?.root ?? appRoot();
    if (!root) die('Run this inside an app on wormkit (a project not on it yet: node ~/.wormkit/wk.mjs adopt).');
    const before = localEdits(root);
    const app = opt('--app') || before.lock?.app || basename(root);
    if (!flag('--force') && (before.changed.length || before.missing.length)) {
      die(`kit files were changed in the app since the last sync (they would be overwritten):\n` +
        [...before.changed.map(f => `  edited   ${f}${f === 'CLAUDE.md' ? '  (generated: use update_instructions)' : ''}`), ...before.missing.map(f => `  missing  ${f}`)].join('\n') +
        `\nMove those changes into the hub (wormkit), or pass --force to discard them.`);
    }
    const v = opt('--version');
    const bundle = await api('GET', `/api/v1/apps/${encodeURIComponent(app)}/bundle${v ? `?version=${encodeURIComponent(v)}` : ''}`);
    // a hold is remembered in the lock, so the automatic sync at the start of a session keeps it; a plain sync ends it
    if (v) bundle.lock.held = bundle.version;
    const from = before.lock?.version;
    const done = applyBundle(root, bundle, before.lock);
    say(`${app}: wormkit ${from && from !== bundle.version ? `${from} → ` : ''}${bundle.version}${v ? ' (held there until a plain sync)' : ''}  (${done.text})`);
    const design = bundle.uses !== 'instructions';
    if (bundle.lock.hubOnly?.length) say(`${app}: its Claude files (${design ? 'CLAUDE.md, the kit\'s rules, the wk- skills' : 'CLAUDE.md'}) come from the hub and aren't committed`);
    refreshClient(bundle);
    if (runCheck(root)) say(!done.commit
      ? `${app}: nothing to commit (only files that come from the hub changed).`
      : design ? `${app}: next: build, smoke test, look at it in dark and light, bump its version, commit.`
      : `${app}: next: commit (follow the app's own rules for commits).`);
  },

  async status() {
    const root = findApp()?.root ?? appRoot();
    if (!root) die('Run this inside an app on wormkit (a project not on it yet: node ~/.wormkit/wk.mjs adopt).');
    const { lock, changed, missing, absent } = localEdits(root);
    const app = opt('--app') || lock?.app || basename(root);
    // Compare with what a sync would write now, not just the version: an app's instructions, colours or variants can change in the
    // hub without a new kit version.
    // A held app is compared with its release (today's instructions and colours on that release's design).
    const held = lock?.held;
    const bundle = await api('GET', `/api/v1/apps/${encodeURIComponent(app)}/bundle${held ? `?version=${encodeURIComponent(held)}` : ''}`);
    const { newer, gone } = diffLock(lock, bundle, absent);
    const ours = lock?.files ?? {};
    const state = !lock ? 'not synced'
      : changed.length || missing.length ? 'kit files edited in the app'
      : newer.length || gone.length ? `behind${lock.version !== bundle.version ? ` (${lock.version} → ${bundle.version})` : ''}: run sync${held ? ` --version ${held}` : ''}`
      : 'up to date';
    say(`${app}: ${state} (${held ? `held at ${held}; a plain sync moves it to the latest` : `hub kit ${bundle.version}`})`);
    for (const f of changed) console.log(`  edited   ${f}`);
    for (const f of missing) console.log(`  missing  ${f}`);
    if (lock && !changed.length && !missing.length) {
      for (const f of newer) console.log(`  ${f in ours ? 'changed' : 'new'}  ${describe(f)}`);
      for (const f of gone) console.log(`  removed  ${f}`);
    }
  },

  async releases() {
    for (const r of await api('GET', '/api/v1/releases')) console.log(`${r.version.padEnd(10)} ${r.date.slice(0, 16).replace('T', ' ')}  ${r.subject}`);
  },

  async rollback() {
    const to = args.find(a => !a.startsWith('--'));
    if (!to) die('Usage: node wk.mjs rollback <version> ["why"]   (node wk.mjs releases lists them)');
    const r = await api('POST', '/api/v1/rollback', { to, note: args.filter(a => !a.startsWith('--'))[1] ?? '' });
    say(`${r.commit}${r.mirror ? ` (${r.mirror})` : ''}`);
    say('Now sync the apps: node frontend/src/wormkit/wk.mjs sync in each app.');
  },

  async whoami() {
    const cfg = config();
    const me = await api('GET', '/api/v1/me', null, cfg);
    say(`hub ${cfg.url} · key "${me.name}" (${me.scopes.join(', ')}) · kit ${me.version}`);
  },

  async new() {
    const name = args.find((a, i) => !a.startsWith('--') && !(args[i - 1]?.startsWith('--') && args[i - 1] !== '--no-install'));
    if (!name) die('Usage: node wk.mjs new <Name> --description "what it is for"');
    const here = appRoot();
    const dir = resolve(opt('--dir') || (here ? join(dirname(here), name) : join(process.cwd(), name)));
    if (existsSync(dir) && readdirSync(dir).length) die(`${dir} already exists and isn't empty.`);
    const uses = opt('--uses') || 'all';
    if (uses === 'instructions') die('The starter is a web app on the kit. For a project that only takes its instructions from wormkit, make it the usual way, then run in it: node ~/.wormkit/wk.mjs adopt --uses instructions --house-rules');
    if (!['all', 'design'].includes(uses)) die('--uses: all (the default) or design');
    const body = { name, uses, description: opt('--description'), title: opt('--title'), port: opt('--port') && Number(opt('--port')), prefix: opt('--prefix'), accent: opt('--accent'), accent2: opt('--accent2') };
    const res = await api('POST', '/api/v1/apps', body);
    for (const [rel, text] of Object.entries(res.starter)) write(join(dir, rel), text);
    applyBundle(dir, res.bundle, null);
    say(`${res.meta.title}: created ${dir} (prefix ${res.meta.prefix}-, port ${res.meta.port}, accent ${res.meta.accent}); registered in the hub`);

    let built = false, smoked = false;
    if (!flag('--no-install')) {
      const node = findNode();
      if (!node) say('No Node >= 22.22 found (Angular 22 needs it): skipping install and build. Install Node 24 and run npm start.');
      else {
        const npmCli = join(dirname(node), process.platform === 'win32' ? '' : '..', process.platform === 'win32' ? 'node_modules/npm/bin/npm-cli.js' : 'lib/node_modules/npm/bin/npm-cli.js');
        const env = { ...process.env, PATH: `${dirname(node)}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH}` };
        const run = (cmd, cwd, label) => { say(label); return spawnSync(node, cmd, { cwd, stdio: 'inherit', env }).status === 0; };
        built = run([npmCli, 'install', '--no-audit', '--no-fund'], join(dir, 'backend'), 'installing backend packages…')
          && run([npmCli, 'install', '--no-audit', '--no-fund'], join(dir, 'frontend'), 'installing frontend packages…')
          && run([join(dir, 'backend', 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.json'], join(dir, 'backend'), 'building the backend…')
          && run([join(dir, 'frontend', 'node_modules', '@angular', 'cli', 'bin', 'ng.js'), 'build'], join(dir, 'frontend'), 'building the frontend…');
        if (built) smoked = run([join(dir, 'tools', 'smoke.mjs')], dir, 'running the smoke test…');
      }
    }
    const git = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
    if (git('init', '-q', '-b', 'main').status === 0) { git('add', '-A'); git('commit', '-q', '-m', `Start ${res.meta.title} from the wormkit starter (wormkit ${res.bundle.version})`); say('git: first commit made (no remote yet)'); }
    say(`done. ${built ? (smoked ? 'Built and the smoke test passed.' : 'Built, but the smoke test failed (see above).') : 'Not built yet.'}`);
    say(`run it:  cd ${dir} && npm start   →  http://localhost:${res.meta.port}`);
    if (built && !smoked) process.exitCode = 1;
  },

  /**
   * Bring an existing project onto wormkit, in its folder. What it takes is the user's choice (--uses), so Claude asks first:
   *   all           the design and its instructions: its current CLAUDE.md becomes its instructions in the hub (so the first sync,
   *                 which writes the generated CLAUDE.md, loses nothing); prefix, port and description are read from the app
   *   instructions  only its CLAUDE.md (any kind of project, no frontend needed; its locks go in .wormkit/)
   *   design        only the design; it keeps its own CLAUDE.md, which gets a line importing the kit's rules
   * For all and instructions, --house-rules adds the template's house rules to its instructions (--no-house-rules doesn't).
   */
  async adopt() {
    const uses = opt('--uses');
    const houseRules = flag('--house-rules') ? true : flag('--no-house-rules') ? false : undefined;
    if (!['all', 'instructions', 'design'].includes(uses) || (uses !== 'design' && houseRules === undefined)) {
      die(`Ask the user what wormkit should manage for this project, then run this again with the answer:
  --uses all            the shared design and its instructions (CLAUDE.md) from wormkit (an Angular app on the kit's stack)
  --uses instructions   only its CLAUDE.md from wormkit (any kind of project; no design)
  --uses design         only the shared design; it keeps its own CLAUDE.md
and for all or instructions: --house-rules (add the house rules template to its instructions) or --no-house-rules.`);
    }
    const root = uses === 'instructions' ? resolve(process.cwd()) : appRoot();
    if (!root) die('Run this in the app\'s folder (the design needs frontend/src: the kit is for Angular frontends). For any other project use --uses instructions.');
    if ([KIT_LOCKS.lock, BARE_LOCKS.lock].some(p => existsSync(join(root, p)))) die('This project is already on wormkit. Use: node ~/.wormkit/wk.mjs sync');
    const valued = new Set(['--description', '--title', '--port', '--prefix', '--accent', '--accent2', '--uses']);
    const name = args.find((a, i) => !a.startsWith('--') && !valued.has(args[i - 1])) || basename(root);
    const readJson = p => { try { return JSON.parse(readFileSync(join(root, p), 'utf8')); } catch { return null; } };
    const readText = p => { try { return readFileSync(join(root, p), 'utf8'); } catch { return ''; } };
    // what the app already says about itself
    const ng = readJson('frontend/angular.json');
    const prefix = opt('--prefix') || Object.values(ng?.projects ?? {}).map(p => p?.prefix).find(Boolean);
    const portFrom = ['backend/src/main.ts', 'backend/src/main.js', 'backend/src/server.ts', 'backend/server.js', 'server.js', 'Dockerfile', 'docker-compose.yml']
      .map(readText).map(t => /PORT\D{0,40}?(\d{4,5})/.exec(t)?.[1]).find(Boolean);
    const port = Number(opt('--port') || portFrom || 0) || undefined;
    const description = opt('--description') || readJson('package.json')?.description || readJson('backend/package.json')?.description;
    const notes = readText('CLAUDE.md');
    // an older hub doesn't know these choices, and its first sync could replace CLAUDE.md: stop before registering
    const hub = await api('GET', '/api/auth/status');
    const [ma, mi] = String(hub.version ?? '0.0').split('.').map(Number);
    if (ma === 0 && mi < 7) die(`The hub runs ${hub.version}; adopt needs 0.7.0 or newer. Redeploy the hub, then run this again.`);
    const body = uses === 'instructions' ? { name, adopt: true, uses, notes, houseRules, description }
      : { name, adopt: true, uses, notes: uses === 'all' ? notes : undefined, houseRules, description, prefix, port, title: opt('--title'), accent: opt('--accent'), accent2: opt('--accent2') };
    const res = await api('POST', '/api/v1/apps', body);
    const m = res.meta;
    say(`${m.name}: registered in the hub${uses === 'instructions' ? ' (instructions only)' : ` (prefix ${m.prefix}-, port ${m.port}, accent ${m.accent}${opt('--accent') ? '' : ', picked by the hub'}${uses === 'design' ? '; design only' : ''})`}`);
    if (uses !== 'design') {
      say(notes.trim() ? `its CLAUDE.md is now its instructions in the hub (apps/${m.name}.md)` : 'it had no CLAUDE.md: its instructions in the hub are a stub; add to them with update_instructions');
      if (houseRules) say('the house rules template was added to them (rules it already had word for word were skipped)');
    }
    const done = applyBundle(root, res.bundle, null);
    say(`${m.name}: wormkit ${res.bundle.version}  (${done.text})`);
    if (uses === 'design') {
      // its CLAUDE.md stays its own; it imports the kit's rules so Claude knows how the design is used
      const md = join(root, 'CLAUDE.md');
      if (!readText('CLAUDE.md').includes('@frontend/src/wormkit/CONVENTIONS.md')) {
        writeFileSync(md, `${notes.trim() ? notes.replace(/\s*$/, '\n\n') : `# ${m.title}\n\n`}${KIT_SECTION}`);
        say('its CLAUDE.md stays its own; a section importing the kit\'s rules was added to it');
      }
    }
    if (res.bundle.lock.hubOnly?.length) say(`${m.name}: its Claude files from the hub are in .gitignore and out of git (commit that)`);
    runCheck(root);
    if (uses === 'instructions') say('next: commit (.wormkit/lock.json, .gitignore and CLAUDE.md leaving git), following the project\'s rules.');
    else say(`next: migrate the code until the check passes: styles.scss starts with @use 'wormkit/wormkit'; the app's own modals, icons,
  toasts, dialogs and theme switch become the kit's (wk-modal, wk-icon, Toasts, Dialogs, Theme from 'wormkit/angular'); <wk-host />
  in the root component; the kit's tokens and classes instead of raw colours; nothing loaded from other sites. Run
  node frontend/src/wormkit/check.mjs in the smoke test, build, look at it in dark and light, bump the version, commit.
  Colours: set_app_options (or the hub's Apps page) if the app should keep its own accent.`);
  },

  async setup() {
    const url = (opt('--url') || '').replace(/\/+$/, ''), key = opt('--key') || '';
    if (!/^https?:\/\//.test(url) || !key.startsWith('wk_')) die('Usage: node wk.mjs setup --url https://<hub> --key wk_…');
    const cfg = { url, key };
    const s = await api('GET', '/api/v1/setup', null, cfg);
    mkdirSync(HOME, { recursive: true });
    writeFileSync(CONFIG, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
    // this client, at a fixed place (the hook and Claude use it)
    const self = fileURLToPath(import.meta.url), installed = join(HOME, 'wk.mjs');
    if (resolve(self) !== resolve(installed)) copyFileSync(self, installed);
    if (s.client) writeFileSync(installed, s.client);
    const notes = [`hub ${url} with key "${s.keyName}" saved in ${CONFIG}`];

    // Claude's user skills
    const claude = join(homedir(), '.claude'), skills = join(claude, 'skills'), manifest = join(skills, '.wormkit.json');
    mkdirSync(skills, { recursive: true });
    const names = [...new Set(Object.keys(s.skills).map(p => p.split('/')[0]))];
    for (const [rel, text] of Object.entries(s.skills)) write(join(skills, rel), text);
    const before = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')).skills ?? [] : [];
    for (const old of before) if (!names.includes(old) && existsSync(join(skills, old))) rmSync(join(skills, old), { recursive: true });
    writeFileSync(manifest, JSON.stringify({ hub: url, version: s.version, skills: names }, null, 2) + '\n');
    notes.push(`skills: ${names.join(', ')}`);

    // the note in ~/.claude/CLAUDE.md (only between its markers)
    const md = join(claude, 'CLAUDE.md'), START = s.blockStart, END = s.blockEnd;
    const cur = existsSync(md) ? readFileSync(md, 'utf8').replace(/\r\n/g, '\n') : '';
    // START is a prefix ("<!-- wormkit:start"), so an older block written by a local install is replaced too
    const i = cur.indexOf(START), j = cur.indexOf(END, i);
    writeFileSync(md, i >= 0 && j > i ? cur.slice(0, i) + s.block + cur.slice(j + END.length) : (cur.trim() ? cur.replace(/\n*$/, '\n\n') : '') + s.block + '\n');
    notes.push('~/.claude/CLAUDE.md note');

    // the hooks (each replaces its older versions): one guards generated CLAUDE.md files, one syncs an app when a session starts in it
    const settingsFile = join(claude, 'settings.json');
    let settings = {};
    try { settings = existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, 'utf8')) : {}; } catch { die('~/.claude/settings.json is not valid JSON; fix it and run setup again.'); }
    const run = sub => `node "${installed.split('\\').join('/')}" ${sub}`;
    const hook = (event, old, entry) => {
      settings.hooks ??= {};
      settings.hooks[event] = (settings.hooks[event] ?? []).filter(e => !(e.hooks ?? []).some(h => old.test(h.command || '')));
      settings.hooks[event].push(entry);
    };
    hook('PreToolUse', /hook-claude-md\.mjs|wk\.mjs" hook/, { matcher: 'Edit|Write|MultiEdit', hooks: [{ type: 'command', command: run('hook'), timeout: 10 }] });
    if (flag('--no-session-sync')) settings.hooks.SessionStart = (settings.hooks.SessionStart ?? []).filter(e => !(e.hooks ?? []).some(h => /wk\.mjs" session/.test(h.command || '')));
    else hook('SessionStart', /wk\.mjs" session/, { matcher: 'startup|resume|clear', hooks: [{ type: 'command', command: run('session'), timeout: 30 }] });
    if (settings.hooks.SessionStart && !settings.hooks.SessionStart.length) delete settings.hooks.SessionStart;
    writeFileSync(settingsFile, JSON.stringify(settings, null, 2) + '\n');
    notes.push('hook guarding generated CLAUDE.md files');
    notes.push(flag('--no-session-sync') ? 'no sync when a session starts (--no-session-sync)' : 'hook syncing an app when a Claude session starts in it');

    // the MCP server (remote, on the hub)
    // On Windows `claude` is a .cmd, which needs the shell; the shell splits unquoted arguments at spaces
    // ("Authorization: Bearer wk_…"), so quote each one there.
    const win = process.platform === 'win32';
    const quote = a => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);
    const cli = (...a) => spawnSync('claude', win ? a.map(quote) : a, { encoding: 'utf8', shell: win });
    if (flag('--no-mcp')) notes.push('MCP server not registered (--no-mcp)');
    else if (cli('--version').status !== 0) notes.push(`claude CLI not found: run  claude mcp add --transport http -s user wormkit ${url}/api/mcp --header "Authorization: Bearer ${key}"`);
    else {
      cli('mcp', 'remove', 'wormkit', '-s', 'user');
      const add = cli('mcp', 'add', '--transport', 'http', '-s', 'user', 'wormkit', `${url}/api/mcp`, '--header', `Authorization: Bearer ${key}`);
      notes.push(add.status === 0 ? 'MCP server "wormkit" → the hub' : `couldn't register the MCP server: ${String(add.stderr || add.stdout).trim().split('\n')[0]}`);
    }
    say(`set up:\n  ${notes.join('\n  ')}\nStart a new Claude session to use it.`);
  },

  async hook() {
    let input = '';
    for await (const d of process.stdin) input += d;
    try {
      const { tool_input: t = {} } = JSON.parse(input || '{}');
      const file = t.file_path || t.path || '';
      if (!file || basename(file).toLowerCase() !== 'claude.md') return;
      const locks = [KIT_LOCKS, BARE_LOCKS].find(l => existsSync(join(dirname(file), l.lock)));
      if (!locks) return;
      const lock = readJson(join(dirname(file), locks.lock)) ?? {};
      const app = lock.app;
      // generated whether it is committed (in the lock) or comes from the hub (in the hub-only lock); a design-only app's is its own
      const hub = readJson(join(dirname(file), locks.hub));
      if (!lock.files?.['CLAUDE.md'] && !hub?.files?.['CLAUDE.md']) return;
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
        permissionDecisionReason: `This CLAUDE.md is generated by wormkit from apps/${app || '<App>'}.md and would be overwritten. Call the wormkit MCP tool update_instructions instead (scope "app" for this app, "all" for every app).` } }));
    } catch { /* never block on a hook error */ }
  },

  /**
   * Claude Code SessionStart hook. In an app, sync it with the hub before the session starts work, and tell Claude what changed
   * (with the new instructions, since it may already have read the old CLAUDE.md). Outside an app, or offline, it does nothing
   * harmful: it never fails and never blocks the session.
   */
  async session() {
    let input = '';
    for await (const d of process.stdin) input += d;
    const tell = (user, claude) => process.stdout.write(JSON.stringify({
      ...(user ? { systemMessage: `[wormkit] ${user}` } : {}),
      ...(claude ? { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: claude } } : {}),
    }));
    try {
      let cwd = process.cwd();
      try { cwd = JSON.parse(input || '{}').cwd || cwd; } catch { /* no input: use the current folder */ }
      const found = findApp(cwd);
      if (!found) return; // not a wormkit app
      const { root } = found;
      const { lock, changed, missing, absent } = localEdits(root, found.locks);
      const app = lock.app || basename(root);
      if (changed.length || missing.length) {
        const files = [...changed, ...missing].join(', ');
        return tell(`${app}: not synced, kit files were changed in the app (${files}).`,
          `wormkit: "${app}" was not synced with the hub at the start of this session because kit files were changed in the app since the last sync (${files}). Tell the user: the next sync overwrites them, so the change belongs in the hub (wk-kit-change, or update_instructions for CLAUDE.md).`);
      }
      const cfg = config(true);
      if (!cfg) return;
      let bundle;
      try {
        const r = await fetch(`${cfg.url}/api/v1/apps/${encodeURIComponent(app)}/bundle${lock.held ? `?version=${encodeURIComponent(lock.held)}` : ''}`,
          { headers: { authorization: `Bearer ${cfg.key}` }, signal: AbortSignal.timeout(20000) });
        if (!r.ok) throw new Error(`the hub answered ${r.status}`);
        bundle = await r.json();
      } catch (e) {
        return tell(`${app}: couldn't check the hub (${e.cause?.code || e.message}); working with the app's current kit copy.`);
      }
      refreshClient(bundle);
      const { newer, gone } = diffLock(lock, bundle, absent);
      if (!newer.length && !gone.length) return;
      if (lock.held) bundle.lock.held = lock.held;
      const { text: summary, commit } = applyBundle(root, bundle, lock);
      const kit = lock.version !== bundle.version ? `wormkit ${lock.version} → ${bundle.version}` : `wormkit ${bundle.version}`;
      const list = [...newer.map(describe), ...gone.map(f => `${f} (removed)`)];
      let ctx = `wormkit: at the start of this session the app "${app}" was synced with the wormkit hub (${kit}${lock.held ? `, held at ${lock.held}` : ''}; ${summary}).\nChanged: ${list.join(', ')}.`;
      // the instructions, in full, because the copy loaded when the session started may be the old one
      const instr = ['CLAUDE.md', 'frontend/src/wormkit/CONVENTIONS.md'].filter(f => newer.includes(f));
      if (instr.length) {
        // inline what fits (CLAUDE.md first), point at the rest: hook output has a size limit
        let inline = '';
        const toRead = [];
        for (const f of instr) {
          const part = `\n\n----- ${f} (new) -----\n${bundle.files[f]}`;
          if (inline.length + part.length < 9000) inline += part; else toRead.push(f);
        }
        ctx += `\nThe instructions changed and replace any earlier copy of them in this session.`;
        if (toRead.length) ctx += ` Read ${toRead.join(' and ')} again now (with the Read tool) and follow the new version.`;
        if (inline) ctx += ` Follow these:${inline}`;
      }
      const code = newer.some(f => f.startsWith('frontend/src/wormkit/') && !/\.(md|json)$/.test(f) && !f.endsWith('wk.mjs'));
      ctx += commit
        ? `\n\nMention the sync to the user in a line. Commit it as its own commit before committing other work, following this app's rules for every change and commit${code ? ' (kit styles or components changed: build and run the smoke test first)' : ''}.`
        : `\n\nMention the sync to the user in a line. Nothing to commit: these files come from the hub and aren't in the app's repository.`;
      tell(`${app}: synced with the hub (${kit}): ${list.join(', ')}.`, ctx);
    } catch (e) {
      tell(`sync at session start failed (${e?.message ?? e}); run node frontend/src/wormkit/wk.mjs sync.`);
    }
  },
};

function findNode() {
  const ok = v => { const [a, b] = String(v).replace(/^v/, '').split('.').map(Number); return a > 22 || (a === 22 && b >= 22); };
  if (ok(process.version)) return process.execPath;
  const exe = process.platform === 'win32' ? 'node.exe' : join('bin', 'node');
  const dirs = [process.env.NVM_HOME, process.env.APPDATA && join(process.env.APPDATA, 'nvm'), process.env.NVM_DIR && join(process.env.NVM_DIR, 'versions', 'node'), join(homedir(), '.nvm', 'versions', 'node')].filter(Boolean);
  const found = dirs.filter(existsSync).flatMap(d => readdirSync(d).filter(v => /^v\d+\.\d+\.\d+$/.test(v) && ok(v) && existsSync(join(d, v, exe))).map(v => join(d, v, exe)));
  return found.sort().reverse()[0] ?? null;
}

const cmd = process.argv[2];
if (!commands[cmd]) {
  const lines = readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1);
  console.log(lines.slice(0, lines.findIndex(l => !l.startsWith('//'))).map(l => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(cmd ? 1 : 0);
}
await commands[cmd]();
