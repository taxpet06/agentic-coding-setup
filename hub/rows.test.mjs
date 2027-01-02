// node --test hub/rows.test.mjs : the thread lists (desktop sidebar and Threads screen) keep the rows that didn't change.
// 220 made-up threads, 1280x800. Marking one thread read must redraw that row alone: the row you're
// on keeps keyboard focus, and the page isn't blocked. The longest main-thread task is printed, not asserted (it depends on the computer; run this file alone for a fair number).
// Needs agent-browser (skipped, with a note, where it isn't installed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { stopAndRemove } from './testhub.mjs';

const hasBrowser = spawnSync('agent-browser', ['--version'], { stdio: 'ignore' }).status === 0;
const N = 220;

test('a changed thread redraws only its own row, and the focused row keeps focus',
  { skip: !hasBrowser && 'agent-browser is not installed, so the row check is skipped (npm i -g agent-browser && agent-browser install)', timeout: 150_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-rows-')); // never ~/.claude/hub
  fs.mkdirSync(path.join(state, 'threads'));
  for (let i = 0; i < N; i++) { // t0 is the newest, every one unread; the first 40 are from the last 24 hours, in 6 projects
    const at = Date.now() - 3_630_000 - i * (i < 40 ? 1_800_000 : 7_200_000);
    fs.writeFileSync(path.join(state, 'threads', `t${i}.json`), JSON.stringify({ id: `t${i}`, title: `Made-up thread ${i} about the camera jitter`, status: 'idle', provider: 'claude',
      project: { name: `me/project-${i % 6}`, path: `/tmp/project-${i % 6}` }, queue: [], sessions: {}, createdAt: at, updatedAt: at,
      turns: [{ id: `u${i}`, prompt: 'hello', status: 'done', provider: 'claude', startedAt: at - 60_000, endedAt: at, items: [] }] }));
  }
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  const session = `hub-rows-${process.pid}`;
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 60_000 });
    const out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  const base = `http://127.0.0.1:${port}/`;
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) {
    if (i > 100 || hub.exitCode !== null) assert.fail(`the throwaway hub didn't start on port ${port}`);
    await new Promise(r => setTimeout(r, 100));
  }
  // in the page: sleep, wait for a condition, find a row in a list, and mark a thread read (what makes the hub announce a change)
  const page = body => ab('eval', `(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const until = async (f, what) => { for (let i = 0; !f(); i++) { if (i > 300) throw new Error('timed out waiting for ' + what); await sleep(20); } };
    const LISTS = { sidebar: '.side-threads', 'Threads screen': '#app main .group:not(.foryou)' };
    const link = (list, id) => document.querySelector(LISTS[list] + ' a[href$="/t/' + id + '"]');
    const unread = (list, id) => !!link(list, id)?.querySelector('.unread');
    const rows = list => [...document.querySelectorAll(LISTS[list] + ' a[href*="/t/"]')];
    const call = (id, how = 'seen', body, method = 'POST') => fetch('/api/threads/' + id + (how && '/' + how), { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    ${body}
  })()`).result;

  ab('set', 'viewport', '1280', '800');
  ab('open', base);
  ab('eval', `localStorage.setItem('hub.sort', 'history'); location.hash = '#/threads'; 1`);
  ab('reload');
  page(`await until(() => rows('sidebar').length === ${N} && rows('Threads screen').length === ${N}, 'both lists'); await sleep(1500);`);

  const long = page(`const tasks = []; const po = new PerformanceObserver(l => tasks.push(...l.getEntries().map(e => Math.round(e.duration)))); po.observe({ type: 'longtask' });
    for (let i = 20; i < 28; i++) { await call('t' + i); await sleep(400); }
    po.disconnect(); return tasks;`);
  t.diagnostic(`tasks over 50 ms while 8 threads changed, one after another: ${long.length ? long.join(', ') + ' ms' : 'none'}`);

  // the labels of rows that didn't change ("Mon", "Dec 4") must not set up a date formatter each: that was nearly all of a status change's work
  const made = page(`const was = Date.prototype.toLocaleDateString, Real = Intl.DateTimeFormat; let n = 0;
    Date.prototype.toLocaleDateString = function (...a) { n++; return was.apply(this, a); };
    Intl.DateTimeFormat = new Proxy(Real, { construct: (F, a) => (n++, new F(...a)), apply: (F, self, a) => (n++, F(...a)) });
    try { await call('t28'); await until(() => !unread('sidebar', 't28') && !unread('Threads screen', 't28'), 'the dot to go'); return n; }
    finally { Date.prototype.toLocaleDateString = was; Intl.DateTimeFormat = Real; }`);

  const failures = [];
  if (made > 20) failures.push(`one changed thread set up ${made} date formatters, one for nearly every row`);
  ['sidebar', 'Threads screen'].forEach((list, i) => {
    const mine = `t${2 + i}`, other = `t${8 + i}`;
    const r = page(`const list = ${JSON.stringify(list)}, el = link(list, '${mine}'), was = new Set(rows(list)); el.focus();
      await call('${other}'); await until(() => !unread(list, '${other}'), 'the other row to lose its dot'); await sleep(100);
      const kept = document.activeElement === el;
      await call('${mine}'); await until(() => !unread(list, '${mine}'), 'the focused row to lose its dot'); await sleep(100);
      return { kept, own: document.activeElement === link(list, '${mine}'), fresh: rows(list).filter(x => !was.has(x)).length };`);
    if (!r.kept) failures.push(`${list}: the focused row lost keyboard focus when another thread changed`);
    if (!r.own) failures.push(`${list}: the focused row lost keyboard focus when its own thread changed`);
    if (r.fresh > 4) failures.push(`${list}: ${r.fresh} rows were rebuilt for 2 changed threads`); // 2, plus a couple whose "2h ago" ticked over meanwhile
  });
  // what the kept rows must not break
  const works = page(`const bad = [], check = (ok, what) => ok || bad.push(what), q = document.querySelector('.side-q');
    // rename: the field survives another thread's change, and the new name shows in both lists. t5's row was built several status events ago
    link('sidebar', 't5').parentElement.querySelector('.ren').click();
    const f = document.querySelector('.ren-field'); f.value = 'Renamed by hand';
    await call('t30'); await sleep(300);
    check(f.isConnected && document.activeElement === f, 'a status change closed the rename field');
    f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await sleep(50);
    check(link('sidebar', 't5')?.textContent.includes('Renamed by hand'), 'the old name came back right after renaming');
    await sleep(500);
    for (const l of ['sidebar', 'Threads screen']) check(link(l, 't5')?.textContent.includes('Renamed by hand'), l + ': the new name is missing');
    check(!unread('sidebar', 't30'), 'a change held back by the rename never showed');
    // search
    q.value = 'renamed by'; q.dispatchEvent(new Event('input')); await sleep(100);
    check(rows('sidebar').length === 1, 'search shows ' + rows('sidebar').length + ' rows, not 1');
    q.value = ''; q.dispatchEvent(new Event('input')); await sleep(100);
    check(rows('sidebar').length === ${N} && rows('sidebar')[0] === link('sidebar', 't0'), 'clearing the search did not bring the list back in order');
    // By project: a folder opened by hand stays open, with its rows, when a thread inside it changes
    [...document.querySelectorAll('.side-sort button')].find(b => b.textContent === 'By project').click(); await sleep(100);
    const d = document.querySelector('.side-threads .tfolder'), id = d?.querySelector('a').getAttribute('href').split('/').pop();
    check(document.querySelectorAll('.side-threads .tfolder').length === 6, 'By project does not show 6 folders');
    d.querySelector('summary').click(); await sleep(100);
    const inside = d.querySelectorAll('a').length; await call(id); await until(() => !unread('sidebar', id), 'the row in the folder to lose its dot');
    const after = link('sidebar', id).closest('.tfolder');
    check(after === d && d.open && d.querySelectorAll('a').length === inside, 'the open folder was rebuilt, closed or lost rows');
    // the open thread's highlight follows you
    for (const x of ['t0', 't6']) { location.hash = link('sidebar', x).getAttribute('href'); await sleep(500);
      const on = [...document.querySelectorAll('.side-t.on a')].map(a => a.getAttribute('href').split('/').pop()).join();
      check(on === x, 'thread ' + x + ' is open but the highlight is on ' + (on || 'nothing')); }
    // one machine's own Threads screen draws through the same code
    localStorage.setItem('hub.sort', 'history'); location.hash = link('sidebar', 't0').getAttribute('href').replace(/\\/t\\/.*/, '');
    await until(() => rows('Threads screen').length === ${N}, 'the machine screen'); await sleep(300);
    const m = link('Threads screen', 't10'); m.focus(); await call('t50'); await until(() => !unread('Threads screen', 't50'), 'the machine screen to change');
    check(document.activeElement === m, 'the machine screen dropped keyboard focus when another thread changed');
    return bad;`);
  failures.push(...works);
  // a rename on a slow line: the old name never comes back, whatever is fetched or streamed while the new one is being saved
  const SLOW = `const real = window.fetch, slow = (test, ms) => { window.fetch = async (u, o) => { const hit = test(String(u), o); if (hit === 'late') { const r = await real(u, o); await sleep(ms); return r; } if (hit) await sleep(ms); return real(u, o); }; };
    const rename = async (list, id, name, meanwhile) => { // → the names its row showed from Enter on
      link(list, id).parentElement.querySelector('.ren').click();
      const f = document.querySelector('.ren-field'); f.value = name; await meanwhile?.(); f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      const seen = new Set(), end = performance.now() + 2600; while (performance.now() < end) { seen.add(link(list, id)?.textContent.includes(name) ?? 'no row'); await sleep(15); }
      window.fetch = real; return [...seen]; };`;
  for (const [i, list] of ['sidebar', 'Threads screen'].entries()) {
    const id = `t${12 + i}`, others = [`t${32 + i}`, `t${34 + i}`];
    const seen = page(`${SLOW} location.hash = '#/threads'; await until(() => link('Threads screen', '${id}'), 'the Threads screen');
      slow((u, o) => o?.method === 'PATCH', 900);
      return rename('${list}', '${id}', 'Slow new name ${i}', async () => { await call('${others[0]}'); await sleep(200); setTimeout(() => call('${others[1]}'), 400); });`);
    if (seen.join() !== 'true') failures.push(`${list}: the old name flashed back while a rename was being saved`);
  }
  // on a phone there is no live stream there: a list asked for before the rename and answered after it must not win
  ab('set', 'viewport', '390', '844'); ab('reload');
  const phone = page(`${SLOW} await until(() => link('Threads screen', 't14'), 'the phone list'); await call('t36'); let asked = false; // (an answer equal to the last one isn't drawn)
    slow(u => /all\\/threads/.test(u) && (asked = true) && 'late', 700); await until(() => asked, 'a poll');
    return rename('Threads screen', 't14', 'Phone new name');`);
  if (phone.join() !== 'true') failures.push('phone: the old name flashed back from a list asked for before the rename');
  ab('set', 'viewport', '1280', '800');

  // Machines: a number that moves redraws the inside of a card, never the card you're on
  const machines = page(`location.hash = '#/'; const card = () => document.querySelector('#app main a.machine'); await until(card, 'the machine card'); await sleep(500);
    const el = card(), real = window.fetch; el.focus();
    // a thread changes while Refresh is under way: its answer may be too old then, but the tap must still bring the new number
    window.fetch = async (u, o) => { const r = await real(u, o); if (!/\\/devices/.test(String(u))) return r; if (/fresh/.test(u)) { await call('t40'); await until(() => !unread('sidebar', 't40'), 'the change during Refresh'); } const ds = await r.json(); for (const d of ds) if (d.info) d.info.projects = 4321; return new Response(JSON.stringify(ds), { headers: { 'content-type': 'application/json' } }); };
    document.querySelector('[aria-label="Refresh"]').click(); const tapped = performance.now(); await until(() => /4321 projects/.test(card()?.textContent), 'the new number'); window.fetch = real;
    return [document.activeElement === el, el.isConnected, performance.now() - tapped];`);
  if (machines.pop() > 4000) failures.push('Machines: Refresh did nothing because a thread changed meanwhile; only the next poll showed the new number');
  if (machines.join() !== 'true,true') failures.push('Machines: the card lost keyboard focus when a number on it changed');
  assert.equal(failures.length, 0, failures.join('\n'));
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});
