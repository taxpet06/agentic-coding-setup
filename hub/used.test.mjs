// node --test hub/used.test.mjs : 'What you use', the count per feature per day. Its hub is a throwaway one with made-up numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { FEATURES, THEMES } from './public/status.js';
import { checkUsed, checkUsedRaw, usedAdd, usedKeep, usedMerge, usedNote, usedRaw, usedRows } from './lib.mjs';
import { stopAndRemove } from './testhub.mjs';

const day = n => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10); // day 0 is 2026-01-01
const fill = (n, counts) => { let u = {}; for (let i = 0; i < n; i++) u = usedAdd(u, counts, day(i)); return u; };

test('only listed features and sane counts are taken', () => {
  assert.deepEqual(checkUsed({ star: 2, 'theme:dark': 1 }), { star: 2, 'theme:dark': 1 });
  for (const bad of [{ star: 1, secret: 1 }, { constructor: 1 }, JSON.parse('{"__proto__":1}'), { star: 0 }, { star: -1 }, { star: 1.5 }, { star: '3' }, { star: 1001 }, { star: null }, {}, [], null, 'star'])
    assert.equal(checkUsed(bad), null, JSON.stringify(bad));
});

test('every feature in the list is counted somewhere in app.js, and app.js counts nothing else', () => {
  const app = fs.readFileSync(path.join(import.meta.dirname, 'public/app.js'), 'utf8');
  const calls = new Set([...app.matchAll(/\bused\('([^']+)'\)|\bcountSearch\([^,]+, '([^']+)'\)/g)].map(m => m[1] ?? m[2]));
  const screens = ['machines', 'threads', 'projects', 'accounts', 'night', 'files', 'settings', 'learn', 'learn-review', 'memory', 'thread', 'file']; // route() names these by the page
  assert.deepEqual([...calls, ...screens].sort(), Object.keys(FEATURES).filter(k => !k.startsWith('theme:')).sort());
  assert.deepEqual(Object.keys(FEATURES).filter(k => k.startsWith('theme:')), Object.keys(THEMES).map(k => `theme:${k}`));
});

test('counts add up within a day, start again the next day, and leave after 60 days', () => {
  let u = usedAdd(usedAdd({}, { star: 2 }, day(0)), { star: 1, fork: 1 }, day(0));
  assert.deepEqual(u.days, { [day(0)]: { star: 3, fork: 1 } });
  u = usedAdd(u, { star: 1 }, day(1));
  assert.deepEqual([u.since, u.days], [day(0), { [day(0)]: { star: 3, fork: 1 }, [day(1)]: { star: 1 } }]);
  assert.deepEqual(Object.keys(usedAdd(u, { star: 1 }, day(59)).days), [day(0), day(1), day(59)], 'the 60th day still has the first');
  assert.deepEqual(Object.keys(usedAdd(u, { star: 1 }, day(60)).days), [day(1), day(60)]);
  const off = { ...u, on: false };
  assert.equal(usedAdd(off, { star: 1 }, day(2)), off, 'switched off: nothing is added');
  const at = (today, id = 'star') => usedRows(u, today).find(r => r.id === id);
  assert.deepEqual([at(day(29)).n, at(day(30)).n, at(day(31)).n, at(day(31)).ever], [4, 1, 0, true]);
});

test('the ideas step hears about it only after 7 days with counts, and only about features old enough to judge', () => {
  assert.equal(usedNote({}, day(0)), '');
  assert.equal(usedNote(fill(6, { star: 3, fork: 1 }), day(5)), '');
  let u = fill(7, { star: 3, fork: 1 });
  const note = usedNote(u, day(6));
  assert.match(note, /counted since 2026-01-01\): Star a file 21, Fork thread 7\. Not used in that time: .*Dictation.*Riso theme/);
  for (const said of [/hard to find, or simply new/, /At most one of the five ideas/, /always a question for the owner under 'For you': never put it in the ideas file/]) assert.match(note, said);
  assert.equal(usedNote({ ...u, on: false }, day(6)), '');
  assert.equal(usedNote(u, day(60)), '', 'old counts say nothing about now');
  // a feature that joined the list on day 7
  delete u.known.dictation; u = usedAdd(u, { star: 1 }, day(7));
  const fresh = n => usedRows(u, day(n)).find(r => r.id === 'dictation').fresh;
  assert.deepEqual([fresh(7), fresh(20), fresh(21)], [true, true, false]);
  assert.doesNotMatch(usedNote(u, day(20)), /Dictation/); assert.match(usedNote(u, day(21)), /Dictation/);
});

test('two machines add up: same day, different days, a feature only one knows; off here means no note', () => {
  const a = { on: true, since: day(3), known: { star: day(3), fork: day(3) }, days: { [day(3)]: { star: 1 }, [day(4)]: { star: 2, fork: 1 } } };
  const b = { on: true, since: day(1), known: { star: day(1), dictation: day(5) }, days: { [day(1)]: { star: 5 }, [day(4)]: { star: 10, dictation: 1 } } };
  const both = { on: true, since: day(1), known: { star: day(1), fork: day(3), dictation: day(5) }, days: { [day(1)]: { star: 5 }, [day(3)]: { star: 1 }, [day(4)]: { star: 12, fork: 1, dictation: 1 } } };
  const was = structuredClone([a, b]);
  assert.deepEqual(usedMerge(a, [b]), both); assert.deepEqual(usedMerge(b, [a]), both, 'whichever machine works at night');
  assert.deepEqual([a, b], was, 'neither is changed');
  assert.deepEqual(usedMerge({}, [a]), a, 'nothing counted here yet');
  assert.deepEqual(usedMerge(a, [{ ...b, on: false }]), a, 'switched off there: left out');
  assert.equal(usedNote(usedMerge({ ...a, on: false }, [fill(9, { star: 1 })]), day(8)), '', 'switched off here: no note at all');
});

test('the 7 days are counted across machines, and a day both have is one day', () => {
  const on = (...ds) => ds.reduce((u, d) => usedAdd(u, { star: 1 }, day(d)), {});
  assert.equal(usedNote(on(0, 1, 2, 3), day(6)), '');
  assert.equal(usedNote(usedMerge(on(0, 1, 2, 3), [on(3, 4, 5)]), day(6)), '', '7 counts on 6 days');
  assert.match(usedNote(usedMerge(on(0, 1, 2, 3), [on(4, 5, 6)]), day(6)), /counted since 2026-01-01\): Star a file 7\./);
});

test('another machine’s answer: a good one is kept, off or cleared drops the copy, anything else changes nothing', () => {
  const good = fill(3, { star: 1 }), saved = usedKeep({}, { taxman: good }, day(3)), keep = (answer, today = day(3)) => usedKeep(saved, { taxman: answer }, today);
  assert.deepEqual(saved, { taxman: good });
  const later = usedAdd(good, { fork: 1 }, day(4));
  assert.deepEqual(keep(later), { taxman: later }, 'its day may already be tomorrow');
  assert.deepEqual(keep(usedAdd({}, { star: 1000 }, day(3))).taxman.days, { [day(3)]: { star: 1000 } });
  for (const gone of [{ on: false }, usedRaw({ ...good, on: false }), usedRaw({})]) assert.deepEqual(keep(gone), {}, JSON.stringify(gone));
  const many = Object.fromEntries(Array.from({ length: 61 }, (_, i) => [day(i - 58), { star: 1 }]));
  for (const bad of [null, 'on', [], {}, { on: 'false' }, { on: true, since: day(0), rows: [] }, { ...good, on: 1 }, { ...good, since: null }, { ...good, since: '2026-02-30' }, { ...good, known: null }, { ...good, known: { secret: day(0) } },
    { ...good, known: { star: 'soon' } }, { ...good, days: [] }, { ...good, days: { [day(0)]: { star: 1, 'my-thread-title': 1 } } }, { ...good, days: { [day(0)]: { star: 1.5 } } }, { ...good, days: { [day(0)]: null } },
    { ...good, days: { '2026-02-30': { star: 1 } } }, { ...good, days: { [day(9)]: { star: 1 } } }, { ...good, days: many }, { ...good, days: JSON.parse('{"__proto__":{"star":1}}') }]) {
    assert.equal(checkUsedRaw(bad, day(3)), null, JSON.stringify(bad)); assert.deepEqual(keep(bad), saved);
  }
  assert.deepEqual(Object.keys(usedKeep(saved, {}, day(61)).taxman.days), [day(2)], 'days past 60 go while it is off'); assert.deepEqual(usedKeep(saved, {}, day(62)), {});
  // a feature that left the list stays in the file for 60 days; it must not get the whole answer refused
  const raw = usedRaw({ ...good, known: { ...good.known, retired: day(0) }, days: { ...good.days, [day(1)]: { star: 1, retired: 4 }, [day(2)]: { retired: 1 } } });
  assert.deepEqual([raw.known, raw.days], [good.known, { [day(0)]: { star: 1 }, [day(1)]: { star: 1 } }]); assert.ok(checkUsedRaw(raw, day(3)));
});

const hasBrowser = spawnSync('agent-browser', ['--version'], { stdio: 'ignore' }).status === 0;
async function hub(t, seed) {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-used-')), state = path.join(T, 'state'), file = path.join(state, 'used.json'), base = `http://127.0.0.1:${port}/`;
  fs.mkdirSync(state); fs.mkdirSync(path.join(T, 'home')); fs.mkdirSync(path.join(T, 'repo'));
  if (seed) fs.writeFileSync(file, JSON.stringify(seed));
  const child = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: path.join(T, 'home'), HUB_DIR: path.join(T, 'repo'), HUB_PORT: String(port), HUB_STATE: state, HUB_NTFY_TOPIC: '' }, stdio: 'ignore' });
  t.after(() => stopAndRemove(T, child));
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const call = (method, body, headers) => fetch(`${base}api/used`, { method, headers: { connection: 'close', 'content-type': 'application/json', ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) }).then(async r => ({ status: r.status, ...await r.json() }));
  return { base, call, T, read: () => JSON.parse(fs.readFileSync(file, 'utf8')), days: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).days ?? {}; } catch { return {}; } } };
}

test('the hub refuses what it does not know, trims old days, and stores nothing while switched off', { timeout: 30_000 }, async t => {
  const x = await hub(t, { on: true, since: '2020-01-01', known: {}, days: { '2020-01-01': { star: 9 } } });
  assert.equal((await x.call('POST', { star: 1, 'my-thread-title': 1 })).status, 400);
  assert.equal((await x.call('POST', { star: 1, pad: 'x'.repeat(9000) })).status, 413);
  assert.equal((await x.call('POST', { star: 1 }, { origin: 'http://elsewhere.test' })).status, 403);
  assert.deepEqual(x.days(), { '2020-01-01': { star: 9 } }, 'nothing refused was stored');
  assert.equal((await x.call('POST', { star: 2 })).status, 200);
  assert.deepEqual(Object.values(x.days()), [{ star: 2 }], 'today only: the old day is gone');
  assert.equal((await x.call('GET')).rows[0].n, 2);
  const raw = () => fetch(`${x.base}api/used?raw=1`, { headers: { connection: 'close' } }).then(r => r.json()), { on, since, known, days } = x.read();
  assert.deepEqual(await raw(), { on, since, known, days }, 'what another hub reads');
  assert.equal((await x.call('PUT', { on: 'no' })).status, 400);
  assert.equal((await x.call('PUT', { on: false })).on, false);
  assert.equal((await fetch(`${x.base}api/version`, { headers: { connection: 'close' } }).then(r => r.json())).counting, false);
  assert.deepEqual(await raw(), { on: false }, 'switched off: no numbers leave');
  await x.call('POST', { star: 5 });
  assert.deepEqual(Object.values(x.days()), [{ star: 2 }]);
  const cleared = await x.call('DELETE');
  assert.deepEqual([cleared.on, cleared.since, x.read()], [false, null, { on: false }], 'Clear keeps the switch where it was');
});

test('using two features counts those two; switched off, or in a test browser that did not ask, nothing is sent', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const x = await hub(t), session = `hub-used-${process.pid}`;
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 });
    const out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  t.after(() => spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }));
  // posts: what the page sent to /api/used; hide(): the app goes to the background, which sends at once
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms));
    const until = async f => { for (let i = 0; i < 80 && !await f(); i++) await wait(100); return !!await f(); };
    if (!window.posts) { window.posts = []; const real = window.fetch; window.fetch = (u, o) => { if (u === '/api/used' && o?.method === 'POST') posts.push(JSON.parse(o.body)); return real(u, o); }; }
    const hide = async () => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); delete document.visibilityState; await wait(300); };
    const go = async hash => { location.hash = hash; await wait(300); }; ${body} })()`).result;
  const file = `#/d/${encodeURIComponent((await fetch(`${x.base}api/devices`, { headers: { connection: 'close' } }).then(r => r.json())).find(d => d.self).id)}/file?path=${encodeURIComponent(path.join(x.T, 'notes.md'))}`;
  fs.writeFileSync(path.join(x.T, 'notes.md'), '# Notes\n\nA line.\n');
  const useTwo = `await go(${JSON.stringify(file)}); const star = await until(() => document.querySelector('.btn.star')) && document.querySelector('.btn.star');
    if (star.getAttribute('aria-pressed') === 'true') { star.click(); await wait(300); }
    star.click(); await wait(400); await go('#/projects');`;
  ab('open', x.base); ab('set', 'viewport', '1280', '800');

  await t.test('a test browser that did not ask: nothing', () => {
    assert.deepEqual(page(`await wait(500); ${useTwo} await hide(); return posts;`), []);
    assert.deepEqual(x.days(), {});
  });
  await t.test('Star and the Projects screen: one each, in one request, with the theme once', () => {
    page(`localStorage.setItem('hub.countTest', '1'); return 1;`); ab('open', `${x.base}?again#/`); // the address says Machines: a plain one reopens the last section
    const posts = page(`await until(() => fetch('/api/version').then(r => r.ok)); await until(() => localStorage.getItem('hub.themeDay')); ${useTwo} const before = posts.length; await hide(); await hide(); return [before, posts];`);
    assert.equal(posts[0], 0, 'nothing leaves before a minute, or the app being hidden');
    assert.equal(posts[1].length, 1);
    const { star, projects, ...rest } = posts[1][0], themes = Object.entries(rest).filter(([k]) => k.startsWith('theme:'));
    assert.deepEqual([star, projects, themes.map(([, n]) => n)], [1, 1, [1]]);
    assert.deepEqual(Object.keys(rest).filter(k => !k.startsWith('theme:')).sort(), ['file', 'machines'], 'the pages passed on the way, and nothing else');
    assert.deepEqual(Object.values(x.days()), posts[1]);
  });
  await t.test('Settings: closed at first, the counts, and the switch and Clear do what they say', () => {
    const got = page(`await go('#/settings'); const box = document.querySelector('.use'); await until(() => box.offsetParent);
      const out = [box.open]; box.querySelector('summary').click(); await until(() => box.querySelector('.use-row'));
      out.push([...box.querySelectorAll('.use-row')].some(r => r.textContent === 'Star a file1'), box.textContent.includes('Not used yet'));
      const sw = box.querySelector('.switch'), btn = box.querySelector('.btn'); posts.length = 0;
      sw.focus(); sw.click(); await wait(500); out.push(document.activeElement === sw, box.querySelector('.meta').textContent.endsWith('counting is off'));
      await go('#/projects'); await go('#/threads'); await hide(); out.push(posts.length);
      await go('#/settings'); const b2 = await until(() => document.querySelector('.use')?.offsetParent) && document.querySelector('.use'); b2.querySelector('summary').click(); await wait(300);
      const clear = b2.querySelector('.btn'); clear.click(); out.push(clear.textContent, b2.querySelectorAll('.use-row').length > 0); clear.click(); await until(() => !b2.querySelector('.use-row'));
      return [...out, clear.textContent, clear.disabled, b2.querySelector('.switch').checked];`);
    assert.deepEqual(got, [false, true, true, true, true, 0, 'Clear all counts?', true, 'Clear', true, false]);
    assert.deepEqual(x.read(), { on: false });
  });
});
