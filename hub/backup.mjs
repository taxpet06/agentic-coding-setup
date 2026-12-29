// A small daily copy of the hub's own data (`hub backup`, `hub restore`), kept on the Windows side of a WSL machine, so a broken
// or deleted WSL disk doesn't take it along, with a git bundle of each project that has no remote. Attachments (uploads/), keys, accounts, logs and night folders stay out. See HUB.md → Backup.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { HOME, alive, isWsl, winFolder, writeJSON } from './platform.mjs';

const ITEMS = ['threads', 'memory/notes.md', 'night.json', 'upcoming.json', 'loose.json', 'shortcuts.json', 'projects.tsv'];
const KEEP = 7;
const BUNDLE_MAX = 50e6, PROJECTS_MS = 8 * 60_000; // the time is for all projects together, committing (cli.mjs saveProjects) and packing: the hub stops a daily backup after 15 minutes
const LIST = 'projects/list.json', BUNDLE = /^projects\/\d+-[\w.-]*\.bundle$/, STAGE = /^backup\.(\d+)\.tmp$/;
export const shQuote = s => `'${s.replace(/'/g, `'\\''`)}'`;
const DAY = /^\d{4}-\d\d-\d\d$/, NAME = /^hub-(\d{4}-\d\d-\d\d)\.tar\.gz$/, TEMP = /^hub-\d{4}-\d\d-\d\d\.tar\.gz\.(\d+)\.tmp$/;
const nameOf = day => `hub-${day}.tar.gz`;
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const sizeText = b => (b < 1e6 ? 'under 1 MB' : `${Math.round(b / 1e6)} MB`);

// The backup folder, or null where there is none (not WSL). HUB_BACKUP_DIR: for tests. A process with a made-up HOME (a test, a
// night copy) gets none, or its throwaway data would replace the owner's real backups. Windows is asked once; save keeps its answer.
export async function backupDir(state, { save = false } = {}) {
  if (process.env.HUB_BACKUP_DIR) return process.env.HUB_BACKUP_DIR;
  if (!isWsl() || path.resolve(HOME) !== path.resolve(os.userInfo().homedir)) return null;
  const f = path.join(state, 'backup.json');
  let kept = {}; try { kept = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
  if (kept.dir && fs.existsSync(path.dirname(kept.dir))) return kept.dir;
  const dir = path.join(await winFolder('LOCALAPPDATA', undefined, 30_000), 'HubBackup');
  if (save) writeJSON(f, { ...kept, dir });
  return dir;
}

// [{ day, size }], newest first; [] when the folder isn't there yet
export function listBackups(dir) {
  let names; try { names = fs.readdirSync(dir); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return names.filter(n => NAME.test(n)).sort().reverse().map(n => ({ day: n.match(NAME)[1], size: fs.statSync(path.join(dir, n)).size }));
}

function tar(args, okCodes = [0]) {
  const r = spawnSync('tar', args, { encoding: 'utf8', timeout: 5 * 60_000, maxBuffer: 64e6 });
  if (r.error || !okCodes.includes(r.status)) throw new Error(`tar: ${(r.error?.message || r.stderr.trim().split('\n')[0] || `stopped (${r.signal ?? r.status})`)}`);
  return r;
}

export const hasThreads = state => { try { return fs.readdirSync(path.join(state, 'threads')).some(f => f.endsWith('.json')); } catch { return false; } };

// One git bundle per project, every branch in it, plus the list of what is what, all in <stage>/projects. A project that can't be
// packed is skipped with its reason and the rest go on. → { packed: [{ file, name, path }], skipped: [{ name, why, fix }] }
function bundleProjects(projects, stage, end) {
  const packed = [], skipped = [];
  fs.mkdirSync(path.join(stage, 'projects'), { recursive: true, mode: 0o700 });
  for (const { name, path: p, why, fix } of projects) {
    const skip = (w, f) => skipped.push({ name, why: w, fix: f });
    if (why) { skip(why, fix); continue; }
    try {
      const git = (...a) => spawnSync('git', ['-C', p, '--git-dir=.git', ...a], { windowsHide: true, maxBuffer: BUNDLE_MAX, timeout: Math.max(1, Math.min(120_000, end - Date.now())) });
      const refs = git('for-each-ref', '--count=1');
      if (refs.status === 0 && !refs.stdout.length) { skip('nothing in it was committed yet', `hub push ${shQuote(p)}`); continue; }
      const r = git('bundle', 'create', '-', '--all'); // into memory: a huge project stops at the limit instead of filling the disk
      const big = { ENOBUFS: 'it is over 50 MB', ETIMEDOUT: 'packing it took too long' }[r.error?.code];
      if (big) { skip(big, `put it on a private GitHub repo: hub project ${shQuote(p)}`); continue; }
      if (r.error || r.status !== 0) throw new Error(r.error?.message ?? String(r.stderr).split('\n').find(l => /^(fatal|error):/.test(l)) ?? `it stopped (${r.signal ?? r.status})`);
      const file = `${packed.length + 1}-${path.basename(p).replace(/[^\w.-]+/g, '_').slice(0, 60)}.bundle`;
      fs.writeFileSync(path.join(stage, 'projects', file), r.stdout);
      packed.push({ file, name, path: p });
    } catch (e) { skip(`git couldn’t pack it (${e.message})`, `git -C ${shQuote(p)} fsck shows what is damaged`); }
  }
  writeJSON(path.join(stage, LIST), packed);
  return { packed, skipped };
}

// Makes today's backup and returns { day, size, kept, packed, skipped }. projects(): the ones with no remote (cli.mjs localProjects), committed first; it may take a while. null: no conversations, so an emptied hub never pushes out good backups.
export async function makeBackup(state, dir, projects = () => []) {
  if (!hasThreads(state)) return null;
  // not recursive: when the Windows drive isn't mounted this fails, instead of making a look-alike folder on the Linux disk
  try { fs.mkdirSync(dir); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  // a run that was killed leaves its temporary file and folder behind
  for (const n of fs.readdirSync(state)) if (STAGE.test(n) && !alive(Number(n.match(STAGE)[1]))) fs.rmSync(path.join(state, n), { recursive: true, force: true });
  for (const n of fs.readdirSync(dir)) if (TEMP.test(n) && !alive(Number(n.match(TEMP)[1]))) fs.rmSync(path.join(dir, n), { force: true });
  const day = today(), file = path.join(dir, nameOf(day)), tmp = `${file}.${process.pid}.tmp`;
  const items = ITEMS.filter(i => fs.existsSync(path.join(state, i)));
  const stage = path.join(state, `backup.${process.pid}.tmp`);
  let done;
  try {
    const end = Date.now() + PROJECTS_MS;
    done = bundleProjects(await projects(), stage, end);
    if (done.packed.length) items.push('-C', stage, 'projects');
    // Exit 1: a file changed or went away while tar read it. The hub swaps in whole files (writeJSON), so tar still has a complete
    // one; the retries are for what other programs write in place (notes.md, projects.tsv).
    for (let i = 0; i < 3; i++) if (tar(['-czf', tmp, '--exclude=*.tmp', '-C', state, ...items], [0, 1]).status === 0) break;
    tar(['-tzf', tmp]);
    fs.renameSync(tmp, file);
  } finally { for (const x of [tmp, stage]) fs.rmSync(x, { recursive: true, force: true }); }
  for (const { day: old } of listBackups(dir).slice(KEEP)) try { fs.rmSync(path.join(dir, nameOf(old))); } catch {} // tomorrow's run tries again
  return { day, size: fs.statSync(file).size, kept: listBackups(dir).length, ...done };
}

// Unpacks one day into a new folder `out`. Returns { threads, archived, damaged: [names], items, projects: [{ name, path, bundle }] }.
export function restoreBackup(dir, day, out) {
  if (!DAY.test(day ?? '')) throw new Error('usage: hub restore <date>, like 2026-01-31 (hub backup list shows the dates)');
  const file = path.join(dir, nameOf(day));
  if (!fs.existsSync(file)) throw new Error(`no backup for ${day} (hub backup list shows the dates)`);
  const names = tar(['-tzf', file]).stdout.split('\n').filter(Boolean), kinds = tar(['-tvzf', file]).stdout.split('\n').filter(Boolean);
  // only our own names, and only plain files and folders: no absolute or '..' paths, no links that lead elsewhere
  const bad = names.find(n => n.split('/').includes('..') || !(n === 'projects/' || n === LIST || BUNDLE.test(n) || ITEMS.some(i => n === i || n.startsWith(`${i}/`)))) ?? kinds.find(k => !/^[-d]/.test(k));
  if (bad) throw new Error(`${file} holds something a hub backup never does, so nothing was unpacked: ${bad}`);
  if (fs.existsSync(out)) throw new Error(`${out} already exists; move it away first, nothing was changed`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.mkdirSync(out, { mode: 0o700 });
  try { tar(['-xzf', file, '-C', out]); } catch (e) { fs.rmSync(out, { recursive: true, force: true }); throw e; }
  const r = { threads: 0, archived: 0, damaged: [], items: ITEMS.filter(i => fs.existsSync(path.join(out, i))) };
  for (const n of names.filter(x => x.endsWith('.json'))) {
    if (n.startsWith('threads/archive/')) r.archived++; else if (n.startsWith('threads/')) r.threads++;
    try { JSON.parse(fs.readFileSync(path.join(out, n), 'utf8')); } catch { r.damaged.push(n); }
  }
  let list; try { list = JSON.parse(fs.readFileSync(path.join(out, LIST), 'utf8')); } catch {} // no projects, or damaged: the bundles still get their commands
  r.projects = names.filter(n => BUNDLE.test(n)).map(n => {
    const bundle = path.join(out, n), p = Array.isArray(list) ? list.find(x => x?.file === path.basename(n)) : null;
    return { name: String(p?.name ?? path.basename(n)), path: String(p?.path ?? bundle.slice(0, -'.bundle'.length)), bundle };
  });
  return r;
}
