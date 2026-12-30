#!/usr/bin/env node
// Project hub CLI (Linux, macOS, Windows). Index every git repo on this machine, keep them synced with their
// remotes, run the Hub app agent, and serve this repo to the Claude iOS app over Remote Control. See HUB.md.
//   hub scan [--graph]   index repos -> ~/.claude/hub/projects.tsv (--graph: build/refresh graphify graphs too)
//   hub find <word>      look a project up by any part of its path
//   hub project <folder> [--local] [--json]   make a folder a project: git, private GitHub repo, index, graph
//   hub graph <folder>   build or refresh one project's graphify graph
//   hub pull             fast-forward every repo that has an upstream
//   hub push <repo>...   commit (auto-sync msg) + bring in GitHub's new commits + push those repos (a side branch too); no remote at all: only commit
//   hub serve            start `claude remote-control` for the hub in the background
//   hub app [stop|logs]  run the Hub app agent as a service and publish it at https://<host>.<tailnet>.ts.net
//   hub backup [list]    copy the hub's conversations, notes, lists and local-only projects (committed first) to the Windows side (WSL only); list: what is there
//   hub restore <date>   unpack one day's backup into a new folder and say how to swap it in
//   hub doctor           check this machine's setup (read-only): one line per check, with its fix
//   hub leetcode-history NeetCode 150 problems in this machine's threads: problem, date last worked on, thread ids (read-only)
//   hub selftest         sanity-check push/secret guard against a throwaway repo, then the app's logic tests
//   hub hook-start|hook-touch|hook-stop   Claude Code hooks (claude/settings.json)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync, spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { WIN, HOME, isRepo, which, command, widenPath, killPid, alive, locked, neverPushed, background, writeJSON } from './platform.mjs';
import { repoCheck, doctorReport, windowsCheckout, skillSigns, moduleSign, skillsCheck, strayInPublicRepo, pushOnly, toolsCheck, browserCheck, whisperCommand, whisperInstall, popplerInstall, authStatus, codexConfigError, signInEnds, signInCommand, sameDir, leftoverGraphs, removeCommand, leetcodeHistory, problemNames } from './lib.mjs';
import { backupDir, listBackups, makeBackup, restoreBackup, hasThreads, sizeText, today, shQuote } from './backup.mjs';

const PATH0 = process.env.PATH; // what a terminal sees, for `hub doctor`
widenPath();
const H = path.join(HOME, '.claude', 'hub');
if (process.argv[2] !== 'doctor') for (const d of ['graphs', 'touched']) fs.mkdirSync(path.join(H, d), { recursive: true });
const INDEX = path.join(H, 'projects.tsv');
const HUB_DIR = process.env.HUB_DIR || path.resolve(import.meta.dirname, '..');
const SELF = path.join(import.meta.dirname, 'cli.mjs');
const PORT = Number(process.env.HUB_PORT || 7787);
process.env.GIT_TERMINAL_PROMPT = '0'; // a missing credential fails fast instead of hanging a background job
// never auto-commit these; the repo is skipped and reported instead
// matched against names from git with -z: without it git writes a Greek name as "\316\234…", quotes included, and a secret in there gets past
const SECRETS = /(^|\/)(\.env(\..*)?|.*\.pem|.*\.key|id_(rsa|ed25519).*|credentials\.json|\.credentials\.json|auth\.json|.*\.sqlite)$/;
// new files allowed in the public hub repo itself: lib.mjs PUBLIC_OK and MEDIA_OK (strayInPublicRepo), tested in test.mjs

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 60_000, maxBuffer: 64e6, ...opts });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
};
let until = Infinity; // while a backup commits a project (saveProjects): when git and the wait for the sync lock must end
// a reset always gets its time: it takes back what a stopped commit had staged
const git = (cwd, args, timeout = 60_000) => run('git', ['-C', cwd, ...args], { timeout: args[0] === 'reset' ? timeout : Math.max(1, Math.min(timeout, until - Date.now())) });

async function fail(msg) {
  const line = `${new Date().toISOString().slice(0, 16).replace('T', ' ')} ${msg}`;
  fs.appendFileSync(path.join(H, 'failed'), line + '\n');
  console.error(line);
  // optional phone push for sync problems: ntfy app, a hard-to-guess topic, HUB_NTFY_TOPIC in the environment
  if (process.env.HUB_NTFY_TOPIC) await fetch(`https://ntfy.sh/${process.env.HUB_NTFY_TOPIC}`, { method: 'POST', body: `hub: ${msg}`, signal: AbortSignal.timeout(10_000) }).catch(() => {});
}

// ---------- index ----------
const SKIP = new Set(['node_modules', 'snap', 'AppData', 'Library']);
const real = p => { try { return fs.realpathSync.native(p); } catch { return p; } };
const isHome = p => sameDir(real(p), real(HOME));
// the home folder itself is never a project (its graph would map everything in it), unless roots.txt names it: homeToo
function* repos(dir = HOME, depth = 0, homeToo = false) {
  // ponytail: skips dot-dirs, node_modules, snap, AppData/Library; depth 5 covers ~/Github/org/repo/sub; raise if repos live deeper
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  if (ents.some(e => e.name === '.git') && isRepo(dir) && (homeToo || !isHome(dir))) yield dir; // nested repos still count
  if (depth >= 5) return;
  for (const e of ents.sort((a, b) => (a.name < b.name ? -1 : 1)))
    if (e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$') && !SKIP.has(e.name)) yield* repos(path.join(dir, e.name), depth + 1);
}
// projects outside ~ (made with `hub project`, the app's folder browser) are remembered here and indexed too
const ROOTS = path.join(H, 'roots.txt');
const roots = () => { try { return fs.readFileSync(ROOTS, 'utf8').split('\n').map(r => r.trim()).filter(Boolean).map(r => (isHome(r) ? HOME : path.resolve(r))); } catch { return []; } };
const inHome = p => { const r = path.relative(HOME, p); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
const nameOf = p => (inHome(p) ? path.relative(HOME, p) : p.replace(/^[\\/]+/, '')).split(path.sep).join('/');
const slugOf = p => nameOf(p).replace(/[\/:]/g, '_');
function graphOne(p, gf = command('graphify')) {
  if (!gf) return false;
  const own = fs.existsSync(path.join(p, 'graphify-out', 'graph.json'));
  // outside the repo when it has no graph yet: nothing new to commit
  const from = Date.now();
  const { ok } = run(gf.cmd, [...gf.pre, ...(own ? ['update', p] : ['extract', p, '--code-only', '--out', path.join(H, 'graphs', slugOf(p))])], { timeout: 600_000, shell: gf.shell });
  fs.appendFileSync(path.join(H, 'bg.log'), `${new Date().toISOString()} graph ${p}: ${ok ? '' : 'failed after '}${((Date.now() - from) / 1000).toFixed(1)} s\n`);
  return ok;
}
function scan(graph) {
  const gf = graph === '--graph' ? command('graphify') : null;
  const rows = [], seen = new Set();
  for (const p of [...repos(), ...roots().filter(r => fs.existsSync(r)).flatMap(r => [...repos(r, 3, isHome(r))])]) {
    if (seen.has(p)) continue; seen.add(p);
    const slug = slugOf(p);
    if (gf) graphOne(p, gf);
    const g = [path.join(p, 'graphify-out', 'graph.json'), path.join(H, 'graphs', slug, 'graphify-out', 'graph.json')].find(f => fs.existsSync(f)) ?? '-';
    const origin = git(p, ['remote', 'get-url', 'origin']);
    rows.push([nameOf(p), p, origin.ok && origin.out ? origin.out : '-', g].join('\t'));
  }
  fs.writeFileSync(`${INDEX}.tmp`, rows.map(r => r + '\n').join(''));
  fs.renameSync(`${INDEX}.tmp`, INDEX);
  console.log(`indexed ${rows.length} repos -> ${INDEX}`);
}
const indexed = () => { if (!fs.existsSync(INDEX)) scan(); return fs.readFileSync(INDEX, 'utf8').split('\n').filter(Boolean).map(l => l.split('\t')); };

// ---------- sync ----------
async function pull() {
  for (const [, r] of indexed()) {
    if (!git(r, ['rev-parse', '-q', '--verify', '@{u}']).ok) continue; // local-only repo
    if (!git(r, ['fetch', '-q'], 60_000).ok) { await fail(`${r}: couldn't reach GitHub, so it may be out of date`); continue; }
    if (git(r, ['merge', '-q', '--ff-only', '@{u}']).ok) continue;
    const both = Number(git(r, ['rev-list', '--count', '@{u}..HEAD']).out) > 0;
    await fail(`${r}: ${both ? 'both this machine and GitHub have new commits; the next push from a session combines them' : "couldn't update to GitHub's version, probably uncommitted changes in the way"}`);
  }
}

// a project of its own with no remote at all → true; null: git can't read it. Never the hub repo, the home folder or a linked
// worktree (.git is a file there). --git-dir: with a damaged .git, git would answer for a repo further up
function localOnly(p) {
  if (isHome(p) || sameDir(real(p), real(HUB_DIR)) || !fs.statSync(path.join(p, '.git'), { throwIfNoEntry: false })?.isDirectory()) return false;
  const r = git(p, ['--git-dir=.git', 'remote']);
  return r.ok ? !r.out : null;
}
// for a commit where git has no name and email of its own
const ident = p => (git(p, ['config', 'user.email']).ok ? [] : ['-c', 'user.name=hub', '-c', 'user.email=hub@localhost']);

// report(message, why, fix): why and fix are the same in words for `hub backup`, only where a local project can stop
async function pushOne(r, report = fail) {
  const g = `git -C ${shQuote(r)}`;
  if (!fs.existsSync(r)) return;
  const local = localOnly(r) && indexed().some(([, p]) => sameDir(real(p), real(r))); // committed here, then done
  let first = null; // the branch, when this is its first push
  if (!local) {
    if (!git(r, ['rev-parse', '-q', '--verify', '@{u}']).ok) {
      first = await neverPushed(r, a => { const x = git(r, a); return x.ok ? x.out : null; }, indexed().map(([, p]) => p), HUB_DIR);
      if (!first) return; // no upstream: nothing to push to
    }
    // only auto-commit to your own repos; shared/org/third-party clones are pull-only
    if (!pushOnly().test(git(r, ['remote', 'get-url', 'origin']).out)) return;
  }
  const inGit = f => fs.existsSync(path.resolve(r, git(r, ['rev-parse', '--git-path', f]).out));
  if (inGit('rebase-merge') || inGit('rebase-apply')) return report(`${r}: mid-rebase, left alone`, 'a rebase in it is half done', `${g} status shows how to finish it`);
  if (inGit('MERGE_HEAD')) return report(`${r}: mid-merge, left alone`, 'a merge in it is half done', `${g} status shows how to finish it`); // committing now would save the conflict markers
  if (local && !git(r, ['symbolic-ref', '-q', 'HEAD']).ok) return; // on no branch: a commit here is easy to lose
  const isHub = !path.relative(path.resolve(r), path.resolve(HUB_DIR));
  if (git(r, ['status', '--porcelain']).out) {
    if (!git(r, ['add', '-A']).ok && local) { git(r, ['reset', '-q']); return report(`${r}: couldn't read every file, so nothing was committed`, 'git couldn’t read every file in it', `${g} add -A shows which one`); }
    if (isHub) { // public repo: new files outside the setup's folders stay unstaged, the rest still syncs
      const stray = () => strayInPublicRepo(git(r, ['diff', '--cached', '--name-only', '--no-renames', '--diff-filter=A', '-z']).out.split('\0').filter(Boolean));
      const held = stray();
      if (held.length) {
        git(r, ['--literal-pathspecs', 'reset', '-q', '--', ...held]);
        if (stray().length) { git(r, ['reset', '-q']); return fail(`${r}: couldn't hold back ${held.slice(0, 3).join(' ')} from the public repo, so nothing was committed`); }
        await fail(`${r}: left out of the public repo: ${held.slice(0, 3).join(' ')} (move them, or add the folder to the allow-list)`);
      }
    }
    const staged = git(r, ['diff', '--cached', '--name-only', '-z']), secret = staged.out.split('\0').filter(f => SECRETS.test(f));
    if (!staged.ok) { git(r, ['reset', '-q']); return report(`${r}: couldn't check it for secrets, so nothing was committed`, 'git couldn’t list its changes', `${g} status shows what is wrong`); }
    if (secret.length) { git(r, ['reset', '-q']); return report(`${r}: secret-looking file would be committed (${secret.slice(0, 3).join(' ')}); gitignore it`, `it has a file that looks like a secret (${secret.slice(0, 3).join(' ')})`, `add that file to ${path.join(r, '.gitignore')}`); }
    if (!git(r, ['diff', '--cached', '--quiet']).ok && !git(r, [...(local ? ident(r) : []), 'commit', '-qm', `auto-sync from ${os.hostname()}`]).ok) { git(r, ['reset', '-q']); return report(`${r}: commit failed (pre-commit hook?)`, 'its commit failed, probably at a check of its own (a pre-commit hook)', `${g} add -A && ${g} commit -m notes shows the reason`); }
  }
  if (local) return;
  if (first && !git(r, ['rev-list', '-n', '1', 'HEAD', '--not', '--remotes']).out) return; // every commit is on GitHub: no empty copy of the branch
  if (!git(r, ['fetch', '-q'], 120_000).ok) return fail(`${r}: couldn't reach GitHub, will retry on the next push`);
  if (first) {
    // shortcut: a clone made with --single-branch never sees the new upstream, so only this first push happens there; widen remote.origin.fetch if one turns up
    if (git(r, ['push', '-q', '-u', 'origin', `HEAD:refs/heads/${first}`], 120_000).ok) return;
    const other = git(r, ['rev-list', '-n', '1', `refs/remotes/origin/${first}`, '--not', 'HEAD']).out; // commits there that aren't here
    return fail(`${r}: ${other ? `a different ${first} is already on GitHub` : 'push rejected'}`);
  }
  // nothing new on GitHub: straight to the push, a rebase here would replay local merges and their settled conflicts
  if (git(r, ['rev-list', '--count', 'HEAD..@{u}']).out !== '0') {
    const merge = Number(git(r, ['rev-list', '--count', '--merges', '@{u}..HEAD']).out) > 0, how = merge ? 'merge' : 'rebase';
    let pulled = git(r, ['pull', '-q', ...(merge ? ['--no-rebase', '--no-edit'] : ['--rebase']), '--autostash'], 120_000).ok, graphRounds = 0;
    // graphify-out/ is generated and tracked, and every machine rebuilds it: settle those clashes with the remote's copy
    // (in a rebase "ours" is the remote side, in a merge "theirs"); the next `graphify update` catches the graph up with our code
    for (; !pulled && graphRounds < 20; graphRounds++) {
      const clash = git(r, ['diff', '--name-only', '--diff-filter=U', '-z']).out.split('\0').filter(Boolean);
      if (!clash.length || !clash.every(f => /(^|\/)graphify-out\//.test(f))) break;
      if (!git(r, ['checkout', merge ? '--theirs' : '--ours', '--', ...clash]).ok || !git(r, ['add', '--', ...clash]).ok) break;
      pulled = git(r, merge ? ['commit', '-q', '--no-edit'] : ['-c', 'core.editor=true', 'rebase', '--continue'], 120_000).ok;
    }
    if (!pulled) { git(r, [how, '--abort']); return fail(`${r}: pull conflicts with remote, resolve by hand`); }
    if (graphRounds) fs.appendFileSync(path.join(H, 'agent.log'), `${new Date().toISOString()} ${r}: settled ${how} conflicts in graphify-out/ by taking the remote copy (${graphRounds} round${graphRounds > 1 ? 's' : ''})\n`);
  }
  const ahead = Number(git(r, ['rev-list', '--count', '@{u}..HEAD']).out) > 0;
  if (ahead && !git(r, ['push', '-q'], 120_000).ok) return fail(`${r}: push rejected`);
  // the hub's own repo: every hub pulls it now instead of within 5 minutes (the local hub passes it on)
  if (ahead && isHub) await fetch(`http://127.0.0.1:${PORT}/api/update`, { method: 'POST', signal: AbortSignal.timeout(5000) }).catch(() => {});
}
const push = (repos, report) => locked(path.join(H, 'sync.lock.d'), async () => { for (const r of repos) await pushOne(r, report); }, until);

// ---------- remote control + the app agent ----------
const pidOf = f => { try { return Number(fs.readFileSync(path.join(H, f), 'utf8')) || null; } catch { return null; } };
function serve() {
  const args = [path.join(import.meta.dirname, 'claude-profile.mjs'), process.env.HUB_PROFILE || 'personal', 'remote-control', '--name', 'hub', '--spawn', 'same-dir', '--permission-mode', 'auto'];
  git(HUB_DIR, ['remote', 'set-head', 'origin', '-a']); // else remote sessions land on a generated branch
  if (!WIN && which('tmux')) { // Linux/macOS: a tmux session you can attach to
    if (run('tmux', ['has-session', '-t', 'hub']).ok) return console.log('hub already serving (tmux attach -t hub)');
    run('tmux', ['new-session', '-d', '-s', 'hub', '-c', HUB_DIR, [process.execPath, ...args].map(a => `'${a.replace(/'/g, `'\\''`)}'`).join(' ') + "; read -p 'remote-control exited, enter to close'"]);
    return console.log("hub serving: Claude iOS app -> Code -> session 'hub'   (watch: tmux attach -t hub)");
  }
  if (alive(pidOf('serve.pid'))) return console.log(`hub already serving (log: ${path.join(H, 'serve.log')})`);
  const c = background(args, path.join(H, 'serve.log'), { cwd: HUB_DIR });
  fs.writeFileSync(path.join(H, 'serve.pid'), String(c.pid));
  console.log(`hub serving: Claude iOS app -> Code -> session 'hub'   (log: ${path.join(H, 'serve.log')})`);
}

const systemd = () => !WIN && run('systemctl', ['--user', 'show-environment']).ok;
const TASK = 'HubAgent';
async function app(arg) {
  const server = path.join(HUB_DIR, 'hub', 'server.mjs');
  if (arg === 'stop') {
    if (systemd()) run('systemctl', ['--user', 'disable', '--now', 'hub-agent']);
    if (WIN) { run('schtasks', ['/End', '/TN', TASK]); run('schtasks', ['/Delete', '/F', '/TN', TASK]); }
    killPid(pidOf('agent.pid'));
    run('tailscale', ['serve', '--https=443', 'off']);
    if (tsSelf()?.Tags?.includes('tag:hub')) { run('tailscale', ['serve', 'drain', 'svc:hub'], { timeout: 20_000 }); run('tailscale', ['serve', 'clear', 'svc:hub'], { timeout: 20_000 }); } // out of the shared address first
    return console.log('hub app stopped');
  }
  if (arg === 'logs') {
    if (systemd() && run('systemctl', ['--user', 'is-enabled', 'hub-agent']).ok) return console.log(run('journalctl', ['--user', '-u', 'hub-agent', '-n', '80', '--no-pager']).out);
    try { return console.log(fs.readFileSync(path.join(H, 'agent.log'), 'utf8').split('\n').slice(-80).join('\n')); } catch { return console.log('no log yet'); }
  }
  if (!fs.existsSync(path.join(HUB_DIR, 'hub', 'node_modules', 'web-push'))) {
    const r = spawnSync('npm ci --omit=dev --no-fund --no-audit', { cwd: path.join(HUB_DIR, 'hub'), shell: true, stdio: 'inherit' });
    if (r.status !== 0) return console.error(`npm ci failed in ${path.join(HUB_DIR, 'hub')}`);
  }
  if (systemd()) { // Linux: a user service that restarts on failure and starts at login (or boot, with linger)
    const unit = path.join(HOME, '.config', 'systemd', 'user', 'hub-agent.service');
    fs.mkdirSync(path.dirname(unit), { recursive: true });
    fs.writeFileSync(unit, `[Unit]
Description=Hub agent (phone app + agent runner, see ${HUB_DIR}/HUB.md)
After=network-online.target

[Service]
ExecStart=${process.execPath} ${server}
WorkingDirectory=${HUB_DIR}
Environment="HUB_DIR=${HUB_DIR}" "HUB_PORT=${PORT}" "PATH=${process.env.PATH}"
Restart=on-failure
RestartSec=5
# turns run as child processes; let them finish their own cleanup on stop
KillMode=mixed
TimeoutStopSec=20

[Install]
WantedBy=default.target
`);
    run('systemctl', ['--user', 'daemon-reload']); run('systemctl', ['--user', 'enable', 'hub-agent']);
    run('systemctl', ['--user', 'restart', 'hub-agent']); // restart picks up a `git pull`ed server.mjs
    if (!run('loginctl', ['show-user', os.userInfo().username, '-p', 'Linger']).out.includes('yes')) console.log(`  tip: 'sudo loginctl enable-linger ${os.userInfo().username}' keeps the agent running while you're logged out`);
  } else if (WIN) { // Windows: a logon task running a hidden launcher, so no console window stays open
    killPid(pidOf('agent.pid'));
    // and any other hub still running (a self-restart or an earlier `hub app`, from any copy of this repo): agent.pid only names the newest
    const killed = run('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*\\hub\\server.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"]);
    if (/denied/i.test(killed.err)) console.log('  A hub started from an Administrator window is still running and only an Administrator window can stop it: open PowerShell with "Run as administrator" and run hub app there.');
    const vbs = path.join(H, 'hub-agent.vbs');
    const q = s => `""${s}""`;
    fs.writeFileSync(vbs, `' started at logon by the ${TASK} scheduled task (hub app)\r\nSet sh = CreateObject("WScript.Shell")\r\nsh.CurrentDirectory = "${HUB_DIR}"\r\nsh.Run "${q(process.execPath)} ${q(server)}", 0, False\r\n`);
    // a logon task needs an Administrator terminal to create, but not to run: keep one that's already there (it runs this same .vbs)
    const made = run('schtasks', ['/Query', '/TN', TASK]).ok ? { ok: true } : run('schtasks', ['/Create', '/F', '/SC', 'ONLOGON', '/RL', 'LIMITED', '/TN', TASK, '/TR', `wscript.exe "${vbs}"`]);
    if (!made.ok || !run('schtasks', ['/Run', '/TN', TASK]).ok) {
      console.log(`  couldn't set up the logon task (${(made.err || made.out || 'access denied').trim()}), so the hub runs only until you sign out.`);
      console.log('  To start it at every sign-in: run `hub app` once from PowerShell opened with "Run as administrator".');
      background([server], null, { cwd: HUB_DIR });
    }
  } else { // macOS, WSL without systemd: a background process for this login
    killPid(pidOf('agent.pid'));
    background([server], null, { cwd: HUB_DIR });
    console.log('  tip: this runs until logout; run `hub app` again after a reboot');
  }
  for (let i = 0; i < 15; i++) { // wait for it to answer
    if (await fetch(`http://127.0.0.1:${PORT}/`, { signal: AbortSignal.timeout(1000) }).then(() => true, () => false)) break;
    await new Promise(r => setTimeout(r, 1000));
  }
  if (WIN) { // the port must be this hub's: say who else holds it (a leftover from an Administrator window, WSL's port relay, …)
    const holders = run('powershell', ['-NoProfile', '-Command', `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)"; "$($_.LocalAddress)  pid $($_.OwningProcess)  $($p.Name)  $($p.CommandLine)" }`]).out.split('\n').filter(Boolean);
    const others = holders.filter(l => !l.includes(server));
    if (others.length) {
      console.log(`  WARNING: port ${PORT} is also held by something other than this hub, so the app may not reach it:`);
      for (const l of others) console.log(`    ${l}`);
      console.log('  Stop that process (Task Manager → Details → End task on that PID; an Administrator one needs an Administrator PowerShell: Stop-Process -Id <pid> -Force), then run: hub app');
    }
  }
  const self = tsSelf(), dns = self?.DNSName?.replace(/\.$/, '') ?? null;
  const out = run('tailscale', ['serve', '--bg', String(PORT)], { timeout: 20_000 });
  if (run('tailscale', ['serve', 'status']).out.includes(String(PORT))) {
    console.log(`Hub app: https://${dns}/   (any device signed in to your tailnet)`);
    console.log(`  On this computer: http://localhost:${PORT}/`);
    console.log('  iPhone: open it in Safari → Share → Add to Home Screen, then open Hub from the Home Screen and turn on notifications.');
  } else {
    console.log(`Hub agent is running: http://localhost:${PORT}/ on this computer.`);
    console.log("tailscale serve isn't on yet (other devices and the iPhone app need it for HTTPS and notifications):");
    console.log((out.out + '\n' + out.err).trim().split('\n').slice(0, 6).map(l => `  ${l}`).join('\n'));
    console.log('  Enable HTTPS once at https://login.tailscale.com/admin/dns (HTTPS Certificates → Enable), then run: hub app');
  }
  // one Home Screen address for every machine: svc:hub, served by each machine tagged tag:hub (HUB.md → One address)
  if (!self?.Tags?.includes('tag:hub')) return console.log('  One address for all your machines: see "One address" in HUB.md');
  if (!process.env.HUB_OWNER && !fs.existsSync(path.join(H, 'owner.json'))) console.log(`  WARNING: tagged, but this hub never saw its owner, so nobody can sign in remotely. Fix: echo '{ "login": "<your tailnet login>" }' > ~/.claude/hub/owner.json`);
  const svc = run('tailscale', ['serve', '--service=svc:hub', '--https=443', `127.0.0.1:${PORT}`], { timeout: 20_000 });
  const shared = dns ? `https://hub.${dns.split('.').slice(1).join('.')}/` : 'https://hub.<tailnet>.ts.net/';
  console.log(svc.ok ? `Shared address: ${shared}   (served by every machine tagged tag:hub that's on)` : `Shared address not served yet:\n${(svc.out + '\n' + svc.err).trim().split('\n').slice(0, 6).map(l => `  ${l}`).join('\n')}`);
  if (/approv/i.test(svc.out + svc.err)) console.log('  Approve this machine under Services → hub at https://login.tailscale.com/admin/services, or add the autoApprovers rule from HUB.md.');
}
const tsSelf = () => { try { return JSON.parse(run('tailscale', ['status', '--json']).out).Self; } catch { return null; } };

// ---------- new projects ----------
// Make a folder a project: git (secret-looking files go into .gitignore before the first commit), a private
// GitHub repo unless --local, then the index and a graph. Safe to re-run: every step checks before it acts.
async function project(dir, { local = false } = {}) {
  const p = path.resolve(dir), steps = [];
  if (!fs.statSync(p, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${p} is not a folder`);
  // everything in it would go into the first commit, and from there to GitHub
  if (isHome(p) && !(isRepo(p) && git(p, ['rev-parse', '-q', '--verify', 'HEAD']).ok)) throw new Error('That is your whole home folder. Pick a folder inside it.');
  if (!git(p, ['rev-parse', '--is-inside-work-tree']).ok || path.resolve(git(p, ['rev-parse', '--show-toplevel']).out) !== p) {
    if (!git(p, ['init', '-q', '-b', 'main']).ok) throw new Error(`git init failed in ${p}`);
    steps.push('Started a git repository');
  }
  if (!git(p, ['rev-parse', '-q', '--verify', 'HEAD']).ok) { // no commits yet
    if (!fs.readdirSync(p).some(n => n !== '.git')) { fs.writeFileSync(path.join(p, 'README.md'), `# ${path.basename(p)}\n`); steps.push('Added a README'); }
    git(p, ['add', '-A']);
    const secret = git(p, ['diff', '--cached', '--name-only', '-z']).out.split('\0').filter(f => f && SECRETS.test(f));
    if (secret.length) {
      git(p, ['reset', '-q']);
      fs.appendFileSync(path.join(p, '.gitignore'), `${fs.existsSync(path.join(p, '.gitignore')) ? '\n' : ''}# kept out of git by hub project\n${secret.map(f => `/${f}`).join('\n')}\n`);
      git(p, ['add', '-A']);
      steps.push(`Kept ${secret.join(', ')} out of git (.gitignore)`);
    }
    if (!git(p, [...ident(p), 'commit', '-qm', 'Start project']).ok) throw new Error('first commit failed');
    steps.push('Made the first commit');
  }
  const hasOrigin = git(p, ['remote', 'get-url', 'origin']).ok;
  if (!local && !hasOrigin) {
    const gh = command('gh');
    if (!gh) steps.push('GitHub CLI (gh) not installed: kept it local');
    else if (!run(gh.cmd, [...gh.pre, 'auth', 'status'], { timeout: 20_000, shell: gh.shell }).ok) steps.push('GitHub CLI (gh) not logged in: kept it local');
    else {
      const repo = path.basename(p).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
      const r = run(gh.cmd, [...gh.pre, 'repo', 'create', repo, '--private', '--source', p, '--remote', 'origin', '--push'], { timeout: 120_000, shell: gh.shell });
      steps.push(r.ok ? `Created the private GitHub repo ${repo} and pushed` : `GitHub repo not created: ${(r.err || r.out).split('\n')[0]}`);
    }
  } else if (hasOrigin) steps.push('Already has a remote, left it as is');
  if (!inHome(p) && !roots().includes(p)) fs.appendFileSync(ROOTS, p + '\n');
  scan();
  background([SELF, 'graph', p], path.join(H, 'bg.log'));
  steps.push('Building its graphify graph in the background');
  return { name: nameOf(p), path: p, steps };
}

// ---------- Claude Code hooks ----------
const stdinJSON = () => { try { return JSON.parse(fs.readFileSync(0, 'utf8')); } catch { return {}; } };
const bg = (...args) => background([SELF, ...args], path.join(H, 'bg.log'));
const toplevel = dir => { const r = git(dir, ['rev-parse', '--show-toplevel']); return r.ok ? path.resolve(r.out) : null; };

async function selftest() {
  process.env.HUB_PUSH_ONLY = '.';
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-'));
  try {
    const remote = path.join(T, 'remote.git'), w = path.join(T, 'w');
    run('git', ['init', '-q', '--bare', remote]); run('git', ['clone', '-q', remote, w]);
    git(w, ['config', 'user.name', 't']); git(w, ['config', 'user.email', 't@t']);
    git(w, ['commit', '-q', '--allow-empty', '-m', 'init']); git(w, ['push', '-q', '-u', 'origin', 'HEAD']);
    const commits = () => git(remote, ['log', '--oneline', '--all']).out.split('\n').filter(Boolean).length;
    fs.writeFileSync(path.join(w, 'a.txt'), 'hi\n'); await push([w]);
    if (commits() !== 2) { console.log('FAIL: change not pushed'); process.exit(1); }
    fs.writeFileSync(path.join(w, '.env'), 'X=1\n'); await push([w]);
    if (commits() !== 2) { console.log('FAIL: .env was pushed'); process.exit(1); }
    // don't leave the test's warning for the next session
    const f = path.join(H, 'failed'); const lines = fs.readFileSync(f, 'utf8').split('\n');
    fs.writeFileSync(f, lines.filter(l => !l.includes(w)).join('\n'));
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
  const t = spawnSync(process.execPath, ['--test', path.join(import.meta.dirname, 'test.mjs')], { encoding: 'utf8' });
  if (t.status !== 0) { console.log('FAIL: hub app logic tests (node --test hub/test.mjs)'); process.exit(1); }
  console.log('hub app logic tests ok\nselftest ok');
}

// ---------- backup ----------
// the listed projects with no remote: [{ name, path, why?, fix? }]; why: it can't be packed
const localProjects = () => indexed().flatMap(([name, p, origin]) => {
  if (!fs.existsSync(p)) return origin === '-' ? [{ name, path: p, why: `its folder is gone (${p})`, fix: 'hub restore <date> with an older date gets it back; if you removed it yourself, run hub scan' }] : [];
  const local = localOnly(p);
  if (local === null) return origin === '-' ? [{ name, path: p, why: 'git can’t read it', fix: `git -C ${shQuote(p)} status shows what is wrong` }] : [];
  return local ? [{ name, path: p }] : [];
});
const readThreads = () => {
  const dir = path.join(H, 'threads');
  let files = []; try { files = fs.readdirSync(dir).filter(f => f.endsWith('.json')); } catch {} // no threads on this machine yet
  return files.map(f => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; } });
};
// is a Hub turn running in this project? The hub saves that in the thread's file when a turn starts and ends; with no hub alive, "running" is a leftover
const turnIn = p => alive(pidOf('agent.pid')) && readThreads().some(t => t?.status === 'running' && t.project?.path && sameDir(real(t.project.path), real(p)));
// before packing: commits what is new in each project, by the same rules as after a turn (push). Never throws. → the ones whose newest
// changes stay out: [{ path, name, why, fix, busy? }]; busy: a turn is running there, and the commit after it takes care of them
const SAVE_MS = 4 * 60_000, SAVE_ONE_MS = 60_000; // half of backup.mjs PROJECTS_MS, so packing always gets its share
async function saveProjects(list) {
  const behind = [], end = Date.now() + SAVE_MS;
  for (const { name, path: p } of list) {
    const g = `git -C ${shQuote(p)}`, slow = ['saving them took too long', `hub push ${shQuote(p)}`];
    const miss = ([why, fix], busy) => behind.push({ name, path: p, why, fix: busy ? fix : `${fix}; then run hub backup`, ...(busy && { busy }) });
    const dirty = () => { const s = git(p, ['status', '--porcelain', '--ignore-submodules=dirty'], 10_000); return !s.ok || !!s.out; }; // a repo inside it is a project of its own
    if (Date.now() >= end) { miss(slow); continue; }
    let told;
    try {
      if (!dirty()) continue;
      if (turnIn(p)) { miss(['a conversation is working in it right now', 'nothing to do, they are saved when it ends and are in the next backup'], true); continue; }
      until = Math.min(end, Date.now() + SAVE_ONE_MS);
      await push([p], (_, why, fix) => { told = [why, fix]; });
    } catch (e) { told = [e.message, `hub push ${shQuote(p)}`]; }
    if (Date.now() >= until && told?.[0] !== 'another sync was still running') told = slow; // git was cut off, so any other reason is a guess
    until = Infinity;
    if (!dirty()) continue;
    miss(told ?? (git(p, ['symbolic-ref', '-q', 'HEAD']).ok ? ['git couldn’t save all of them', `${g} status shows what is left`] : ['no branch is checked out in it', `${g} switch -c my-changes`]));
  }
  return behind;
}
const NO_BACKUP = 'Backup: not set up on this machine (it needs WSL on a Windows PC)';
async function backup(arg) {
  if (arg && !['list', '--daily'].includes(arg)) throw new Error('usage: hub backup [list]');
  const dir = await backupDir(H, { save: true });
  if (!dir) return console.log(NO_BACKUP);
  if (arg === 'list') {
    const all = listBackups(dir);
    return console.log(all.length ? `${all.map(b => `${b.day}  ${sizeText(b.size)}`).join('\n')}\nin ${dir}` : `no backups yet in ${dir}`);
  }
  if (arg === '--daily' && listBackups(dir).some(b => b.day === today())) return; // the hub asks after every start
  let behind = [];
  const r = await makeBackup(H, dir, async () => { const list = localProjects(); behind = await saveProjects(list.filter(p => !p.why)); return list; });
  if (!r) return console.log('No conversations here, so there is nothing to back up.');
  const f = path.join(H, 'backup.json');
  let kept = {}; try { kept = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
  behind = behind.filter(b => r.packed.some(p => p.path === b.path)); // the others are in skipped
  writeJSON(f, { ...kept, skipped: r.skipped, behind: behind.filter(b => !b.busy) }); // for hub doctor
  console.log(`Backup made: ${r.day}, ${sizeText(r.size)}, ${r.kept} kept in ${dir}. Attachments are not included.`);
  if (r.packed.length) console.log(`Projects without a GitHub address, packed too: ${r.packed.map(p => p.name).join(', ')}. Files that git ignores are not included.`);
  for (const b of behind) console.log(`${b.name}: packed, but without its newest changes, because ${b.why}. Fix: ${b.fix}`);
  for (const s of r.skipped) console.log(`Not in this backup: ${s.name}, because ${s.why}. Fix: ${s.fix}`);
}
async function restore(day) {
  const dir = await backupDir(H, { save: true });
  if (!dir) return console.log(NO_BACKUP);
  const r = restoreBackup(dir, day, path.join(HOME, '.claude', `hub-restored-${day}`));
  const from = `~/.claude/hub-restored-${day}`, aside = `~/.claude/hub-before-restore-${Date.now()}`;
  console.log(`Unpacked ${day} into ${from}: ${r.threads} conversations, ${r.archived} archived.
Also there: ${r.items.filter(i => i !== 'threads').join(', ') || 'nothing else'}.
Attachments (photos and files sent in conversations) are not in backups.
Your live data was not touched.
${r.projects.map(p => {
    const to = shQuote(fs.existsSync(p.path) ? `${p.path}-restored-${day}` : p.path);
    return `
To get the project ${p.name} back as a folder:
     git clone ${shQuote(p.bundle)} ${to}
  Then bring in its other branches and drop the link to the backup file, so the hub saves it like before:
     git -C ${to} fetch -qu origin 'refs/heads/*:refs/heads/*' && git -C ${to} remote remove origin
`;
  }).join('')}
To use this copy instead of what the hub has now:
  1. Wait until no conversation is working, then stop the hub:
     hub app stop
  2. Move the current data aside (nothing is deleted):
     mkdir -p ${aside}/memory && cd ~/.claude/hub && for f in ${r.items.join(' ')}; do [ ! -e $f ] || mv $f ${aside}/$f; done
  3. Put the backup in its place:
     mkdir -p ~/.claude/hub && cd ${from} && cp -a --parents ${r.items.join(' ')} ~/.claude/hub/
  4. Start the hub again:
     hub app`);
  if (r.damaged.length) throw new Error(`\nWARNING: ${r.damaged.length} damaged in this backup, so look at another day too: ${r.damaged.join(', ')}`);
}

// ---------- hub doctor ----------
// Read-only: each check returns { ok: true | 'warn' | false, detail, fix } (or a list of them); nothing is written
// except Agent tools' cache of the newest versions (tool-versions.json).
const res = (ok, detail, fix) => ({ ok, detail, fix });
const bootstrap = `run ./bootstrap.sh in ${HUB_DIR}${WIN ? ' (Git Bash)' : ''}`;
// Every skill under each home's skills folders, for the Skills check. Reads only: nothing from a skill is run or imported.
// Read side by side, because the Windows drive answers slowly: one at a time took three times as long on a WSL machine.
async function scanSkills(homes) {
  const P = fs.promises, seen = new Set(), skills = [], unread = [];
  const get = (f, read) => read(f).catch(e => { if (!['ENOENT', 'ENOTDIR', 'ELOOP'].includes(e.code)) unread.push(f); return null; }); // not there, or a dangling link: nothing to check
  const list = (d, recursive = false) => get(d, f => P.readdir(f, { withFileTypes: true, recursive }));
  async function modules(dir, skill) {
    const flag = why => { if (why && !skill.why.includes(why)) skill.why.push(why); };
    for (const e of await list(dir, true) ?? []) { // one file at a time: a package folder can hold thousands
      const f = path.join(e.parentPath ?? e.path, e.name);
      flag(moduleSign(path.join('node_modules', path.relative(dir, f)), e.isFile() && /\.[cm]?js$/i.test(e.name) ? await get(f, x => P.readFile(x, 'utf8')) ?? '' : ''));
    }
  }
  // dir is a real path. Links are followed down to a skill; inside one only node_modules is, so a stray link can't lead across the disk
  async function visit(dir, skill) {
    if (seen.has(dir)) return;
    seen.add(dir);
    const all = await list(dir) ?? [], md = all.find(e => /^skill\.md$/i.test(e.name));
    if (md) {
      skills.push(skill = { name: path.basename(dir), path: dir, why: [] });
      skill.why.push(...skillSigns(await get(path.join(dir, md.name), x => P.readFile(x, 'utf8')) ?? ''));
    }
    await Promise.all(all.map(async e => {
      const f = path.join(dir, e.name), inside = skill && e.name === 'node_modules', link = e.isSymbolicLink();
      if (['.trash', '.git'].includes(e.name) || !(e.isDirectory() || (link && (inside || !skill)))) return;
      const real = link ? await get(f, P.realpath) : f;
      if (real) await (inside ? modules(real, skill) : visit(real, skill));
    }));
  }
  await Promise.all(homes.map(async home => {
    const dirs = (await P.readdir(home).catch(() => { unread.push(home); return []; })).filter(n => /^\.(agents|codex|claude(-[\w.-]+)?)$/.test(n));
    await Promise.all(dirs.map(async d => { const real = await get(path.join(home, d, 'skills'), P.realpath); if (real) await visit(real); }));
  }));
  return { count: skills.length, bad: skills.filter(s => s.why.length).sort((a, b) => (a.path < b.path ? -1 : 1)), unread };
}
const DOCTOR = [
  ['Node', () => { const [a, b] = process.versions.node.split('.').map(Number);
    return res(a > 20 || (a === 20 && b >= 11), `v${process.versions.node}`, `install Node.js 22 LTS${WIN ? ' (winget install OpenJS.NodeJS.LTS)' : ''}, then ${bootstrap}`); }],
  ['hub command', () => {
    const f = which('hub', PATH0);
    if (!f) return res(false, 'not found on PATH', `${bootstrap}, then open a new terminal (it installs ${path.join(HOME, '.local', 'bin', 'hub')})`);
    // bootstrap's launcher has the repo path baked in; the repo's own bin/hub shim (maybe symlinked) finds it from where it is
    const text = fs.readFileSync(f, 'utf8');
    const repo = text.includes('HUB_DIR:-') ? path.dirname(path.dirname(fs.realpathSync(f))) : text.match(/"([^"]+?)[\\/]hub[\\/]cli\.mjs"/)?.[1];
    if (!repo) return res(false, `${f} doesn't run a hub/cli.mjs`, bootstrap);
    if (!fs.existsSync(path.join(repo, 'hub', 'cli.mjs'))) return res(false, `${f} runs ${path.join(repo, 'hub', 'cli.mjs')}, which doesn't exist`, bootstrap);
    return path.relative(path.resolve(repo), HUB_DIR) ? res(false, `${f} runs the copy in ${repo}, not ${HUB_DIR}`, `${bootstrap} (or delete the old launcher ${f})`)
      : res(true, `${f} → ${HUB_DIR}`);
  }],
  ['Claude hooks', () => {
    const s = path.join(HOME, '.claude', 'settings.json');
    let hooks; try { hooks = JSON.parse(fs.readFileSync(s, 'utf8')).hooks ?? {}; } catch (e) { return res(false, `can't read ${s} (${e.code ?? e.message})`, bootstrap); }
    const cmds = Object.values(hooks).flat().flatMap(g => g.hooks ?? []).map(h => h.command).filter(c => c && !/^\s*\[ ! -f /.test(c)); // `[ ! -f x ] || x` is optional by design
    // shortcut: absolute-path tokens only (quoted or bare); a hook that finds its file through PATH isn't checked
    const files = cmds.flatMap(c => [...c.matchAll(/"([^"]*)"|'([^']*)'|([^\s"']+)/g)].map(m => m[1] ?? m[2] ?? m[3]))
      .filter(t => /^(\/|~[\\/]|\$HOME[\\/]|[A-Za-z]:[\\/])/.test(t))
      .map(t => t.replace(/^(~|\$HOME)(?=[\\/])/, HOME).replace(WIN ? /^\/([a-z])\//i : /^$/, '$1:/')); // Git Bash /c/Users → C:/Users
    const missing = [...new Set(files.filter(f => !fs.existsSync(f)))];
    return missing.length ? res(false, `${missing.length} hook file${missing.length > 1 ? 's' : ''} missing: ${missing.join(', ')}`, `${bootstrap} (it rewrites the hook paths for this machine)`)
      : res(true, `${cmds.length} hook commands, every file they name exists`);
  }],
  ['Hub owner', () => fs.existsSync(path.join(H, 'owner.json')) || process.env.HUB_OWNER ? res(true, process.env.HUB_OWNER ? 'HUB_OWNER is set' : 'owner.json saved')
    : res('warn', `no ${path.join(H, 'owner.json')}, so nobody can sign in to this hub from another device`, WIN
      ? `'{ "login": "<your tailnet login>" }' | Set-Content -Encoding ascii "${path.join(H, 'owner.json')}"`
      : `echo '{ "login": "<your tailnet login>" }' > ~/.claude/hub/owner.json  (or run hub app before tagging this machine tag:hub)`)],
  ['Project index', () => { const n = fs.existsSync(INDEX) ? fs.readFileSync(INDEX, 'utf8').split('\n').filter(Boolean).length : 0;
    return res(n > 0, n ? `${n} projects in ${INDEX}` : `${INDEX} is missing or empty`, 'hub scan'); }],
  ['Code maps', () => {
    const dir = path.join(H, 'graphs'), emptyGit = path.join(HOME, '.git');
    const read = f => { try { return fs.readdirSync(f, { withFileTypes: true }); } catch { return null; } };
    const rows = fs.existsSync(INDEX) ? indexed() : [];
    const left = leftoverGraphs((read(dir) ?? []).filter(e => e.isDirectory()).map(e => e.name), rows.map(([, p]) => slugOf(p)), roots().map(slugOf)).map(d => path.join(dir, d));
    const bytes = left.flatMap(d => fs.readdirSync(d, { recursive: true }).map(f => path.join(d, f))).reduce((n, f) => { const s = fs.lstatSync(f, { throwIfNoEntry: false }); return n + (s?.isFile() ? s.size : 0); }, 0);
    return [left.length ? res('warn', `${left.length} in ${dir} belong${left.length > 1 ? '' : 's'} to no project any more (${sizeText(bytes)})`, removeCommand(left, WIN)) : res(true, 'every one belongs to a project'),
      ...(read(emptyGit)?.length === 0 ? [{ label: 'Home folder', ...res('warn', `${emptyGit} is an empty folder, so some tools take your whole home folder for a git repo`, WIN ? `rmdir "${emptyGit}"` : 'rmdir ~/.git') }] : [])];
  }],
  ['Accounts', () => {
    const homes = fs.readdirSync(HOME, { withFileTypes: true }).filter(e => e.isDirectory() && /^\.(claude-[\w.-]+|codex(-[\w.-]+)?)$/.test(e.name)).map(e => e.name).sort();
    if (!homes.length) return res(false, 'no ~/.claude-<name> or ~/.codex account folders', `${bootstrap}, then run claude-personal and /login`);
    // existence only: the credential files are never opened. Codex is asked too: with a broken settings file it can't start, signed in or not
    const logged = homes.map(d => [d, fs.existsSync(path.join(HOME, d, d.startsWith('.codex') ? 'auth.json' : '.credentials.json'))]);
    const any = logged.some(([, x]) => x), claude = command('claude'), codex = command('codex');
    return logged.map(([d, x]) => {
      const broken = codex && d.startsWith('.codex') && codexConfigError(run(codex.cmd, [...codex.pre, 'login', 'status'], { env: { ...process.env, CODEX_HOME: path.join(HOME, d) }, shell: codex.shell, timeout: 20_000 }).err);
      if (broken) return { label: `Account ${d.slice(1)}`, ...res(false, broken, d === '.codex' ? bootstrap : `correct that line in ${path.join(HOME, d, 'config.toml')}`) };
      const id = x && claude && d.startsWith('.claude-') ? d.slice('.claude-'.length) : null;
      const ends = id && signInEnds(authStatus(run(claude.cmd, [...claude.pre, 'auth', 'status'], { env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(HOME, d) }, shell: claude.shell, timeout: 20_000 }).out).loginExpiresAt);
      if (ends) return { label: `Account ${d.slice(1)}`, ...res(ends.soon ? 'warn' : true, `logged in, ${ends.text.replace(/^S/, 's')}`, signInCommand(id, WIN)) };
      return { label: `Account ${d.slice(1)}`, ...res(x || (any ? 'warn' : false), x ? 'logged in' : 'logged out',
      d.startsWith('.claude-') ? `run ${d.slice(1)}, then /login` : d === '.codex' ? 'codex login'
        : WIN ? `$env:CODEX_HOME="${path.join(HOME, d)}"; codex login` : `CODEX_HOME=~/${d} codex login`) };
    });
  }],
  ['Tailscale', () => {
    if (!which('tailscale')) return res(false, 'not installed', WIN ? 'winget install -e --id Tailscale.Tailscale' : `run ${path.join(HUB_DIR, 'bin', 'tailscale_up')}`);
    let state; try { state = JSON.parse(run('tailscale', ['status', '--json'], { timeout: 10_000 }).out).BackendState; } catch {}
    return res(state === 'Running', state ? `state ${state}` : "isn't answering", WIN ? 'sign in from the Tailscale tray icon' : `run ${path.join(HUB_DIR, 'bin', 'tailscale_up')}`);
  }],
  ['Hub app', async () => {
    const url = `http://127.0.0.1:${PORT}/api/info`;
    const ok = await fetch(url, { signal: AbortSignal.timeout(3000) }).then(r => r.ok, () => false);
    return res(ok, ok ? `answers on ${url}` : `nothing answers on ${url}`, 'hub app   (hub app logs shows why it stopped)');
  }],
  ['Hub repo', () => {
    const s = git(HUB_DIR, ['status', '--porcelain', '-b']); // no fetch: compares with what was last fetched
    if (!s.ok) return res(false, s.err.split('\n')[0] || 'git status failed', `check that ${HUB_DIR} is a git clone`);
    const r = repoCheck(s.out), g = `git -C "${HUB_DIR}"`;
    if (r.ok === true && /behind/.test(r.detail)) r.ok = 'warn'; // the running hub pulls it, but this copy is old until then
    return res(r.ok, r.detail, r.ok === false ? `${g} pull --rebase` : /uncommitted/.test(r.detail) ? `${g} status, then commit the changes or put them aside with ${g} stash -u`
      : /behind/.test(r.detail) ? `${g} pull --ff-only` : /not pushed/.test(r.detail) ? `${g} push` : `${g} branch -u origin/main`);
  }],
  ['Backup', async () => {
    let all; try { const dir = await backupDir(H); if (!dir) return res(true, 'not set up on this machine'); all = listBackups(dir); }
    catch (e) { return res('warn', `can't read the backup folder on the Windows side (${e.message.split('\n')[0]})`, 'run wsl --shutdown in Windows, open WSL again, then hub backup'); }
    if (!all.length) return hasThreads(H) ? res('warn', 'none yet', 'hub backup') : res(true, 'no conversations to back up yet');
    const days = Math.round((Date.parse(today()) - Date.parse(all[0].day)) / 86_400_000);
    let last = {}; try { last = JSON.parse(fs.readFileSync(path.join(H, 'backup.json'), 'utf8')); } catch {}
    return [res(days > 3 ? 'warn' : true, `${days === 0 ? 'today' : days === 1 ? 'yesterday' : days > 1 ? `${days} days ago` : all[0].day}, ${sizeText(all[0].size)}, ${all.length} kept`, 'hub backup'),
      ...(last.behind ?? []).map(s => res('warn', `the project ${s.name} is in it without its newest changes, because ${s.why}`, s.fix)),
      ...(last.skipped ?? []).map(s => res('warn', `the project ${s.name} is not in it, because ${s.why}`, s.fix))];
  }],
  ['Skills', async () => {
    // the Windows home, from the backup folder in it: that path is remembered, so Windows isn't asked every time
    const dir = await backupDir(H).catch(() => ''), win = dir?.match(/^(.+)[\\/]AppData[\\/]Local[\\/]HubBackup$/)?.[1];
    const { count, bad, unread } = await scanSkills([HOME, win].filter(Boolean));
    return skillsCheck(count, bad, dir === null || win ? unread : [...unread, 'the Windows home folder']);
  }],
  ['agent-browser', async () => { const f = which('agent-browser');
    if (!f) return res('warn', 'not found (no screenshots or PDF in night reports)', `npm i -g agent-browser, then agent-browser install${WIN ? '' : ' --with-deps'}`);
    let dirs = []; try { dirs = fs.readdirSync(path.join(HOME, '.agent-browser', 'browsers')); } catch {} // it uses another Chrome
    return browserCheck(f, dirs, (await latestTools()).chrome);
  }],
  ['PDF pages', () => { const ok = which('pdftoppm') && which('pdfinfo');
    return res(ok ? true : 'warn', ok ? 'poppler-utils draws PDFs page by page, with page numbers, for the phone'
      : 'poppler-utils is missing, so PDFs show in the simple viewer (on iPhone that can mean only the first page, and no page numbers)', popplerInstall(which, process.platform)); }],
  ['Dictation', () => { const w = whisperCommand(process.env, which);
    return w ? res(true, `the app transcribes recordings with ${w.name} where the browser has no speech recognition`)
      : res('warn', `no local Whisper, so browsers without speech recognition (Helium, Firefox) get no mic${which('whisper-cli') ? ' (whisper-cli needs HUB_WHISPER_MODEL=<model file>)' : ''}`,
        `${whisperInstall(which, WIN)}, then reload the app`); }],
  ['Agent tools', async () => {
    const ver = c => { const x = command(c); return x && run(x.cmd, [...x.pre, '--version'], { timeout: 10_000, shell: x.shell }).out.match(/\d+\.\d+\.\d+/)?.[0]; };
    const installed = Object.fromEntries(Object.keys(TOOL_SRC).map(t => [t, ver(t)]).filter(([, v]) => v)); // not installed: other checks cover it
    return toolsCheck(installed, await latestTools(), WIN);
  }],
  ...(WIN ? [['Checkout', () => {
    const links = git(HUB_DIR, ['ls-files', '-s']).out.split('\n').filter(l => l.startsWith('120000 ')).map(l => l.split('\t')[1]).map(p => {
      let disk; try { const s = fs.lstatSync(path.join(HUB_DIR, p)); disk = s.isSymbolicLink() ? 'link' : s.isFile() ? 'placeholder' : 'dir'; } catch { disk = 'missing'; }
      const live = path.join(HOME, p.startsWith('claude/') ? '.claude' : '.agents', 'skills', path.basename(p));
      return { path: p, disk, installed: !!fs.statSync(live, { throwIfNoEntry: false })?.isDirectory() };
    });
    return windowsCheckout(git(HUB_DIR, ['config', '--get', 'core.longpaths']).out, links,
      { longpaths: `git -C "${HUB_DIR}" config core.longpaths true`, links: `${bootstrap}; it restores missing files and copies the real skills in` });
  }]] : []),
  ...(WIN ? [['Logon task', () => run('schtasks', ['/Query', '/TN', TASK]).ok ? res(true, `${TASK} starts the hub at sign-in`)
    : res('warn', `no ${TASK} task, so the hub stops when you sign out`, 'open PowerShell with "Run as administrator" and run hub app there once')]] : []),
];
// newest release of each agent CLI (npm package, or pypi: project) and of Chrome, for the agent-browser check. Kept 12 hours (the app runs doctor every 5 minutes);
// a failed lookup (offline) is left out, and nothing is cached when every lookup failed.
const TOOL_SRC = { claude: '@anthropic-ai/claude-code', codex: '@openai/codex', graphify: 'pypi:graphifyy', 'agent-browser': 'agent-browser' };
const CHROME_SRC = `https://versionhistory.googleapis.com/v1/chrome/platforms/${WIN ? 'win64' : process.platform === 'darwin' ? 'mac' : 'linux'}/channels/stable/versions?pageSize=1`;
let looking; // two checks need it; offline nothing is cached, so without this each would wait for the network
const latestTools = () => (looking ??= lookTools());
async function lookTools() {
  const f = path.join(H, 'tool-versions.json');
  try { const c = JSON.parse(fs.readFileSync(f, 'utf8')); if (Date.now() - c.at < 12 * 3600_000) return c.latest; } catch {}
  const npm = command('npm'), opts = { timeout: 10_000, windowsHide: true };
  const json = url => fetch(url, { signal: AbortSignal.timeout(10_000) }).then(r => r.json());
  const look = async src => src === CHROME_SRC ? json(src).then(j => j.versions[0].version)
    : src.startsWith('pypi:') ? json(`https://pypi.org/pypi/${src.slice(5)}/json`).then(j => j.info.version)
    : promisify(execFile)(npm.cmd, [...npm.pre, 'view', src, 'version'], { ...opts, shell: npm.shell }).then(r => r.stdout.trim());
  const got = await Promise.all(Object.entries({ ...TOOL_SRC, chrome: CHROME_SRC }).map(([t, src]) => look(src).then(v => /^\d+\.\d+\.\d+/.test(v) && [t, v], () => null)));
  const latest = Object.fromEntries(got.filter(Boolean));
  if (Object.keys(latest).length) try { fs.mkdirSync(H, { recursive: true }); fs.writeFileSync(f, JSON.stringify({ at: Date.now(), latest })); } catch {}
  return latest;
}
async function doctor(asJson) {
  const results = [];
  for (const [label, check] of DOCTOR) {
    let r; try { r = await check(); } catch (e) { r = res(false, `the check itself failed: ${e.message}`, 'report this'); }
    for (const x of [r].flat()) results.push({ label, ...x });
  }
  if (asJson) { console.log(JSON.stringify(results)); process.exit(0); } // for the app's Machines screen
  const { text, code } = doctorReport(results);
  console.log(text);
  process.exit(code);
}

const [cmd, ...rest] = process.argv.slice(2);
switch (cmd) {
  case 'scan': scan(rest[0]); break;
  case 'find': {
    const w = (rest[0] ?? '').toLowerCase();
    if (!w) { console.error('usage: hub find <word>'); process.exit(1); }
    for (const [n, p, , g] of indexed()) if (`${n}\t${p}`.toLowerCase().includes(w)) console.log([n, p, g].join('\t'));
    break;
  }
  case 'pull': await pull(); break;
  case 'project': {
    const dir = rest.find(a => !a.startsWith('--'));
    if (!dir) { console.error('usage: hub project <folder> [--local] [--json]'); process.exit(1); }
    try {
      const r = await project(dir, { local: rest.includes('--local') });
      console.log(rest.includes('--json') ? JSON.stringify(r) : `${r.name}\n${r.steps.map(x => `  ${x}`).join('\n')}`);
    } catch (e) { console.error(e.message); process.exit(1); }
    break;
  }
  case 'graph': {
    const dir = rest[0] && path.resolve(rest[0]);
    if (!dir) { console.error('usage: hub graph <folder>'); process.exit(1); }
    console.log(graphOne(dir) ? `graph ready for ${dir}` : 'graphify not installed or failed'); scan();
    break;
  }
  case 'push': await push(rest); break;
  case 'serve': serve(); break;
  case 'app': await app(rest[0]); break;
  case 'hook-start': { // stdout lands in the session's context
    const f = path.join(H, 'failed');
    const s = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
    if (s.trim()) { console.log(`hub sync problems since last session:\n${s.trimEnd()}`); fs.appendFileSync(path.join(H, 'failed.seen'), s); fs.writeFileSync(f, ''); }
    if (!fs.existsSync(INDEX)) bg('scan');
    bg('pull');
    break;
  }
  case 'hook-touch': { // PostToolUse Edit|Write: remember which repo this session changed
    const j = stdinJSON(), f = j.tool_input?.file_path ?? j.tool_input?.notebook_path;
    const top = f && toplevel(path.dirname(f));
    if (top && j.session_id) fs.appendFileSync(path.join(H, 'touched', String(j.session_id).replace(/[^\w-]/g, '')), top + '\n');
    break;
  }
  case 'hook-stop': { // Stop (end of every turn): push repos this session touched, plus its cwd's repo
    const j = stdinJSON(), t = path.join(H, 'touched', String(j.session_id ?? '').replace(/[^\w-]/g, '') || 'none');
    const list = new Set(fs.existsSync(t) ? fs.readFileSync(t, 'utf8').split('\n').filter(Boolean) : []);
    const top = j.cwd && toplevel(j.cwd); if (top) list.add(top);
    fs.rmSync(t, { force: true });
    if (list.size) bg('push', ...list);
    break;
  }
  case 'backup': case 'restore':
    try { await (cmd === 'backup' ? backup : restore)(rest[0]); } catch (e) { console.error(e.message); process.exit(1); }
    break;
  case 'leetcode-history': { // for the practice folder's first turn (templates/leetcode/CLAUDE.md)
    const rows = leetcodeHistory(readThreads(), problemNames(fs.readFileSync(path.join(import.meta.dirname, 'templates', 'leetcode', 'progress.md'), 'utf8')));
    for (const r of rows) console.log([r.problem, today(new Date(r.at)), r.threads.join(' ')].join('\t'));
    if (!rows.length) console.log('No NeetCode 150 problems in the threads on this machine.');
    break;
  }
  case 'selftest': await selftest(); break;
  case 'doctor': await doctor(rest.includes('--json')); break;
  default:
    console.log(fs.readFileSync(SELF, 'utf8').split('\n').slice(1, 17).map(l => l.replace(/^\/\/ ?/, '')).join('\n'));
    process.exit(cmd ? 1 : 0);
}
