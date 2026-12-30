// Cross-platform process helpers for the hub server, CLI and profile launcher (Linux, macOS, Windows).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pushOnly, sameDir } from './lib.mjs';

export const WIN = process.platform === 'win32';
export const HOME = os.homedir();

// a git repo: .git is a file (worktrees, submodules) or a folder with a HEAD in it. An empty .git folder is not one
export const isRepo = dir => {
  const g = path.join(dir, '.git');
  try { return fs.statSync(g).isFile() || fs.existsSync(path.join(g, 'HEAD')); } catch { return false; } // none, or a folder we may not look into
};

// services and logon tasks start with a bare PATH; add the usual user tool dirs after whatever PATH says
export function widenPath() {
  const dirs = [path.join(HOME, '.local', 'bin'), path.join(HOME, '.n', 'bin'), path.join(HOME, '.local', 'node', 'bin'), path.dirname(process.execPath)];
  if (WIN) dirs.push(path.join(process.env.APPDATA ?? path.join(HOME, 'AppData', 'Roaming'), 'npm'), 'C:\\Program Files\\Tailscale', 'C:\\Program Files\\Git\\cmd');
  const cur = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const d of dirs) if (!cur.includes(d)) cur.push(d);
  process.env.PATH = cur.join(path.delimiter);
}

// first match on PATH; on Windows only real executables (PATHEXT), never a bash script called `hub` or `claude`
export function which(name, PATH = process.env.PATH) {
  const exts = WIN ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').toLowerCase().split(';').filter(Boolean) : [''];
  for (const d of (PATH ?? '').split(path.delimiter)) {
    if (!d) continue;
    for (const e of exts) {
      const f = path.join(d, name + e);
      try { if (!fs.statSync(f).isFile()) continue; if (!WIN) fs.accessSync(f, fs.constants.X_OK); return f; } catch {}
    }
  }
  return null;
}

// What to spawn for a command: { cmd, pre } so spawn(cmd, [...pre, ...args]) works without a shell.
// Windows can't spawn npm's .cmd shims without one (and cmd.exe would mangle quoted args like -c key="v"),
// so run the JS file the shim points at with this node instead.
export function command(name) {
  const f = which(name);
  if (!f) return null;
  if (WIN && /\.(cmd|bat)$/i.test(f)) {
    const js = parseShim(fs.readFileSync(f, 'utf8'), path.dirname(f));
    return js ? { cmd: process.execPath, pre: [js] } : { cmd: f, pre: [], shell: true };
  }
  return { cmd: f, pre: [] };
}
// npm's shims run `"%dp0%\node_modules\pkg\bin\x.js" %*` (older ones `%~dp0\`)
export function parseShim(text, dir) {
  const m = text.match(/"%~?dp0%?\\([^"]+?\.(?:js|cjs|mjs))"/i);
  return m ? path.join(dir, ...m[1].split('\\')) : null;
}

// agent turns: their own process group on Unix (so the whole tree can be stopped), no console window on Windows
export const childOpts = { detached: !WIN, windowsHide: true };

// stop a process and everything it started
export function killTree(child) {
  if (!child?.pid) return;
  if (WIN) { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {}); return; }
  try { process.kill(-child.pid, 'SIGTERM'); } catch {}
  setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, 5000).unref();
}
export function killPid(pid) {
  if (!pid) return;
  if (WIN) spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
  else try { process.kill(pid, 'SIGTERM'); } catch {}
}
// write to a temp file, then rename it over the real one, so a crash never leaves half a file. Windows refuses that rename
// while another program has the file open (Python's open() does): write it in place then, rather than throw and lose the save
export function writeJSON(f, v, mode = 0o644) {
  const t = `${f}.${process.pid}.tmp`, s = JSON.stringify(v, null, 1);
  fs.writeFileSync(t, s, { mode });
  try { fs.renameSync(t, f); } catch (e) {
    try { if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; fs.writeFileSync(f, s, { mode }); } finally { fs.rmSync(t, { force: true }); }
  }
}
// one git job at a time on this machine (hub push, the app's Merge now): a directory, atomic everywhere. Left behind by a
// process that died: taken over at once when its pid is gone, else after 10 minutes
export async function locked(lock, f, until = Infinity) { // until: when to stop waiting for it and throw
  const pid = path.join(lock, 'pid');
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let owner = null; try { owner = Number(fs.readFileSync(pid, 'utf8')); } catch {}
      try { if ((owner && !alive(owner)) || Date.now() - fs.statSync(lock).mtimeMs > 600_000) { fs.rmSync(lock, { recursive: true, force: true }); continue; } } catch {}
      if (Date.now() >= until) throw new Error('another sync was still running');
      await new Promise(r => setTimeout(r, 500));
    }
  }
  try { fs.writeFileSync(pid, String(process.pid)); return await f(); } finally { fs.rmSync(lock, { recursive: true, force: true }); }
}
// The branch checked out in dir when GitHub has never had it and `hub push` may put it there, else null. hub push, the change card and
// the Projects row all ask this, so they agree. git(args) → its trimmed output, null when it fails; listed: the paths in projects.tsv.
// Never a linked worktree (.git is a file there: night work) or night/*, the hub's public repo, or the home folder.
export async function neverPushed(dir, git, listed, hub) {
  const real = p => { try { return fs.realpathSync.native(p); } catch { return p; } }, is = p => sameDir(real(p), real(dir));
  if (is(HOME) || is(hub) || !listed.some(is) || !fs.statSync(path.join(dir, '.git'), { throwIfNoEntry: false })?.isDirectory()) return null;
  const branch = (await git(['--git-dir=.git', 'symbolic-ref', '-q', 'HEAD']))?.replace('refs/heads/', ''); // --git-dir: with a damaged .git, git would answer for a repo further up
  if (!branch || branch.startsWith('night/') || !pushOnly().test(await git(['remote', 'get-url', 'origin']) ?? '')) return null;
  // set once it was pushed: with no copy on GitHub now, someone merged and deleted it there, so it stays gone
  return (await git(['config', '--default', '', '--get', `branch.${branch}.merge`])) === '' ? branch : null;
}
export const alive = pid => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// run a node script in the background, outliving us (hooks return at once; the work carries on)
export function background(args, log, opts = {}) {
  const out = log ? fs.openSync(log, 'a') : 'ignore';
  const c = spawn(process.execPath, args, { detached: true, windowsHide: true, stdio: ['ignore', out, out], ...opts });
  c.unref();
  return c;
}

// WSL: tell agents where the owner's Windows files are and how to reach drives that aren't under /mnt (a USB stick).
// '' elsewhere. Checks /proc/version too: the hub runs as a systemd user service, which has no WSL_DISTRO_NAME.
const execFileP = promisify(execFile);
// a systemd unit can cut PATH at the first space ("/mnt/c/Program Files"), so powershell.exe may not be found by name
const POWERSHELL = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
const wslIO = {
  isWsl: () => { if (process.env.WSL_DISTRO_NAME) return true; try { return /microsoft/i.test(fs.readFileSync('/proc/version', 'utf8')); } catch { return false; } },
  powershell: () => which('powershell.exe') ? 'powershell.exe' : POWERSHELL,
  // the Windows profile folder as a Linux path, e.g. /mnt/c/Users/Ann
  winHome: ps => winFolder('USERPROFILE', ps),
};
// a Windows folder from its environment variable, as a Linux path (WSL only)
export async function winFolder(name, ps = wslIO.powershell(), timeout = 5000) {
  const win = (await execFileP(ps, ['-NoProfile', '-Command', `$env:${name}`], { timeout })).stdout.trim();
  if (!win) throw new Error(`no ${name}`);
  return (await execFileP('wslpath', ['-u', win], { timeout })).stdout.trim();
}
let wslCache;
export const wslNote = () => wslCache ??= wslNoteFrom(wslIO);
export async function wslNoteFrom(io) {
  if (!io.isWsl()) return '';
  const ps = io.powershell();
  const home = await io.winHome(ps).catch(() => '');
  return `This machine is WSL (Linux) on the owner's Windows PC${home ? `; their Windows folders (Desktop, Downloads, Documents) are in ${home}` : ''}. `
    + 'Fixed drives are under /mnt/<drive letter>, e.g. /mnt/c. '
    + `A USB stick or other drive that isn't under /mnt is still reachable without sudo or mounting: list drives with \`${ps} -NoProfile -Command "Get-Volume"\` `
    + `and read or copy files the same way, for example \`${ps} -NoProfile -Command 'Copy-Item "E:\\file.pdf" "$env:USERPROFILE\\Downloads"'\`.`;
}

// What keeps this machine from sleeping while it runs (the screen may still turn off): { cmd, args, label } or null.
// Each waits on its stdin, so it ends with the hub even when the hub dies without stopping it.
// Windows: SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) holds until that powershell exits.
const AWAKE_PS = `$t = Add-Type -Name P -Namespace HubAwake -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'; [void]$t::SetThreadExecutionState([uint32]2147483649); [void][Console]::In.ReadToEnd()`;
export const isWsl = () => wslIO.isWsl();
export function awakeHelper(pid = process.pid) {
  if (WIN || isWsl()) {
    const ps = WIN ? which('powershell.exe') : wslIO.powershell();
    return ps && (ps === 'powershell.exe' || fs.existsSync(ps)) ? { cmd: ps, args: ['-NoProfile', '-Command', AWAKE_PS], label: 'Windows' } : null;
  }
  if (process.platform === 'darwin') return which('caffeinate') ? { cmd: 'caffeinate', args: ['-i', '-w', String(pid)], label: 'caffeinate' } : null;
  return which('systemd-inhibit') ? { cmd: 'systemd-inhibit', args: ['--what=idle:sleep', '--who=Hub', '--why=Night shift', '--mode=block', 'cat'], label: 'systemd-inhibit' } : null;
}
// the lid setting as powercfg prints it (/qh: /q hides LIDACTION on some power plans), or '' when it can't be read
export async function powercfgLid() {
  const args = ['/qh', 'SCHEME_CURRENT', 'SUB_BUTTONS', 'LIDACTION'];
  const [cmd, a] = WIN ? ['powercfg', args] : [wslIO.powershell(), ['-NoProfile', '-Command', `powercfg ${args.join(' ')}`]];
  return (await execFileP(cmd, a, { timeout: 15000, windowsHide: true })).stdout;
}
