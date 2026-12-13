#!/usr/bin/env node
// Hub agent, one per device. Serves the Hub PWA and a JSON API, runs agent turns (Claude personal → Claude school → Codex)
// and talks to the other hub devices on the tailnet. Only the tailnet owner gets in (tailscale whois / serve headers).
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import webpush from 'web-push';
import * as lib from './lib.mjs';
import { WIN, command, widenPath, childOpts, killTree, alive, background } from './platform.mjs';
import { prepareProfile } from './claude-profile.mjs';

const execFileP = promisify(execFile);
// windowsHide: the hub runs without a console on Windows, so every git/tailscale call would otherwise flash a cmd window
const run = (cmd, args, opts = {}) => execFileP(cmd, args, { windowsHide: true, ...opts });
const HOME = os.homedir();
const PORT = Number(process.env.HUB_PORT || 7787);
const STATE = process.env.HUB_STATE || path.join(HOME, '.claude/hub');
const THREADS = path.join(STATE, 'threads');
const HUB_DIR = process.env.HUB_DIR || path.resolve(import.meta.dirname, '..');
const PUBLIC = path.join(import.meta.dirname, 'public');
const PERMISSION_MODE = process.env.HUB_PERMISSION_MODE || 'auto';
const TURN_TIMEOUT = Number(process.env.HUB_TURN_TIMEOUT_MIN || 120) * 60_000;
const VERSION = 2; // 2: shared push subscriptions (no relay between v2 hubs), /api/all/*
const UPLOADS = path.join(STATE, 'uploads');
const APPROVAL_TOKEN = crypto.randomBytes(24).toString('hex'); // lets mcp.mjs, spawned by our own agent turns, reach /api/approvals and /api/attach
const MCP = path.join(import.meta.dirname, 'mcp.mjs');
// HUB_URL: this process's own private port (turnPort, below), not the shared 7787: a leftover hub holding 7787 has another
// token, so approvals and attachments would be refused as "Not a hub turn"
let turnPort = 0; // set once turnServer is listening
const hubEnv = (t, turn, tools) => ({ HUB_URL: `http://127.0.0.1:${turnPort || PORT}`, HUB_TOKEN: APPROVAL_TOKEN, HUB_THREAD: t.id, HUB_TURN: turn.id, HUB_TOOLS: tools });
// manual skill routing: this overrides the global "load stack-router first" instruction for the thread
const MANUAL_SKILLS = 'Skill routing is manual in this conversation: do not load stack-router or any other skill on your own, even where CLAUDE.md or a hook says to. Use a skill only when the user invokes it by name (for example /impeccable) or explicitly asks for it.';
// what every agent should know about where its user is
// slash commands: Claude reports the full list at the start of every turn; until it has, the skills folder stands in
const SKILLS = path.join(HOME, '.claude', 'skills');
const COMMANDS = path.join(STATE, 'commands.json');
let cmdCache = (() => { try { return JSON.parse(fs.readFileSync(COMMANDS, 'utf8')); } catch { return null; } })();
const descs = new Map();
const hasSkill = n => /^[\w.-]+$/.test(n) && fs.existsSync(path.join(SKILLS, n, 'SKILL.md'));
function describeSkill(n) {
  if (!descs.has(n)) { let d = null; try { if (hasSkill(n)) d = lib.skillDescription(fs.readFileSync(path.join(SKILLS, n, 'SKILL.md'), 'utf8')); } catch {} descs.set(n, d); }
  return descs.get(n);
}
function noteCommands(slash, skills) {
  if (JSON.stringify(cmdCache) === JSON.stringify({ slash, skills })) return;
  cmdCache = { slash, skills };
  fs.promises.writeFile(COMMANDS, JSON.stringify(cmdCache)).catch(() => {});
}
function commands() {
  if (cmdCache) return lib.commandMenu(cmdCache.slash, cmdCache.skills, describeSkill);
  let dirs = []; try { dirs = fs.readdirSync(SKILLS).filter(hasSkill); } catch {}
  return lib.commandMenu([...Object.keys(lib.BUILTINS), ...dirs], dirs, describeSkill);
}
const HUB_NOTE = 'You are running inside the Hub app: the user reads this conversation on their phone or another computer and cannot see this machine\'s disk. When you make or find a file they should look at (a report, chart, screenshot, PDF, CSV, log, or a file you changed), attach it with the hub attach_file tool instead of pasting its contents.';
// file explorer: what can be shown in the app, and what counts as a secret (needs a deliberate Reveal)
const VIEW_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml', pdf: 'application/pdf' };
const SECRET_FILE = /([\\/]\.ssh[\\/])|([\\/](\.env(\..*)?|.*\.pem|.*\.key|id_(rsa|ed25519|ecdsa)[^\\/]*|credentials\.json|\.credentials\.json|auth\.json|\.netrc|\.npmrc|\.pypirc)$)/i;
const TEXT_CAP = 1_000_000;
const IMG = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const HUB_CLI = path.join(import.meta.dirname, 'cli.mjs');
widenPath(); // systemd and Windows logon tasks start us with a bare PATH
fs.mkdirSync(path.join(THREADS, 'archive'), { recursive: true });
// our own log and pid, so `hub app logs` and `hub app stop` work without systemd (Windows, macOS, WSL)
const LOGF = path.join(STATE, 'agent.log');
try { if (fs.statSync(LOGF).size > 5_000_000) fs.renameSync(LOGF, `${LOGF}.1`); } catch {}
fs.writeFileSync(path.join(STATE, 'agent.pid'), String(process.pid));

// ---------- small helpers ----------
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJSON = (f, v, mode = 0o644) => { const t = `${f}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(v, null, 1), { mode }); fs.renameSync(t, f); };
const log = (...a) => {
  const line = [new Date().toISOString(), ...a.map(x => (x instanceof Error ? x.stack : typeof x === 'string' ? x : JSON.stringify(x)))].join(' ');
  console.log(line);
  fs.appendFile(LOGF, line + '\n', () => {});
};
class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

function getJSON(url, timeout = 2500, { method = 'GET', body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, timeout, headers: { 'content-type': 'application/json' } }, res => {
      let s = ''; res.setEncoding('utf8'); res.on('data', c => (s += c));
      res.on('end', () => (res.statusCode < 300 ? resolve(s ? JSON.parse(s) : null) : reject(new Error(`${res.statusCode}`))));
    });
    req.on('timeout', () => req.destroy(new Error('timeout'))); req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

// ---------- tailscale identity ----------
let me = { id: os.hostname().toLowerCase(), ips: [], dns: null, login: null, os: process.platform, ts: false, tagged: false };
const OWNERF = path.join(STATE, 'owner.json');
const tsStatus = async () => JSON.parse((await run('tailscale', ['status', '--json'], { timeout: 5000 })).stdout);
const idOf = node => (node.DNSName || node.HostName || '').split('.')[0].toLowerCase();
async function loadSelf() {
  try {
    const s = await tsStatus();
    const o = lib.ownerOf(s, readJSON(OWNERF, {}).login, process.env.HUB_OWNER);
    if (o.learned) writeJSON(OWNERF, { login: o.learned });
    if (o.tagged && !o.owner) log(`tagged ${s.Self.Tags.join(', ')} with no owner on record: only this computer can use the hub. Write {"login": "<your tailnet login>"} to ${OWNERF}.`);
    me = { id: idOf(s.Self), ips: s.Self.TailscaleIPs ?? [], dns: s.Self.DNSName?.replace(/\.$/, '') || null, login: o.owner, os: s.Self.OS, ts: true, tagged: o.tagged };
  } catch { /* tailscale down: loopback-only until it comes up */ }
}
const whoisCache = new Map();
async function whois(ip) {
  const c = whoisCache.get(ip);
  if (c && Date.now() - c.t < 300_000) return c.who;
  let who = null;
  try { const w = JSON.parse((await run('tailscale', ['whois', '--json', ip], { timeout: 4000 })).stdout); who = { login: w.UserProfile?.LoginName ?? null, tags: w.Node?.Tags ?? [] }; } catch {}
  whoisCache.set(ip, { who, t: Date.now() });
  return who;
}
const loopback = req => /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress || '');
// browsers come in through tailscale serve or localhost (and reach other hubs only through proxy(), which marks them)
const fromPeer = req => !loopback(req) && !req.headers['x-hub-via'];
// Who may drive agents on this machine: the tailnet owner only.
async function authorized(req) {
  const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (ip === '127.0.0.1' || ip === '::1') {
    // via `tailscale serve`: it stamps the tailnet login. Funnel (public) traffic carries none and is refused.
    if (!me.ts) return true; // no tailscale at all: local use only
    // a browser on this machine (http://localhost:7787). tailscale serve keeps the *.ts.net Host, so proxied and
    // Funnel traffic never looks like this, and a DNS-rebinding page carries its own Host. HUB_LOCAL=0 turns it off.
    if (process.env.HUB_LOCAL !== '0' && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? '')) return true;
    return !!me.login && req.headers['tailscale-user-login'] === me.login; // tailscale serve, this machine's name or the shared svc:hub
  }
  return lib.trustedPeer(me.login, await whois(ip)); // a peer hub, straight over the tailnet
}

// ---------- providers & accounts ----------
const ACCOUNTS = path.join(STATE, 'accounts.json');
let accounts = readJSON(ACCOUNTS, {});
let providerState = {}; // p -> { installed, loggedIn }
// ---------- the accounts on this machine: any number ----------
// Claude: every ~/.claude-<name> profile (claude-personal, claude-school, … via claude-profile.mjs).
// Codex: ~/.codex, plus ~/.codex-<name> (run with CODEX_HOME). Order: ~/.claude/hub/accounts.order (one id per line)
// when present, else Claude accounts by name, then Codex ones. Colours come from per-family palettes, so the first
// two Claude accounts stay amber and violet and the first Codex account stays teal however many are added.
const PALETTE = { claude: ['#eda64a', '#a995ff', '#ff7aa8', '#5fc8ff', '#b8dc4a', '#ff9f6b', '#e0a3ff'], codex: ['#43cdb6', '#7fe3a0', '#5ab0ff', '#ffd36b'] };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
let ACCTS = [];
function discoverAccounts() {
  const names = fs.readdirSync(HOME, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
  const used = d => ['.claude.json', '.credentials.json', 'projects'].some(f => fs.existsSync(path.join(HOME, d, f))); // a profile that has been used
  const ids = [
    ...names.filter(n => /^\.claude-[\w.-]+$/.test(n) && used(n)).map(n => n.slice('.claude-'.length)).sort(),
    ...(names.includes('.codex') ? ['codex'] : []), ...names.filter(n => /^\.codex-[\w.-]+$/.test(n)).map(n => `codex-${n.slice('.codex-'.length)}`).sort(),
  ];
  let order = []; try { order = fs.readFileSync(path.join(STATE, 'accounts.order'), 'utf8').split(/\s+/).filter(Boolean); } catch {}
  ids.sort((a, b) => ((order.indexOf(a) + 1 || 1e3) - (order.indexOf(b) + 1 || 1e3)) || (lib.familyOf(a) === lib.familyOf(b) ? 0 : lib.familyOf(a) === 'claude' ? -1 : 1));
  const seen = { claude: 0, codex: 0 };
  ACCTS = ids.map(id => {
    const family = lib.familyOf(id), name = family === 'codex' ? id.slice('codex-'.length) : id;
    const plain = family === 'codex' && id === 'codex';
    return { id, family, label: plain ? 'Codex' : family === 'codex' ? `Codex ${cap(name)}` : `Claude ${name}`, short: plain ? 'Codex' : cap(name),
      color: PALETTE[family][seen[family]++ % PALETTE[family].length], home: path.join(HOME, family === 'codex' ? (plain ? '.codex' : `.codex-${name}`) : `.claude-${id}`) };
  });
}
const acct = p => ACCTS.find(a => a.id === p);
const labelOf = p => acct(p)?.label ?? p;
const accountIds = () => ACCTS.map(a => a.id);
const saveAccounts = () => writeJSON(ACCOUNTS, accounts);
function effectiveAccounts(now = Date.now()) {
  const out = {};
  for (const p of accountIds()) {
    const a = { ...(accounts[p] ?? {}) };
    if (lib.familyOf(p) === 'codex') { const c = codexUsage(p); if (c && !(a.seenAt > c.seenAt)) Object.assign(a, c); }
    if (a.resetsAt && a.resetsAt < now) a.utilization = 0; // window rolled over since we last saw it
    if (a.limitedUntil && a.limitedUntil < now) delete a.limitedUntil;
    out[p] = { ...a, ...providerState[p] };
  }
  return out;
}
const ready = () => accountIds().filter(p => providerState[p]?.installed && providerState[p]?.loggedIn);
async function checkProviders() {
  discoverAccounts();
  const claude = command('claude'), codex = command('codex');
  const state = {};
  await Promise.all(ACCTS.map(async a => {
    let loggedIn = false;
    if (a.family === 'claude' && claude) {
      try { loggedIn = !!JSON.parse((await run(claude.cmd, [...claude.pre, 'auth', 'status'], { env: { ...process.env, CLAUDE_CONFIG_DIR: a.home }, shell: claude.shell, windowsHide: true, timeout: 20_000 })).stdout).loggedIn; } catch {}
    }
    if (a.family === 'codex' && codex) {
      try { await run(codex.cmd, [...codex.pre, 'login', 'status'], { env: { ...process.env, CODEX_HOME: a.home }, shell: codex.shell, windowsHide: true, timeout: 20_000 }); loggedIn = true; } catch {}
    }
    state[a.id] = { installed: !!(a.family === 'claude' ? claude : codex), loggedIn };
  }));
  providerState = state;
}
// Codex's own model list (visible ones, in its order), for the model picker when a Codex account is chosen
function codexModels() {
  try {
    return JSON.parse(fs.readFileSync(path.join(acct('codex')?.home ?? path.join(HOME, '.codex'), 'models_cache.json'), 'utf8')).models
      .filter(m => m.visibility !== 'hide').sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99)).map(m => ({ id: m.slug, label: m.display_name ?? m.slug }));
  } catch { return []; }
}
// Codex usage: the latest snapshot in its newest session log (hub turns and plain `codex` runs alike), re-read at most every 15s
const codexSeen = {};
function codexUsage(p) {
  const memo = codexSeen[p];
  if (memo && Date.now() - memo.at < 15_000) return memo.val;
  let val = null;
  try {
    const newest = d => fs.readdirSync(d).sort().reverse().map(n => path.join(d, n));
    const days = newest(path.join(acct(p).home, 'sessions')).flatMap(newest).flatMap(newest).slice(0, 3);
    const files = days.flatMap(d => newest(d).filter(f => f.endsWith('.jsonl'))).map(f => ({ f, t: fs.statSync(f).mtimeMs })).sort((a, b) => b.t - a.t);
    for (const { f, t } of files.slice(0, 5)) { // the newest log may have none yet (a turn that failed at once)
      const fd = fs.openSync(f, 'r'), size = fs.fstatSync(fd).size, len = Math.min(size, 512 * 1024), buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len); fs.closeSync(fd);
      const c = lib.codexLimits(buf.toString('utf8'));
      if (c) { val = { ...c, seenAt: t }; break; }
    }
  } catch {}
  codexSeen[p] = { at: Date.now(), val };
  return val;
}
function noteUsage(p, ev) {
  const a = (accounts[p] ??= {});
  if (ev.utilization != null) a.utilization = ev.utilization;
  if (ev.resetsAt) a.resetsAt = ev.resetsAt;
  a.status = ev.status; a.seenAt = Date.now();
  if (ev.status === 'rejected') a.limitedUntil = ev.resetsAt ?? Date.now() + 3_600_000;
  saveAccounts();
}
function markLimited(p, until) {
  const a = (accounts[p] ??= {});
  a.limitedUntil = until; a.status = 'rejected'; a.seenAt = Date.now();
  saveAccounts();
}
// Live plan usage straight from each provider, every minute: turns and logs on one machine only see that machine's runs,
// so another device (or a plain `claude`/`codex` run) left the numbers stale. Where the local login can't be asked
// (expired token, macOS keychain), the newest reading any other hub on the tailnet has wins instead.
const USAGE_API = {
  claude: home => { const t = readJSON(path.join(home, '.credentials.json'), {}).claudeAiOauth?.accessToken;
    return t && ['https://api.anthropic.com/api/oauth/usage', { authorization: `Bearer ${t}`, 'anthropic-beta': 'oauth-2025-04-20' }]; },
  codex: home => { const t = readJSON(path.join(home, 'auth.json'), {}).tokens;
    return t?.access_token && ['https://chatgpt.com/backend-api/wham/usage', { authorization: `Bearer ${t.access_token}`, 'chatgpt-account-id': t.account_id ?? '' }]; },
};
async function pollUsage() {
  const peers = (await devices().catch(() => [])).filter(d => !d.self && d.info);
  await Promise.all(ACCTS.map(async a => {
    try {
      const [url, headers] = USAGE_API[a.family](a.home) || [];
      const r = url && await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
      const u = r?.ok && lib.apiUsage(a.family, await r.json());
      if (u) { accounts[a.id] = { ...u, seenAt: Date.now() }; return; } // the provider's word replaces any limit a turn guessed
    } catch {}
    for (const d of peers) {
      const { utilization, resetsAt, status, limitedUntil, seenAt } = d.info.accounts?.[a.id] ?? {};
      if (seenAt > (accounts[a.id]?.seenAt ?? 0)) accounts[a.id] = { utilization, resetsAt, status, limitedUntil, seenAt };
    }
  }));
  saveAccounts();
}
// reset times always name their timezone: the phone reading them may be somewhere else ("7:50 AM EST")
const clock = ms => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });

// ---------- threads ----------
const threads = new Map();
for (const f of fs.readdirSync(THREADS)) {
  if (!f.endsWith('.json')) continue;
  const t = readJSON(path.join(THREADS, f), null);
  if (!t) continue;
  if (t.status === 'running') { // the agent died mid-turn; say so instead of pretending
    t.status = 'idle';
    for (const turn of t.turns) if (turn.status === 'running') { turn.status = 'interrupted'; turn.endedAt = Date.now(); }
  }
  threads.set(t.id, t);
}
const saveTimers = new Map();
function saveThread(t, now = false) {
  t.updatedAt = Date.now();
  clearTimeout(saveTimers.get(t.id));
  const w = () => writeJSON(path.join(THREADS, `${t.id}.json`), t);
  if (now) w(); else saveTimers.set(t.id, setTimeout(w, 300));
}
const summary = t => {
  const last = t.turns.at(-1);
  const lastText = [...t.turns].reverse().flatMap(x => (x.items ?? []).filter(i => i.kind === 'text')).at(0)?.text ?? '';
  // repo: clones of one remote on different machines group together in the app
  return { id: t.id, title: t.title, project: t.project, repo: lib.repoKey(t.project?.origin), auto: t.auto, status: t.status, provider: t.provider, providerChoice: t.providerChoice ?? null, model: t.model ?? null, effort: t.effort ?? null, mode: t.mode ?? null, routing: t.routing ?? null, codexModel: t.codexModel ?? null, queued: t.queue?.length ?? 0, waiting: (last?.items ?? []).filter(i => (i.kind === 'approval' || i.kind === 'question') && i.status === 'pending').length, updatedAt: t.updatedAt,
    createdAt: t.createdAt, lastStatus: last?.status ?? null, preview: lastText.slice(0, 160), turns: t.turns.length, serverNow: Date.now(),
    ...(t.status === 'running' && last?.role === 'assistant' ? { startedAt: last.startedAt } : {}) };
};
const threadSnapshot = t => ({ ...t, serverNow: Date.now() });
const asTranscript = turns => turns.map(t => t.role === 'user' ? { role: 'user', text: t.text }
  : { role: 'assistant', provider: t.provider, text: (t.items ?? []).filter(i => i.kind === 'text').map(i => i.text).join('\n\n') });

// live streams per thread
const watchers = new Map();
const statusWatchers = new Set();
function statusSnapshot() {
  const list = [...threads.values()].map(summary).sort((a, b) => b.updatedAt - a.updatedAt);
  const active = list.filter(t => t.status === 'running');
  return { threads: list, info: { now: Date.now(), running: active.length, threads: list.length, runningThreads: active,
    live: [...new Set(active.map(t => t.provider).filter(Boolean))], accounts: effectiveAccounts(),
    providers: ACCTS.map(({ id, family, label, short, color }) => ({ id, family, label, short, color })) } };
}
function publishStatus() {
  devCache.t = 0;
  if (statusWatchers.size) {
    const data = `data: ${JSON.stringify(statusSnapshot())}\n\n`;
    for (const res of statusWatchers) res.write(data);
  }
}
function eventStream(req, res, clients, snapshot) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  clients.add(res);
  res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
  const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
  res.on('close', () => { clearInterval(ping); clients.delete(res); });
}
function emit(id, ev) {
  for (const res of watchers.get(id) ?? []) res.write(`data: ${JSON.stringify(ev)}\n\n`);
  if (['snapshot', 'turn', 'queue'].includes(ev.type) || ['approval', 'question', 'seam'].includes(ev.item?.kind)) publishStatus();
}
function addItem(t, turn, item) { turn.items.push(item); saveThread(t); emit(t.id, { type: 'item', turnId: turn.id, item }); }
function patchItem(t, turn, item) { saveThread(t); emit(t.id, { type: 'patch', turnId: turn.id, index: turn.items.indexOf(item), item }); }
function setTurn(t, turn) { saveThread(t); emit(t.id, { type: 'turn', turn: { ...turn, items: undefined }, thread: summary(t) }); }

// ---------- projects ----------
function projects() {
  try {
    return fs.readFileSync(path.join(STATE, 'projects.tsv'), 'utf8').split('\n').filter(Boolean).map(l => {
      const [name, p, origin, graph] = l.split('\t');
      return { name, path: p, origin: origin === '-' ? null : origin, graph: graph && graph !== '-' ? graph : null };
    });
  } catch { return []; }
}


// ---------- running a turn ----------
const running = new Map(); // threadId -> { child, stopped }
let pushing = 0; // hub push runs after a turn; a self-restart waits for it (systemd would kill it mid-rebase)

function claudeResume(t, profile, cwd) {
  const s = t.sessions.claude;
  if (!s) return null;
  if (s.profile === profile) return s.id;
  // carry the session to the other account: same transcript file, same session id
  const src = path.join(HOME, `.claude-${s.profile}`, 'projects', lib.claudeSlug(cwd), `${s.id}.jsonl`);
  if (!fs.existsSync(src)) return null;
  const dir = path.join(HOME, `.claude-${profile}`, 'projects', lib.claudeSlug(cwd));
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(src, path.join(dir, `${s.id}.jsonl`));
  return s.id;
}

function runProvider(p, t, turn, prompt, cwd, resumeId, images = []) {
  const isClaude = lib.familyOf(p) === 'claude';
  let cmd, args, env = process.env, shell = false;
  if (isClaude) {
    // what claude-personal / claude-school do: link the shared config into the profile, then run claude in it
    const c = command('claude');
    if (!c) return Promise.resolve({ ok: false, limited: false, text: 'claude is not installed on this machine.' });
    cmd = c.cmd; shell = c.shell;
    // HUB_ROUTING=manual silences the stack-router UserPromptSubmit hook (claude/settings.json)
    env = { ...process.env, CLAUDE_CONFIG_DIR: prepareProfile(p), HUB_ROUTING: t.routing === 'manual' ? 'manual' : 'auto' };
    args = [...c.pre, '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', t.mode || PERMISSION_MODE];
    if (resumeId) args.push('--resume', resumeId);
    const model = t.model || process.env.HUB_CLAUDE_MODEL;
    if (model) args.push('--model', model);
    if (t.effort) args.push('--effort', t.effort);
    // permission prompts go to the phone and files can be attached to the chat (mcp.mjs); --mcp-config takes several values, so it goes last
    const hub = { command: process.execPath, args: [MCP], env: hubEnv(t, turn, 'approve,attach_file') };
    args.push('--append-system-prompt', t.routing === 'manual' ? `${HUB_NOTE}\n\n${MANUAL_SKILLS}` : HUB_NOTE, '--permission-prompt-tool', 'mcp__hub__approve', '--mcp-config', JSON.stringify({ mcpServers: { hub } }));
    env.MCP_TOOL_TIMEOUT = '3600000'; // a prompt may wait an hour for an answer
  } else {
    const c = command('codex');
    if (!c) return Promise.resolve({ ok: false, limited: false, text: 'codex is not installed on this machine.' });
    cmd = c.cmd; shell = c.shell;
    env = { ...process.env, CODEX_HOME: acct(p)?.home ?? path.join(HOME, '.codex') }; // each Codex account is its own CODEX_HOME
    const cfg = ['-c', `sandbox_mode="${lib.codexSandbox(t.mode || PERMISSION_MODE)}"`, '-c', 'approval_policy="never"', '-c', 'sandbox_workspace_write.network_access=true'];
    if (t.effort) cfg.push('-c', `model_reasoning_effort="${t.effort}"`);
    if (t.codexModel) cfg.push('-c', `model=${JSON.stringify(t.codexModel)}`);
    // the hub's attach_file tool, as a Codex MCP server (TOML values; JSON strings and arrays are valid TOML)
    const tomlEnv = Object.entries(hubEnv(t, turn, 'attach_file')).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(',');
    cfg.push('-c', `mcp_servers.hub.command=${JSON.stringify(process.execPath)}`, '-c', `mcp_servers.hub.args=${JSON.stringify([MCP])}`, '-c', `mcp_servers.hub.env={${tomlEnv}}`,
      '-c', 'mcp_servers.hub.default_tools_approval_mode="approve"'); // with approval_policy=never Codex refuses MCP tools that aren't pre-approved
    if (cwd === HUB_DIR) cfg.push('-c', `sandbox_workspace_write.writable_roots=[${JSON.stringify(HOME)}]`);
    const img = images.flatMap(f => ['--image', f]); // before --json: --image takes several values
    args = [...c.pre, ...(resumeId ? ['exec', 'resume', resumeId, ...img, '--json', '--skip-git-repo-check', ...cfg, '-'] : ['exec', ...img, '--json', '--skip-git-repo-check', ...cfg, '-'])];
  }
  return new Promise(resolve => {
    const child = spawn(cmd, args, { cwd, env, shell, ...childOpts, stdio: ['pipe', 'pipe', 'pipe'] });
    const job = running.get(t.id); if (job) job.child = child;
    child.stdin.on('error', () => {}); child.stdin.end(prompt);
    let final = null, limited = false, errText = '', stderr = '', sessionId = null;
    const timer = setTimeout(() => { errText = `Stopped after ${TURN_TIMEOUT / 60_000} minutes`; killTree(child); }, TURN_TIMEOUT);
    readline.createInterface({ input: child.stdout }).on('line', line => {
      for (const ev of (isClaude ? lib.parseClaude : lib.parseCodex)(line)) {
        if (ev.kind === 'session') {
          sessionId = ev.id;
          if (isClaude) t.sessions.claude = { id: ev.id, profile: p, seen: t.sessions.claude?.seen ?? 0 };
          if (isClaude && Array.isArray(ev.commands)) noteCommands(ev.commands, ev.skills ?? []);
          else t.sessions.codex = { id: ev.id, seen: t.sessions.codex?.account === p ? t.sessions.codex.seen ?? 0 : 0, account: p };
          saveThread(t);
        } else if (ev.kind === 'text') addItem(t, turn, { kind: 'text', text: ev.text });
        else if (ev.kind === 'tool') addItem(t, turn, { kind: 'tool', id: ev.id, name: ev.name, detail: ev.detail, view: ev.view ?? undefined });
        else if (ev.kind === 'toolResult') {
          const i = turn.items.findIndex(x => x.kind === 'tool' && x.id === ev.id);
          if (i < 0) { if (ev.tool) addItem(t, turn, { ...ev.tool, output: ev.output, failed: ev.failed || undefined }); }
          else { Object.assign(turn.items[i], { output: ev.output, failed: ev.failed || undefined }); patchItem(t, turn, turn.items[i]); }
        }
        else if (ev.kind === 'delta') emit(t.id, { type: 'delta', turnId: turn.id, text: ev.text });
        else if (ev.kind === 'usage') { noteUsage(p, ev); if (ev.status === 'rejected') limited = true; }
        else if (ev.kind === 'result') final = ev;
        else if (ev.kind === 'error') { errText = ev.text; if (ev.limited) limited = true; }
      }
    });
    child.stderr.on('data', c => (stderr = (stderr + c).slice(-4000)));
    child.on('error', e => (errText = e.message));
    child.on('close', code => {
      clearTimeout(timer);
      const text = final?.text ?? errText ?? '';
      const ok = final ? final.ok : code === 0 && !errText;
      limited ||= !!final?.limited || (!ok && lib.LIMIT_RE.test(`${text}\n${stderr}`));
      resolve({ ok, limited, text: ok ? text : (text || stderr.trim().split('\n').slice(-3).join('\n') || `exited with code ${code}`), sessionId,
        noSession: !ok && /no conversation found|session not found/i.test(`${text}\n${stderr}`) });
    });
  });
}

function seamReason(prev, next, prevLimited, forced) {
  const a = effectiveAccounts()[prev] ?? {};
  if (prevLimited) return `${labelOf(prev)} hit its limit${a.limitedUntil ? ` · back ${clock(a.limitedUntil)}` : ''}`;
  if (forced) return 'picked by you';
  if (a.limitedUntil) return `${labelOf(prev)} is out until ${clock(a.limitedUntil)}`;
  if ((a.utilization ?? 0) >= 0.9) return `${labelOf(prev)} at ${Math.round(a.utilization * 100)}% of its 5-hour window`;
  if (lib.familyOf(prev) === 'codex' && lib.familyOf(next) === 'claude') return 'Claude has room again';
  return `${labelOf(next)} has more room`;
}

// the same repo can live on several machines: start every turn from what the others pushed
async function catchUp(t, turn, cwd) {
  try { await run('git', ['-C', cwd, 'rev-parse', '-q', '--verify', '@{u}'], { timeout: 5000 }); } catch { return; } // no upstream: local only
  try { await run('git', ['-C', cwd, 'pull', '--ff-only', '-q'], { timeout: 60_000 }); }
  catch (e) { addItem(t, turn, { kind: 'note', text: `Couldn’t update from the remote first (${String(e.stderr || e.message).trim().split('\n')[0]}), so this works on ${me.id}’s copy. The push after the turn reconciles them.` }); }
}
async function runTurn(t, turn, force) {
  const job = running.get(t.id);
  const cwd = t.project?.path ?? HUB_DIR;
  const transcript = asTranscript(t.turns.slice(0, -2)); // everything before this exchange
  const userTurn = t.turns.at(-2);
  const images = (userTurn.images ?? []).map(n => path.join(UPLOADS, t.id, n));
  const files = (userTurn.files ?? []).map(f => path.join(UPLOADS, t.id, f.id, f.name));
  // Claude opens attachments with its Read tool (images, PDFs, text); Codex gets images as --image and file paths in the text
  const fileNote = files.length ? `\n\n[Attached ${files.length === 1 ? 'file' : 'files'}: ${files.join(', ')}]` : '';
  const claudeText = userTurn.text + (images.length ? `\n\n[Attached ${images.length === 1 ? 'image' : 'images'}: open with the Read tool: ${images.join(', ')}]` : '') + fileNote;
  const intro = t.rewound ? lib.REWOUND : t.forked ? lib.FORKED : undefined;
  const tried = [];
  let prevLimited = false;
  for (;;) {
    const p = lib.pickProvider(effectiveAccounts(), Date.now(), { installed: ready(), exclude: tried, prefer: t.providerChoice || t.provider, force: tried.length ? undefined : (force || t.providerChoice) });
    if (!p) {
      const backs = accountIds().map(x => effectiveAccounts()[x]?.limitedUntil).filter(Boolean);
      turn.status = 'failed';
      addItem(t, turn, { kind: 'note', tone: 'error', text: ready().length
        ? `Every account is out right now.${backs.length ? ` First one back at ${clock(Math.min(...backs))}.` : ''}`
        : 'No agent account is logged in on this device. Run claude-personal, claude-school or codex login here once.' });
      return;
    }
    if (t.provider && p !== t.provider) addItem(t, turn, { kind: 'seam', from: t.provider, to: p, reason: seamReason(t.provider, p, prevLimited, !tried.length && force === p),
      until: effectiveAccounts()[t.provider]?.limitedUntil ?? undefined }); // the app counts down to it
    turn.provider = p; t.provider = p; setTurn(t, turn);

    if (!baseUntracked.has(turn.id)) {
      if (!turn.base) await catchUp(t, turn, cwd);
      turn.base ??= await gitHead(cwd);
      baseUntracked.set(turn.id, new Set(turn.base ? await untracked(cwd) : []));
    }
    if (job.stopped) { turn.status = 'stopped'; return; }

    const family = lib.familyOf(p);
    // a Codex session lives in its account's CODEX_HOME: another Codex account starts fresh with the transcript
    let resumeId = family === 'claude' ? claudeResume(t, p, cwd) : (t.sessions.codex?.account ?? 'codex') === p ? t.sessions.codex?.id ?? null : null;
    const seen = resumeId ? t.sessions[family]?.seen ?? 0 : 0;
    // work this turn already did on an account that ran out, so the next one doesn't start over
    const partial = turn.items.filter(i => i.kind === 'text').map(i => i.text).join('\n\n');
    // (a resumed Claude session already holds its own partial work in the copied transcript)
    const carry = lib.contextFor(transcript, seen, intro) + (partial && (family === 'codex' || !resumeId)
      ? `[The previous assistant was cut off by a usage limit partway through this request. Its progress:]\n${partial}\n\n` : '');
    // Claude gets the stack-router nudge from its UserPromptSubmit hook; Codex has no Claude hooks, so it rides along here
    const hint = family !== 'codex' ? '' : (cwd === HUB_DIR ? '[You are in the hub repo. Projects on this machine: ~/.claude/hub/projects.tsv; `hub find <word>` looks one up.]\n' : '')
      + (t.routing === 'manual' ? `[${MANUAL_SKILLS}]\n` : '[Before acting on a coding, UI, debugging or prose task, read ~/.claude/skills/stack-router/SKILL.md and follow its routing: each skill it names is at ~/.claude/skills/<name>/SKILL.md.]\n')
      + `[${HUB_NOTE}]\n\n`;
    const userText = family === 'codex' ? lib.codexCommand(userTurn.text, hasSkill) + fileNote : claudeText;
    const slash = family !== 'codex' && userTurn.text.startsWith('/'); // a command only runs as the first thing in the prompt
    const imgs = family === 'codex' ? images : [];
    let res = await runProvider(p, t, turn, slash ? userText + (carry ? `\n\n${carry}` : '') : hint + carry + userText, cwd, resumeId, imgs);
    if (res.noSession && resumeId) { // transcript file went missing: start a fresh session with the whole history
      t.sessions[family] = null;
      res = await runProvider(p, t, turn, hint + lib.contextFor(transcript, 0, intro) + userText, cwd, null, imgs);
    }
    if (job.stopped) { if (t.sessions[family]) t.sessions[family].seen = t.turns.length; turn.status = 'stopped'; return; } // the session saw this request even if cut short
    if (res.limited) {
      const known = effectiveAccounts()[p]?.resetsAt;
      markLimited(p, lib.limitResetFrom(res.text, Date.now()) ?? (known > Date.now() ? known : Date.now() + 3_600_000));
      tried.push(p); prevLimited = true;
      continue;
    }
    if (t.sessions[family]) t.sessions[family].seen = t.turns.length; // it has now seen everything through this turn
    turn.status = res.ok ? 'done' : 'failed';
    if (!res.ok) addItem(t, turn, { kind: 'note', tone: 'error', text: res.text });
    else if (res.text && !turn.items.some(i => i.kind === 'text')) addItem(t, turn, { kind: 'text', text: res.text });
    return;
  }
}

// model/effort/mode stick to the thread until changed; '' means the default
function parseSettings(p) {
  const out = {};
  for (const [k, ok] of [['model', lib.MODELS], ['codexModel', codexModels().map(m => m.id)], ['effort', lib.EFFORTS], ['mode', lib.MODES], ['routing', lib.ROUTING]]) {
    if (p[k] === undefined) continue;
    if (p[k] !== '' && !ok.includes(p[k])) throw new HttpError(400, `Unknown ${k} ${p[k]}`);
    out[k] = p[k] || null;
  }
  return out;
}

// Every message goes through the thread's queue: it runs now if the thread is idle, otherwise after the current
// turn ends (done, failed or stopped), in order. Settings travel with each message and apply when it starts.
function enqueue(t, p, { front = false, images, files } = {}) {
  if (p.provider && !accountIds().includes(p.provider)) throw new HttpError(400, `Unknown account ${p.provider}`);
  t.queue ??= [];
  if (t.queue.length >= 20) throw new HttpError(429, 'Twenty messages are already queued here.');
  const settings = parseSettings(p);
  if (!str(p.text)?.trim() && !p.images?.length && !images?.length && !files?.length) throw new HttpError(400, 'Message is empty.');
  if (!images) ({ images, files } = saveAttachments(t, p.images));
  files ??= [];
  const text = str(p.text)?.trim() || (images.length && !files.length ? 'Look at the attached image.' : 'Look at the attached files.');
  const q = { id: crypto.randomUUID(), text, provider: p.provider || null, providerChoice: p.provider === undefined ? undefined : (p.provider || null), settings, images, files, at: Date.now() };
  if (front) t.queue.unshift(q); else t.queue.push(q);
  drain(t);
}
// attachments arrive as base64 from the app (already downscaled there); they live in STATE/uploads/<thread>/
// attachments arrive as base64 from the app: images (already downscaled there) and any other file, kept under its own name.
// They live in STATE/uploads/<thread>/: images as <uuid>.<ext>, files as <uuid>/<original name>.
const fileName = n => String(n ?? '').replace(/[\/\\:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'file';
function saveAttachments(t, list) {
  if (list == null) return { images: [], files: [] };
  if (!Array.isArray(list) || list.length > 10) throw new HttpError(400, 'Attach up to ten files.');
  const items = list.map(x => {
    const b = typeof x?.data === 'string' ? Buffer.from(x.data, 'base64') : null;
    if (!b?.length) throw new HttpError(400, 'An attachment was empty.');
    if (b.length > 20_000_000) throw new HttpError(413, 'Each file must be under 20 MB.');
    return { b, ext: IMG[x.type], name: fileName(x.name), type: str(x.type, 200) || 'application/octet-stream' };
  });
  fs.mkdirSync(path.join(UPLOADS, t.id), { recursive: true });
  const images = [], files = [];
  for (const it of items) {
    const id = crypto.randomUUID();
    if (it.ext) { fs.writeFileSync(path.join(UPLOADS, t.id, `${id}.${it.ext}`), it.b); images.push(`${id}.${it.ext}`); continue; }
    fs.mkdirSync(path.join(UPLOADS, t.id, id));
    fs.writeFileSync(path.join(UPLOADS, t.id, id, it.name), it.b);
    files.push({ id, name: it.name, size: it.b.length, type: it.type, stored: path.join(UPLOADS, t.id, id, it.name) });
  }
  return { images, files };
}
function queueChanged(t) { saveThread(t, true); emit(t.id, { type: 'queue', queue: t.queue }); }
function drain(t) {
  if (running.has(t.id) || !t.queue?.length) return queueChanged(t);
  const q = t.queue.shift();
  Object.assign(t, q.settings);
  queueChanged(t);
  if (q.providerChoice !== undefined) t.providerChoice = q.providerChoice;
  startTurn(t, q.text, q.provider || t.providerChoice || undefined, q.images, q.files);
}

function startTurn(t, text, force, images = [], files = []) {
  if (running.has(t.id)) throw new HttpError(409, 'This thread is still working. Stop it first, or wait.');
  if (!text?.trim()) throw new HttpError(400, 'Message is empty.');
  if (force && !accountIds().includes(force)) throw new HttpError(400, `Unknown account ${force}`);
  const now = Date.now();
  t.turns.push({ id: crypto.randomUUID(), role: 'user', text: text.trim(), at: now, ...(images?.length ? { images } : {}), ...(files?.length ? { files } : {}) });
  if (t.auto && !t.project) {
    const m = lib.matchProject(text, projects());
    if (m) t.project = { name: m.name, path: m.path };
  }
  const turn = { id: crypto.randomUUID(), role: 'assistant', provider: null, status: 'running', items: [], startedAt: now,
    model: t.model ?? null, codexModel: t.codexModel ?? null, effort: t.effort ?? null, mode: t.mode ?? null, routing: t.routing ?? null };
  t.turns.push(turn);
  if (t.auto && t.turns.length === 2) turn.items.push({ kind: 'note', text: t.project ? `Working in ${t.project.name}` : 'No project named, so working from the hub repo. The agent will look the project up.' });
  t.status = 'running';
  saveThread(t, true);
  emit(t.id, { type: 'snapshot', thread: threadSnapshot(t) });
  const job = { child: null, stopped: false };
  running.set(t.id, job);
  (async () => {
    try { await runTurn(t, turn, force); }
    catch (e) { turn.status = 'failed'; addItem(t, turn, { kind: 'note', tone: 'error', text: `Hub error: ${e.message}` }); log('turn crashed', e); }
    finally {
      running.delete(t.id);
      turn.endedAt = Date.now(); t.status = 'idle'; delete t.rewound; delete t.forked;
      for (const a of approvals.values()) if (a.t === t) a.done(false, 'expired');
      setTurn(t, turn);
      const where = t.project?.path ?? HUB_DIR;
      const ch = await changesSince(where, turn.base, baseUntracked.get(turn.id)).catch(() => null);
      baseUntracked.delete(turn.id);
      const card = ch?.files.length ? { kind: 'changes', ...ch, push: 'pending' } : null;
      if (card) addItem(t, turn, card);
      setTurn(t, turn); saveThread(t, true);
      // commit + push the repo (own repos only), then say on the card whether it made it
      pushing++;
      const pushed = new Promise(r => { const c = spawn(process.execPath, [HUB_CLI, 'push', where], { detached: true, windowsHide: true, stdio: 'ignore' }); c.on('close', r); c.on('error', r); c.unref(); });
      pushed.finally(() => pushing--);
      if (card) pushed.then(() => pushState(where)).then(st => { Object.assign(card, st); patchItem(t, turn, card); }).catch(() => {});
      const last = turn.items.filter(i => i.kind === 'text' || i.kind === 'note').at(-1)?.text ?? '';
      const proj = (t.project?.name ?? 'hub').split('/').pop();
      const verb = { done: 'done', failed: 'failed', stopped: 'stopped' }[turn.status] ?? turn.status;
      // quiet until it matters: with more queued, only a failure is worth a buzz
      if (turn.status === 'failed' || (turn.status === 'done' && !t.queue?.length)) notify({ title: `${proj} · ${verb}`, body: `${last.replace(/\s+/g, ' ').slice(0, 150)}${turn.provider ? ` (${labelOf(turn.provider)})` : ''}`, tag: t.id, url: `/#/d/${me.id}/t/${t.id}` });
      try { drain(t); } catch (e) { log("queue failed", e); } // the next queued message, if any
    }
  })();
}

// ---------- git: what a turn changed, and whether it got pushed ----------
const git = async (cwd, args) => (await run('git', ['-C', cwd, ...args], { timeout: 15_000, maxBuffer: 16_000_000 })).stdout;
const gitHead = cwd => git(cwd, ['rev-parse', 'HEAD']).then(s => s.trim(), () => null);
const untracked = cwd => git(cwd, ['ls-files', '--others', '--exclude-standard']).then(s => s.split('\n').filter(Boolean), () => []);
const baseUntracked = new Map(); // turnId -> untracked files that were already there when it started
// ponytail: diffs the work tree against HEAD at turn start, so a pull that lands mid-turn counts too; per-turn stash snapshots if that ever matters
async function changesSince(cwd, base, before = new Set()) {
  if (!base) return null;
  const files = (await git(cwd, ['diff', '--numstat', base])).split('\n').filter(Boolean).map(l => {
    const [a, d, ...rest] = l.split('\t');
    return { path: rest.join('\t'), add: a === '-' ? null : Number(a), del: d === '-' ? null : Number(d) };
  });
  for (const f of await untracked(cwd)) {
    if (before.has(f)) continue;
    const text = await fsp.readFile(path.join(cwd, f), 'utf8').catch(() => null);
    files.push({ path: f, add: text == null || text.length > 2_000_000 ? null : text.split('\n').length - (text.endsWith('\n') ? 1 : 0), del: 0, new: true });
  }
  return { files: files.slice(0, 200), more: Math.max(0, files.length - 200), add: files.reduce((n, f) => n + (f.add ?? 0), 0), del: files.reduce((n, f) => n + (f.del ?? 0), 0) };
}
async function pushState(cwd) {
  const head = (await git(cwd, ['rev-parse', '--short', 'HEAD']).catch(() => '')).trim() || null;
  const ahead = await git(cwd, ['rev-list', '--count', '@{u}..HEAD']).catch(() => null);
  if (ahead == null) return { push: 'local', head }; // no upstream, nothing to push to
  const dirty = (await git(cwd, ['status', '--porcelain']).catch(() => 'x')).trim();
  return { push: Number(ahead) === 0 && !dirty ? 'pushed' : 'unpushed', head };
}

// ---------- approvals: Claude's permission prompts, answered from the phone ----------
const approvals = new Map(); // id -> { t, done(allow, status) }
function fromOurTurn(req) { // only mcp.mjs inside one of our own turns has the token
  const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const tok = Buffer.from(String(req.headers['x-hub-token'] ?? ''));
  return (ip === '127.0.0.1' || ip === '::1') && tok.length === APPROVAL_TOKEN.length && crypto.timingSafeEqual(tok, Buffer.from(APPROVAL_TOKEN));
}
// attach_file: the agent puts a file into the chat. A copy is kept with the thread, so it still opens after the original moves.
async function attachFile(req, res) {
  if (!fromOurTurn(req)) return json(res, 403, { error: 'Not a hub turn.' });
  const p = await body(req);
  const t = threads.get(p.thread), turn = t?.turns.find(x => x.id === p.turn);
  if (!t || turn?.status !== 'running') return json(res, 200, { error: 'that turn is no longer running' });
  const src = path.resolve(str(p.path, 4000) ?? '');
  const st = await fsp.stat(src).catch(() => null);
  if (!st) return json(res, 200, { error: `there's no file at ${src}` });
  if (!st.isFile()) return json(res, 200, { error: `${src} is a folder; attach files one at a time` });
  if (SECRET_FILE.test(src)) return json(res, 200, { error: 'it looks like a secret (keys, tokens, .env), so it is not sent to the phone' });
  if (st.size > 50_000_000) return json(res, 200, { error: 'it is over 50 MB; tell the user its path instead' });
  const id = crypto.randomUUID(), name = fileName(path.basename(src)), stored = path.join(UPLOADS, t.id, id, name);
  await fsp.mkdir(path.dirname(stored), { recursive: true });
  await fsp.copyFile(src, stored);
  addItem(t, turn, { kind: 'file', id, name, size: st.size, src, stored, caption: str(p.caption, 300)?.trim() || undefined,
    image: !!VIEW_MIME[path.extname(name).slice(1).toLowerCase()]?.startsWith('image/') });
  return json(res, 200, { name, size: st.size });
}
async function askApproval(req, res) {
  if (!fromOurTurn(req)) return json(res, 403, { error: 'Not a hub turn.' });
  const p = await body(req);
  const t = threads.get(p.thread), turn = t?.turns.find(x => x.id === p.turn);
  if (!t || turn?.status !== 'running') return json(res, 200, { allow: false, message: 'That turn is no longer running.' });
  const tool = str(p.tool, 200) ?? 'tool', input = p.input && typeof p.input === 'object' ? p.input : {};
  // AskUserQuestion arrives here too (it needs a human): it becomes a question card, answered with updatedInput.answers
  const questions = tool === 'AskUserQuestion' && Array.isArray(input.questions) ? lib.cleanQuestions(input.questions) : null;
  const item = questions
    ? { kind: 'question', id: crypto.randomUUID(), questions, status: 'pending' }
    : { kind: 'approval', id: crypto.randomUUID(), name: tool, detail: lib.toolDetail(input), view: lib.toolView(tool, input) ?? undefined, status: 'pending' };
  addItem(t, turn, item);
  emit(t.id, { type: 'turn', turn: { ...turn, items: undefined }, thread: summary(t) });
  const proj = (t.project?.name ?? 'hub').split('/').pop();
  notify(questions ? { title: `${proj} · Claude asks`, body: questions[0].question.slice(0, 160), tag: `${t.id}-ask`, url: `/#/d/${me.id}/t/${t.id}` }
    : { title: `${proj} · needs you`, body: `Allow ${tool}: ${item.detail}`.slice(0, 160), tag: `${t.id}-ask`, url: `/#/d/${me.id}/t/${t.id}` }).catch(() => {});
  const answer = await new Promise(resolve => {
    const done = (allow, status, answers) => {
      if (item.status !== 'pending') return;
      approvals.delete(item.id); item.status = status;
      if (answers) item.answers = answers;
      patchItem(t, turn, item);
      emit(t.id, { type: 'turn', turn: { ...turn, items: undefined }, thread: summary(t) });
      resolve(answers ? { allow: true, updatedInput: { ...input, answers } }
        : { allow, message: status === 'denied' ? (questions ? 'The user skipped these questions. Use your best judgment and say what you assumed.' : 'The user denied this from the Hub app.') : undefined });
    };
    approvals.set(item.id, { t, done });
    res.on('close', () => done(false, 'expired')); // the agent went away (stopped, timed out)
  });
  if (!res.writableEnded && !res.destroyed) json(res, 200, answer);
}

// ---------- push notifications ----------
const PUSHF = path.join(STATE, 'push.json');
let push = readJSON(PUSHF, null);
if (!push) { const k = webpush.generateVAPIDKeys(); push = { publicKey: k.publicKey, privateKey: k.privateKey, subs: [] }; writeJSON(PUSHF, push, 0o600); }
// returns what went wrong, one line per phone the push service refused ([] = all delivered to the push service)
// every hub holds every phone (shared through /api/push/adopt and /api/push/subs), each with the VAPID keys it was made
// with, so any machine that's on can notify you; ownOnly: a relay from an older hub that sends to the rest itself
async function sendPush(payload, { ownOnly = false } = {}) {
  const failed = [], subs = push.subs.filter(s => !ownOnly || !s.vapid);
  if (!subs.length) return failed;
  const subject = me.dns ? `https://${me.dns}` : 'mailto:hub@example.com';
  const dead = [];
  await Promise.all(subs.map(s => webpush.sendNotification(s, JSON.stringify(payload), { TTL: 3600, urgency: 'normal',
    vapidDetails: { subject, publicKey: s.vapid?.publicKey ?? push.publicKey, privateKey: s.vapid?.privateKey ?? push.privateKey } })
    .catch(e => {
      const host = new URL(s.endpoint).host, why = `${host}: ${e.statusCode ?? e.code ?? e.message}${e.body ? ` ${String(e.body).slice(0, 120)}` : ''}`;
      if (e.statusCode === 404 || e.statusCode === 410) dead.push(s.endpoint); else log('push failed', why);
      failed.push(why);
    })));
  if (dead.length) { push.subs = push.subs.filter(s => !dead.includes(s.endpoint)); push.gone = [...(push.gone ?? []), ...dead].slice(-200); writeJSON(PUSHF, push, 0o600); }
  return failed;
}
const sharedSubs = () => push.subs.map(s => ({ ...s, vapid: s.vapid ?? { publicKey: push.publicKey, privateKey: push.privateKey } }));
function adoptSubs(list) {
  const next = lib.mergeSubs(push.subs, list, push.gone);
  if (next !== push.subs) { push.subs = next; writeJSON(PUSHF, push, 0o600); }
}
const peerHubs = async () => (await devices().catch(() => [])).filter(d => d.hub && !d.self);
async function syncSubs() { // catch up on phones that signed up while this machine was off
  for (const d of await peerHubs()) if ((d.info?.version ?? 1) >= 2) adoptSubs(await getJSON(`http://${d.ip}:${PORT}/api/push/subs`, 4000).catch(() => []));
}
async function notify(payload) {
  await sendPush({ ...payload, device: me.id }).catch(e => log('push failed', e.message));
  for (const d of await devices().catch(() => [])) // phones subscribed through another device's app still hear about this one
    if (d.hub && !d.self && (d.info?.version ?? 1) < 2) getJSON(`http://${d.ip}:${PORT}/api/push/relay`, 4000, { method: 'POST', body: { ...payload, device: me.id } }).catch(() => {});
}

// ---------- devices on the tailnet ----------
let devCache = { t: 0, list: null };
async function remoteControl() { // `hub serve`: a tmux session on Linux/macOS, a background process (serve.pid) otherwise
  if (alive(Number(readJSON(path.join(STATE, 'serve.pid'), 0)))) return true;
  if (WIN) return false;
  try { await run('tmux', ['has-session', '-t', 'hub'], { timeout: 2000 }); return true; } catch { return false; }
}
async function info() {
  return { id: me.id, dns: me.dns, os: me.os, version: VERSION, hubDir: HUB_DIR, accounts: effectiveAccounts(), ready: ready(),
    providers: ACCTS.map(({ id, family, label, short, color }) => ({ id, family, label, short, color })), codexModels: codexModels(),
    next: lib.pickProvider(effectiveAccounts(), Date.now(), { installed: ready() }),
    live: [...new Set([...running.keys()].map(id => threads.get(id)?.provider).filter(Boolean))], // accounts running a turn right now
    running: running.size, threads: threads.size,
    runningThreads: [...running.keys()].map(id => threads.get(id)).filter(Boolean).map(summary), // for the machine card
    projects: projects().length, remoteControl: await remoteControl(),
    pushSubs: push.subs.length, now: Date.now() };
}
async function devices(fresh = false) {
  if (!fresh && devCache.list && Date.now() - devCache.t < 8000) return devCache.list;
  const self = { id: me.id, dns: me.dns, ip: me.ips[0] ?? '127.0.0.1', os: me.os, online: true, hub: true, self: true, info: await info() };
  let peers = [];
  try {
    const s = await tsStatus();
    peers = await Promise.all(Object.values(s.Peer ?? {}).map(async n => {
      const d = { id: idOf(n), dns: n.DNSName?.replace(/\.$/, ''), ip: n.TailscaleIPs?.[0], os: n.OS, online: !!n.Online, hub: false, self: false, lastSeen: n.LastSeen };
      if (d.online && d.ip) { try { d.info = await getJSON(`http://${d.ip}:${PORT}/api/info`, 2500); d.hub = true; } catch {} }
      return d;
    }));
  } catch {}
  const prev = new Map((devCache.list ?? []).map(d => [d.id, d]));
  for (const d of peers) if (!d.hub && prev.get(d.id)?.info) d.lastInfo = prev.get(d.id).info ?? prev.get(d.id).lastInfo; // remember a hub that went offline
  devCache = { t: Date.now(), list: [self, ...peers] };
  return devCache.list;
}

// ---------- every machine at once (the shared address shows them all) ----------
// only machines that answer: the app doesn't show what's on a machine that's off
async function fanOut(what, mine) {
  return (await Promise.all((await devices()).filter(d => d.hub).map(async d => {
    if (d.self) return { device: d.id, online: true, data: mine() };
    try { return { device: d.id, online: true, data: await getJSON(`http://${d.ip}:${PORT}/api/${what}`, 4000) }; } catch { return null; }
  }))).filter(Boolean);
}

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const json = (res, code, v) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(v)); };
async function body(req, max = 1_000_000) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new HttpError(413, 'Request too large'); chunks.push(c); }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'Body is not JSON'); }
}
const str = (v, max = 100_000) => (typeof v === 'string' && v.length <= max ? v : null);

async function local(req, res, parts) {
  const [a, b, c] = parts, m = req.method;
  if (a === 'events' && !b && m === 'GET') return eventStream(req, res, statusWatchers, statusSnapshot());
  if (a === 'info' && m === 'GET') return json(res, 200, await info());
  if (a === 'projects' && m === 'GET') return json(res, 200, projects());
  if (a === 'scan' && m === 'POST') { await run(process.execPath, [HUB_CLI, 'scan'], { timeout: 120_000 }).catch(() => {}); return json(res, 200, projects()); }
  if (a === 'accounts' && b && c === 'reset' && m === 'POST') {
    if (!accountIds().includes(b)) throw new HttpError(404, 'No such account');
    delete accounts[b]?.limitedUntil; if (accounts[b]) accounts[b].status = 'allowed'; saveAccounts();
    return json(res, 200, effectiveAccounts());
  }
  if (a === 'push' && b === 'key' && m === 'GET') return json(res, 200, { publicKey: push.publicKey });
  if (a === 'push' && b === 'subscribe' && m === 'POST') {
    const s = (await body(req)).subscription;
    if (!str(s?.endpoint, 2000)?.startsWith('https://') || !s.keys?.p256dh || !s.keys?.auth) throw new HttpError(400, 'Not a push subscription');
    push.subs = [...push.subs.filter(x => x.endpoint !== s.endpoint), { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }];
    push.gone = (push.gone ?? []).filter(e => e !== s.endpoint);
    writeJSON(PUSHF, push, 0o600);
    const mine = sharedSubs().filter(x => x.endpoint === s.endpoint); // the other hubs can notify this phone too
    for (const d of await peerHubs()) if ((d.info?.version ?? 1) >= 2) getJSON(`http://${d.ip}:${PORT}/api/push/adopt`, 4000, { method: 'POST', body: { subs: mine } }).catch(() => {});
    return json(res, 200, { ok: true });
  }
  // hub to hub only (never a browser): these carry the VAPID private keys
  if (a === 'push' && b === 'subs' && m === 'GET') { if (!fromPeer(req)) throw new HttpError(403, 'Hubs only'); return json(res, 200, sharedSubs()); }
  if (a === 'push' && b === 'adopt' && m === 'POST') { if (!fromPeer(req)) throw new HttpError(403, 'Hubs only'); adoptSubs((await body(req)).subs); return json(res, 200, { ok: true }); }
  if (a === 'push' && b === 'test' && m === 'POST') { // the app shows what the push service said, so a refusal isn't silent
    const subs = push.subs.length, failed = await sendPush({ title: 'Hub', body: `Notifications from ${me.id} work.`, url: '/' });
    return json(res, 200, { ok: subs > 0 && !failed.length, subs, failed });
  }
  if (a === 'push' && b === 'relay' && m === 'POST') {
    const p = await body(req);
    await sendPush({ title: str(p.title, 200) ?? 'Hub', body: str(p.body, 500) ?? '', url: str(p.url, 300) ?? '/', tag: str(p.tag, 100) ?? undefined, device: str(p.device, 100) }, { ownOnly: true });
    return json(res, 200, { ok: true });
  }
  // ---- folder browser (the whole disk, folders only) and new projects ----
  // ---- file explorer (read-only): one file's contents, and its raw bytes for images, PDFs and downloads ----
  if (a === 'fs' && (b === 'read' || b === 'raw') && m === 'GET') {
    const q = new URL(req.url, 'http://x').searchParams;
    const f = path.resolve(str(q.get('path'), 4000) ?? '');
    let st; try { st = await fsp.stat(f); } catch (e) { throw new HttpError(404, `Can't open ${f}: ${e.code}`); }
    if (!st.isFile()) throw new HttpError(400, `${f} is not a file`);
    const ext = path.extname(f).slice(1).toLowerCase(), secret = SECRET_FILE.test(f) && q.get('reveal') !== '1';
    if (b === 'raw') {
      if (secret) throw new HttpError(403, 'This looks like a secret. Reveal it first.');
      const mime = VIEW_MIME[ext];
      // never let a file from the disk run on the app's origin: no scripts, nothing it can reach (PDF viewers need their own scripts)
      res.writeHead(200, { 'content-type': mime ?? 'application/octet-stream', 'content-length': st.size, 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-cache',
        'content-security-policy': `sandbox${mime === 'application/pdf' ? ' allow-scripts' : ''}; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'`,
        'content-disposition': `${mime && q.get('download') !== '1' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(path.basename(f))}` });
      return fs.createReadStream(f).on('error', () => res.destroy()).pipe(res);
    }
    const info = { path: f, name: path.basename(f), dir: path.dirname(f), size: st.size, mtime: st.mtimeMs, ext, secret };
    if (VIEW_MIME[ext]?.startsWith('image/')) return json(res, 200, { ...info, kind: 'image' });
    if (ext === 'pdf') return json(res, 200, { ...info, kind: 'pdf' });
    if (secret) return json(res, 200, { ...info, kind: 'secret' });
    const fh = await fsp.open(f, 'r');
    try {
      const buf = Buffer.alloc(Math.min(st.size, TEXT_CAP));
      await fh.read(buf, 0, buf.length, 0);
      if (buf.subarray(0, 8000).includes(0)) return json(res, 200, { ...info, kind: 'binary' }); // NUL bytes: not text
      const kind = ext === 'md' || ext === 'markdown' ? 'markdown' : ext === 'csv' || ext === 'tsv' ? 'csv' : 'text';
      return json(res, 200, { ...info, kind, text: buf.toString('utf8'), truncated: st.size > TEXT_CAP });
    } finally { await fh.close(); }
  }
  if (a === 'fs' && !b && m === 'GET') {
    const q = new URL(req.url, 'http://x').searchParams;
    const want = q.get('path') || HOME, hidden = q.get('hidden') === '1';
    if (WIN && want === 'drives') { // the top of a Windows disk: its drives
      const drives = [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map(l => `${l}:\\`).filter(d => fs.existsSync(d));
      return json(res, 200, { path: 'drives', parent: null, crumbs: [{ name: 'This PC', path: 'drives' }], entries: drives.map(d => ({ name: d.slice(0, 2), path: d })) });
    }
    const dir = path.resolve(want);
    let ents; try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch (e) { throw new HttpError(e.code === 'EACCES' || e.code === 'EPERM' ? 403 : 404, `Can't open ${dir}: ${e.code}`); }
    const known = new Map(projects().map(x => [path.resolve(x.path), x]));
    const withFiles = q.get('files') === '1';
    const entries = ents.filter(e => (e.isDirectory() || (e.isSymbolicLink() && fs.statSync(path.join(dir, e.name), { throwIfNoEntry: false })?.isDirectory())) && (hidden || !e.name.startsWith('.')) && e.name !== 'node_modules')
      .map(e => { const full = path.join(dir, e.name); return { name: e.name, path: full, project: known.get(full)?.name ?? null, git: fs.existsSync(path.join(full, '.git')) }; })
      .sort((x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: 'base', numeric: true }));
    const root = path.parse(dir).root, crumbs = [];
    for (let d = dir; ; d = path.dirname(d)) { crumbs.unshift({ name: d === root ? (WIN ? root.slice(0, 2) : '/') : path.basename(d), path: d }); if (d === root) break; }
    if (WIN) crumbs.unshift({ name: 'This PC', path: 'drives' });
    return json(res, 200, { path: dir, home: HOME, parent: dir === root ? (WIN ? 'drives' : null) : path.dirname(dir), crumbs, entries,
      project: known.get(dir)?.name ?? null, git: fs.existsSync(path.join(dir, '.git')), files: ents.filter(e => e.isFile()).length,
      fileList: withFiles ? (await Promise.all(ents.filter(e => e.isFile() && (hidden || !e.name.startsWith('.'))).map(async e => {
        const st = await fsp.stat(path.join(dir, e.name)).catch(() => null);
        return { name: e.name, path: path.join(dir, e.name), size: st?.size ?? null, mtime: st?.mtimeMs ?? null };
      }))).sort((x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: 'base', numeric: true })) : undefined });
  }
  if (a === 'fs' && b === 'reveal' && m === 'POST') { // show a file in this computer's file manager (Files/Explorer/Finder)
    const f = path.resolve(str((await body(req)).path, 4000) ?? '');
    const st = await fsp.stat(f).catch(() => null);
    if (!st) throw new HttpError(404, `There's nothing at ${f} any more.`);
    const dir = st.isDirectory() ? f : path.dirname(f);
    const tryRun = (cmd, args) => run(cmd, args, { timeout: 8000, windowsHide: false }).then(() => true, () => false);
    let ok;
    if (WIN) { spawn('explorer.exe', st.isDirectory() ? [f] : [`/select,${f}`], { detached: true, stdio: 'ignore' }).unref(); ok = true; } // explorer exits non-zero even when it works
    else if (process.platform === 'darwin') ok = await tryRun('open', st.isDirectory() ? [f] : ['-R', f]);
    else ok = (!st.isDirectory() && await tryRun('gdbus', ['call', '--session', '--dest', 'org.freedesktop.FileManager1', '--object-path', '/org/freedesktop/FileManager1',
        '--method', 'org.freedesktop.FileManager1.ShowItems', `['${new URL(`file://${f}`).href.replace(/'/g, '%27')}']`, ''])) || await tryRun('xdg-open', [dir]);
    if (!ok) throw new HttpError(500, `Couldn't open a file manager on ${me.id} (is anyone logged in to its desktop?).`);
    return json(res, 200, { ok: true, dir });
  }
  if (a === 'fs' && b === 'mkdir' && m === 'POST') {
    const p = await body(req);
    const name = str(p.name, 200)?.trim();
    if (!name || /[\\/:*?"<>|\x00-\x1f]/.test(name) || /^\.+$/.test(name)) throw new HttpError(400, 'Folder names can’t contain / \\ : * ? " < > |');
    const dir = path.join(path.resolve(str(p.path, 4000) ?? HOME), name);
    try { await fsp.mkdir(dir); } catch (e) { throw new HttpError(e.code === 'EEXIST' ? 409 : 400, e.code === 'EEXIST' ? `${name} already exists here.` : `Couldn’t create it: ${e.code}`); }
    return json(res, 201, { path: dir });
  }
  if (a === 'projects' && m === 'POST') { // hub project <folder>: git, private GitHub repo, index, graph
    const p = await body(req);
    const dir = str(p.path, 4000);
    if (!dir || !path.isAbsolute(dir)) throw new HttpError(400, 'Pick a folder first.');
    try {
      const out = (await run(process.execPath, [HUB_CLI, 'project', dir, '--json', ...(p.github === false ? ['--local'] : [])], { timeout: 300_000 })).stdout.trim().split('\n').at(-1);
      return json(res, 201, JSON.parse(out));
    } catch (e) { throw new HttpError(400, (e.stderr || e.message || 'Setup failed').trim().split('\n').at(-1)); }
  }
  if (a === 'commands' && m === 'GET') return json(res, 200, commands());
  if (a === 'threads' && !b && m === 'GET') return json(res, 200, [...threads.values()].map(summary).sort((x, y) => y.updatedAt - x.updatedAt));
  if (a === 'threads' && !b && m === 'POST') {
    const p = await body(req, 60_000_000);
    const text = str(p.text);
    let project = null;
    if (p.project) {
      project = projects().find(x => x.name === p.project);
      if (!project) throw new HttpError(404, `No project ${p.project} on ${me.id}`);
    }
    const t = { id: crypto.randomUUID(), title: (text ?? '').trim().replace(/\s+/g, ' ').slice(0, 80) || (p.images?.length ? (p.images[0]?.name ?? 'Attachment') : 'New thread'), auto: !project,
      project: project ? { name: project.name, path: project.path } : null, createdAt: Date.now(), updatedAt: Date.now(),
      status: 'idle', provider: null, providerChoice: null, model: null, effort: null, mode: null, queue: [], sessions: { claude: null, codex: null }, turns: [] };
    threads.set(t.id, t);
    try { enqueue(t, p); } catch (e) { threads.delete(t.id); throw e; }
    return json(res, 201, t);
  }
  const t = a === 'threads' && b ? threads.get(b) : null;
  if (a === 'threads' && b && !t) throw new HttpError(404, 'No such thread');
  if (t && !c && m === 'GET') return json(res, 200, threadSnapshot(t));
  if (t && !c && m === 'PATCH') { // rename; a name you gave survives editing the first message
    const title = str((await body(req)).title, 1000)?.trim().replace(/\s+/g, ' ').slice(0, 120);
    if (!title) throw new HttpError(400, 'A thread needs a name.');
    t.title = title; t.renamed = true;
    writeJSON(path.join(THREADS, `${t.id}.json`), t); publishStatus(); // not saveThread: a rename isn't activity, so it doesn't count as an update emit(t.id, { type: 'snapshot', thread: threadSnapshot(t) });
    return json(res, 200, summary(t));
  }
  if (t && !c && m === 'DELETE') {
    if (running.has(t.id)) throw new HttpError(409, 'Stop the thread before archiving it.');
    threads.delete(t.id);
    publishStatus();
    await fsp.rename(path.join(THREADS, `${t.id}.json`), path.join(THREADS, 'archive', `${t.id}.json`)).catch(() => {});
    return json(res, 200, { ok: true });
  }
  if (t && c === 'messages' && m === 'POST') { enqueue(t, await body(req, 60_000_000)); return json(res, 202, summary(t)); }
  if (t && c === 'queue' && parts[3] && m === 'DELETE') { // drop one queued message
    t.queue = (t.queue ?? []).filter(q => q.id !== parts[3]);
    queueChanged(t);
    return json(res, 200, { queue: t.queue });
  }
  if (t && c === 'approvals' && parts[3] && m === 'POST') {
    const a = approvals.get(parts[3]);
    if (!a || a.t !== t) throw new HttpError(404, 'That request already has an answer.');
    const p = await body(req);
    if (p.answers && typeof p.answers === 'object') { // a question card: { question text: answer }
      const answers = Object.fromEntries(Object.entries(p.answers).map(([q, v]) => [String(q).slice(0, 500), String(v).slice(0, 2000)]));
      a.done(true, 'answered', answers);
    } else a.done(!!p.allow, p.allow ? 'allowed' : 'denied');
    return json(res, 200, { ok: true });
  }
  if (t && c === 'rewind' && m === 'POST') { // edit or retry: drop this message and everything after it, then send it again
    if (running.has(t.id)) throw new HttpError(409, 'Stop this turn before editing or retrying.');
    const p = await body(req, 60_000_000);
    const i = t.turns.findIndex(x => x.id === p.turnId && x.role === 'user');
    if (i < 0) throw new HttpError(404, 'No such message.');
    const orig = t.turns[i];
    const text = p.text === undefined ? orig.text : str(p.text)?.trim();
    if (!text) throw new HttpError(400, 'Message is empty.');
    const removed = t.turns.splice(i); // kept on disk, not shown
    fs.appendFileSync(path.join(THREADS, 'archive', `${t.id}.rewound.jsonl`), JSON.stringify({ at: Date.now(), turns: removed }) + '\n');
    t.sessions = { claude: null, codex: null }; t.rewound = true; // a fresh session gets the earlier turns as a recap
    if (i === 0 && !t.renamed) t.title = text.replace(/\s+/g, ' ').slice(0, 80);
    enqueue(t, { ...p, text }, { front: true, images: orig.images ?? [], files: orig.files ?? [] });
    return json(res, 202, summary(t));
  }
  if (t && c === 'images' && parts[3] && m === 'GET') {
    if (!/^[a-f0-9-]{36}\.(jpg|png|webp|gif)$/.test(parts[3])) throw new HttpError(404, 'Not found');
    const data = await fsp.readFile(path.join(UPLOADS, t.id, parts[3])).catch(() => null);
    if (!data) throw new HttpError(404, 'Not found');
    const type = Object.keys(IMG).find(k => IMG[k] === path.extname(parts[3]).slice(1));
    res.writeHead(200, { 'content-type': type, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
    return res.end(data);
  }
  if (t && c === 'files' && parts[3] && parts[4] && m === 'GET') {
    const f = (t.turns.flatMap(x => x.files ?? [])).find(x => x.id === parts[3] && x.name === decodeURIComponent(parts[4]));
    if (!f) throw new HttpError(404, 'Not found');
    const data = await fsp.readFile(path.join(UPLOADS, t.id, f.id, f.name)).catch(() => null);
    if (!data) throw new HttpError(404, 'Not found');
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=31536000' });
    return res.end(data);
  }
  if (t && c === 'fork' && m === 'POST') { // a new thread with this one's history; its first turn gets a recap
    const f = { ...structuredClone(t), id: crypto.randomUUID(), title: `${t.title} (fork)`.slice(0, 80), createdAt: Date.now(), updatedAt: Date.now(),
      status: 'idle', queue: [], sessions: { claude: null, codex: null }, forked: true };
    delete f.rewound;
    for (const turn of f.turns) if (turn.status === 'running') turn.status = 'stopped';
    if (fs.existsSync(path.join(UPLOADS, t.id))) fs.cpSync(path.join(UPLOADS, t.id), path.join(UPLOADS, f.id), { recursive: true });
    threads.set(f.id, f); saveThread(f, true);
    publishStatus();
    return json(res, 201, summary(f));
  }
  if (t && c === 'stop' && m === 'POST') {
    const job = running.get(t.id);
    if (job) { job.stopped = true; if (job.child) killTree(job.child); }
    return json(res, 200, { ok: true });
  }
  if (t && c === 'events' && m === 'GET') {
    if (!watchers.has(t.id)) watchers.set(t.id, new Set());
    return eventStream(req, res, watchers.get(t.id), { type: 'snapshot', thread: threadSnapshot(t) });
  }
  throw new HttpError(404, 'Not found');
}

function proxy(req, res, peer, rest) {
  const up = http.request({ host: peer.ip, port: PORT, method: req.method, path: `/api/${rest}`, timeout: 10_000,
    headers: { 'content-type': req.headers['content-type'] ?? 'application/json', accept: req.headers.accept ?? '*/*', 'x-hub-via': me.id } }, pres => { // via: a browser's request, not this hub's own
    up.setTimeout(0); // event streams stay open; the peer pings
    res.writeHead(pres.statusCode, { 'content-type': pres.headers['content-type'] ?? 'application/json', 'cache-control': 'no-store' });
    pres.pipe(res);
  });
  up.on('timeout', () => up.destroy(new Error('timeout')));
  up.on('error', e => { if (!res.headersSent) json(res, 502, { error: `${peer.id} did not answer (${e.message})` }); else res.end(); });
  res.on('close', () => up.destroy());
  req.pipe(up);
}

async function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
  const f = path.resolve(PUBLIC, rel);
  if (!f.startsWith(PUBLIC + path.sep)) throw new HttpError(404, 'Not found');
  const data = await fsp.readFile(f).catch(() => null);
  if (!data) throw new HttpError(404, 'Not found');
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
  res.end(data);
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.url === '/api/approvals' && req.method === 'POST') return await askApproval(req, res); // our own turns, by token
    if (req.url === '/api/attach' && req.method === 'POST') return await attachFile(req, res);
    if (!(await authorized(req))) return json(res, 403, { error: 'Only the tailnet owner can use this hub.' });
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      // CSRF: another site open on the phone could otherwise post a text/plain form that parses as JSON
      const origin = req.headers.origin;
      if (origin && origin !== 'null' && new URL(origin).host !== req.headers.host) return json(res, 403, { error: 'Cross-site request refused.' });
      if (req.headers['content-length'] !== '0' && req.headers['transfer-encoding'] == null && Number(req.headers['content-length'] ?? 0) > 0 &&
        !(req.headers['content-type'] ?? '').startsWith('application/json')) return json(res, 415, { error: 'Send JSON.' });
    }
    const { pathname } = new URL(req.url, 'http://x');
    if (!pathname.startsWith('/api/')) return await serveStatic(req, res, pathname);
    const parts = pathname.slice(5).split('/').filter(Boolean);
    if (parts[0] === 'devices' && req.method === 'GET') return json(res, 200, await devices(new URL(req.url, 'http://x').searchParams.has('fresh')));
    if (parts[0] === 'all' && parts[1] === 'projects' && !parts[2] && req.method === 'GET') return json(res, 200, lib.mergeProjects(await fanOut('projects', projects)));
    if (parts[0] === 'all' && parts[1] === 'threads' && !parts[2] && req.method === 'GET') {
      const all = (await fanOut('threads', () => [...threads.values()].map(summary))).flatMap(r => r.data.map(t => ({ ...t, device: r.device })));
      return json(res, 200, all.sort((x, y) => y.updatedAt - x.updatedAt));
    }
    if (parts[0] === 'd' && parts[1]) {
      if (parts[1] === me.id) return await local(req, res, parts.slice(2));
      const peer = (await devices()).find(d => d.id === parts[1]);
      if (!peer?.hub) throw new HttpError(503, `${parts[1]} is offline or not running the hub.`);
      return proxy(req, res, peer, parts.slice(2).join('/') + (new URL(req.url, 'http://x').search));
    }
    return await local(req, res, parts);
  } catch (e) {
    if (!(e instanceof HttpError)) log('error', req.method, req.url, e);
    if (!res.headersSent) json(res, e.code ?? 500, { error: e.message });
  }
});
server.requestTimeout = 0; // event streams

// Bind loopback (for `tailscale serve`) and the tailnet address (for peer hubs). Never all interfaces.
const bound = new Set();
const tries = {};
function listen(host) {
  if (bound.has(host)) return;
  const s = host === '127.0.0.1' ? server : http.createServer(server.listeners('request')[0]);
  s.requestTimeout = 0;
  s.once('error', e => { // once: one handler per attempt (on() piled up a handler per retry, so retries multiplied)
    bound.delete(host); if ((tries[host] ?? 0) < 3 || (tries[host] ?? 0) % 36 === 30) log(`listen ${host}:${PORT} failed: ${e.code}`);
    if (e.code !== 'EADDRINUSE') return;
    // the hub we replace is still letting go: every second at first, then every 10 s for as long as it takes. Never exit
    // over it: whatever holds the port may be a leftover, and this hub is still reachable on its tailnet address meanwhile
    const n = tries[host] = (tries[host] ?? 0) + 1;
    if (n === 30) log(`port ${PORT} on ${host} is still taken; run \`hub app\` to stop leftover hubs (it shows what holds the port)`);
    setTimeout(() => listen(host), n < 30 ? 1000 : 10_000);
  });
  s.listen(PORT, host, () => log(`hub agent on http://${host}:${PORT}`));
  bound.add(host);
}
await loadSelf();
// a loopback port the OS picks, so it can only be this process: our own turns' mcp.mjs reaches the hub through it
const turnServer = http.createServer(server.listeners('request')[0]);
turnServer.requestTimeout = 0;
turnServer.listen(0, '127.0.0.1', () => { turnPort = turnServer.address().port; log(`turn relay on http://127.0.0.1:${turnPort}`); });
listen('127.0.0.1');
setInterval(async () => { await loadSelf(); for (const ip of me.ips.filter(i => i.includes('.'))) listen(ip); }, 30_000).unref();
for (const ip of me.ips.filter(i => i.includes('.'))) listen(ip);
await checkProviders();
setInterval(checkProviders, 10 * 60_000).unref();
// a login (or logout) shows up within seconds, not at the next 10-minute check: watch the accounts' login files
const loginStamp = () => { try { return fs.readdirSync(HOME).filter(n => /^\.(claude|codex)(-[\w.-]+)?$/.test(n))
  .map(n => `${n}:${['.credentials.json', 'auth.json'].map(f => fs.statSync(path.join(HOME, n, f), { throwIfNoEntry: false })?.mtimeMs ?? 0)}`).join('|'); } catch { return ''; } };
let lastLogin = loginStamp();
setInterval(() => { const now = loginStamp(); if (now !== lastLogin) { lastLogin = now; checkProviders(); } }, 15_000).unref();
pollUsage(); setInterval(pollUsage, 60_000).unref();
log(`device ${me.id}; accounts ready: ${ready().join(', ') || 'none'}`);
const flush = () => { for (const t of threads.values()) if (saveTimers.has(t.id)) writeJSON(path.join(THREADS, `${t.id}.json`), t); };
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => {
  for (const [, job] of running) if (job.child) killTree(job.child);
  flush();
  process.exit(0);
});

// ---------- staying in step with the other hubs ----------
// every hub serving the shared address should run the same code: pull this repo while idle (self-update restarts onto it)
setInterval(async () => {
  if (running.size || pushing) return;
  try { await run('git', ['-C', HUB_DIR, 'pull', '--ff-only', '-q'], { timeout: 60_000 }); } catch {} // offline, diverged or mid-commit: next time
}, 5 * 60_000).unref();
setTimeout(syncSubs, 20_000).unref(); setInterval(syncSubs, 10 * 60_000).unref();

// ---------- self-update ----------
// When the hub's own code changes on disk (an edit, or the hooks' git pull on any machine), restart onto it as soon
// as no turn is running, so a hub never keeps starting turns against files that moved. The change has to hold still
// for one check (10 s), so a pull that is still writing files isn't picked up half-way.
const CODE = ['server.mjs', 'lib.mjs', 'platform.mjs', 'mcp.mjs', 'claude-profile.mjs', 'cli.mjs', 'package-lock.json'].map(f => path.join(import.meta.dirname, f));
const codeStamp = () => CODE.map(f => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0).join(',');
const bornStamp = codeStamp();
let lastStamp = bornStamp;
setInterval(() => {
  const now = codeStamp(), steady = now === lastStamp; lastStamp = now;
  if (now === bornStamp || !steady || running.size || pushing) return;
  log('hub code changed on disk; restarting onto it');
  flush();
  // systemd restarts us on a non-zero exit (Restart=on-failure); anywhere else, start the new hub ourselves first
  if (!process.env.INVOCATION_ID) background([path.join(import.meta.dirname, 'server.mjs')], null, { cwd: process.cwd(), env: process.env });
  setTimeout(() => process.exit(process.env.INVOCATION_ID ? 75 : 0), 300);
}, 10_000).unref();
