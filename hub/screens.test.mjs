// node --test hub/screens.test.mjs : small things that broke on a real screen, each checked in a real browser on a throwaway hub.
// Its own file so its shares run beside those of test.mjs (shares.mjs). Needs agent-browser (skipped where it isn't installed).
import { test } from './shares.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { answersText, textSize } from './public/status.js';
import { learnCards } from './lib.mjs';
import { stopAndRemove } from './testhub.mjs';

const hasBrowser = spawnSync('agent-browser', ['--version'], { stdio: 'ignore' }).status === 0;

test('screens recover and make room', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-screens-')), session = `hub-screens-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 });
    const out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms));
    const until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); }; ${body} })()`).result;
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const self = (await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self).id;
  ab('open', base); ab('set', 'viewport', '1280', '800');

  await t.test('the new-thread form fits a 320 px phone', () => {
    ab('set', 'viewport', '320', '568');
    assert.deepEqual(page(`location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}?new`)}; await until(() => document.querySelector('form.new .new-end'));
      const right = x => x.getBoundingClientRect().right; return [document.documentElement.scrollWidth, right(document.querySelector('.new-end')) <= right(document.querySelector('form.new'))];`), [320, true]);
    ab('set', 'viewport', '1280', '800'); page(`location.hash = '#/'; await wait(300);`);
  });
  await t.test('the desktop sidebar has nothing wider than itself', () => {
    assert.equal(page(`await until(() => document.querySelector('.side-q')?.offsetWidth); return side.scrollWidth - side.clientWidth;`), 0);
  });
  await t.test('a failed or waiting mark in a list keeps its own colour', () => {
    assert.deepEqual(page(`const box = document.createElement('div'), lead = k => '<span class="lead ' + k + '"><svg class="i sm st-ic ' + k + '"></svg></span>';
      box.innerHTML = ['failed', 'ask'].map(k => lead(k) + '<div class="group"><div class="row">' + lead(k) + '</div></div>').join('');
      document.body.append(box); await wait(400); const c = [...box.querySelectorAll('svg')].map(x => getComputedStyle(x).color); box.remove(); return [c[0] === c[1], c[2] === c[3], c[0] !== c[2]];`), [true, true, true]);
  });
  await t.test('the menu closes when the page changes under it (a phone’s back swipe)', () => {
    assert.equal(page(`location.hash = '#/threads'; await wait(500);
      [...document.querySelectorAll('.logo-btn')].find(b => b.offsetParent).click(); await wait(300);
      if (!document.querySelector('.orbit')) return 'never opened';
      location.hash = '#/projects'; return await until(() => !document.querySelector('.orbit')) ? 'closed' : 'stayed open';`), 'closed');
  });
  await t.test('the Night screen comes back after a failed poll, even when nothing changed meanwhile', () => {
    assert.equal(page(`location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}/night`)}; await wait(7000); // past its second poll, so it has settled
      const real = window.fetch, off = () => document.querySelector('#app main').innerText.includes('test: offline');
      window.fetch = (u, o) => String(u).endsWith('/night') ? Promise.reject(new TypeError('test: offline')) : real(u, o);
      const failed = await until(off); window.fetch = real;
      return !failed ? 'no error shown' : await until(() => !off()) ? 'back' : 'stuck';`), 'back');
  });
  await t.test('Time zone: the 400 zones are worked out only when the list opens, and a picked one keeps its name after a reload', () => {
    assert.deepEqual(page(`location.hash = '#/threads'; await wait(200); location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}/night`)};
      const btn = () => document.querySelector('.pk-btn[aria-label="Time zone"]'); if (!await until(btn)) return 'no picker';
      const before = [btn().textContent.startsWith('Automatic'), document.querySelectorAll('.pk-o').length]; btn().click(); const all = document.querySelectorAll('.pk-o').length > 300;
      const q = btn().parentElement.querySelector('input'); q.value = 'bucharest'; q.dispatchEvent(new Event('input')); [...btn().parentElement.querySelectorAll('.pk-o')].find(o => /^Bucharest/.test(o.textContent)).click();
      await until(() => /^Bucharest/.test(btn().textContent)); return [...before, all];`), [true, 0, true]);
    ab('reload');
    assert.match(page(`const btn = () => document.querySelector('.pk-btn[aria-label="Time zone"]'); await until(btn); return btn().textContent;`), /^Bucharest · GMT[+]/);
  });
  await t.test('a repeating row’s nights: quick taps all count, focus stays, the last one can’t go, and the switch keeps them', async () => {
    const got = page(`location.hash = '#/threads'; await wait(200); location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}/night`)};
      const line = () => document.querySelector('[data-nights="research"]'), day = d => document.querySelector('[data-nights="research/' + d + '"]'), state = () => fetch('/api/night').then(r => r.json()), days = async () => (await state()).builtins.find(b => b.kind === 'research').days;
      if (!await until(line)) return 'no line';
      const before = line().textContent, e = (await state()).evening, keep = (e + 1) % 7; line().focus(); line().click();
      const big = [...document.querySelectorAll('.days button')].map(b => b.offsetWidth >= 44 && b.offsetHeight >= 44 && b.getAttribute('aria-pressed') === 'true');
      for (const d of [0, 1, 2, 3, 4, 5, 6].filter(d => d !== keep)) { day(d).focus(); day(d).click(); }
      const focus = document.activeElement === day([0, 1, 2, 3, 4, 5, 6].filter(d => d !== keep).at(-1)); day(keep).click();
      let saved; for (let i = 0; i < 40 && (saved = await days())?.length !== 1; i++) await wait(100);
      await wait(500); const word = line().textContent, names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      line().closest('.nights').previousElementSibling.querySelector('.switch').click(); await wait(500);
      return [before, big, focus, saved[0] === keep, word === names[keep] + 's · Next: ' + names[keep] + ' night', (await days())[0] === keep, line().textContent === names[keep] + 's', line().getAttribute('aria-expanded')];`);
    assert.deepEqual(got, ['Every night', Array(7).fill(true), true, true, true, true, true, 'true']);
  });
  await t.test('Merge now asks first, names each project, goes away when a step is switched off, and shows the result', () => {
    assert.deepEqual(page(`const real = window.fetch, posts = [];
      const run = { key: '2026-01-02', branch: 'night/2026-01-02', status: 'reported', startAt: 1, wakeAt: 2, endedAt: 2, tz: 'UTC', trees: { '/r/hub': '/w/1', '/r/recipes': '/w/2' }, forYou: [],
        steps: [{ id: 'a', title: 'A step', status: 'done', commit: { commits: 1 }, summary: '## What I did\\n\\nThe <b>menu</b> in app.js opens faster now. It took 2 s before.', summaryBody: '## What I did\\n\\nThe <b>menu</b> in app.js opens faster now. It took 2 s before.', assumptions: ['the existing menu pattern was the right fit'] }], mergeCheck: { '/r/hub': { state: 'clean', commits: 28, tests: { pass: 146, fail: 0 } }, '/r/recipes': { state: 'clean', commits: 1 } } };
      let merge = [{ path: '/r/hub', name: 'hub', push: true, text: 'Merges cleanly' }, { path: '/r/recipes', name: 'recipes', push: false, text: 'Merges cleanly' }];
      const reply = v => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });
      window.fetch = async (u, o) => {
        if (/night\\/merge$/.test(u)) { posts.push(JSON.parse(o.body)); merge = []; run.mergeRun = { at: 1, endedAt: 2, repos: { '/r/hub': { state: 'done', commits: 28, pushed: true }, '/r/recipes': { state: 'done', commits: 1, pushed: null } } }; return reply({ mergeRun: run.mergeRun }); }
        return /night\\?key=/.test(u) ? reply({ settings: {}, brief: { state: 'off' }, hub: '/r/hub', recurring: [], builtins: [], tasks: [], accounts: [], runs: [], run, merge, preview: false, declined: [], now: 1 }) : real(u, o);
      };
      try {
        location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}/night?key=2026-01-02`)};
        const btn = x => [...document.querySelectorAll('#app main .btn')].find(b => b.textContent === x && b.offsetParent), text = () => document.querySelector('#app main').innerText;
        if (!await until(() => btn('Merge now'))) return 'no button';
        const folded = document.querySelector('.nstep:not([open])'), out = [folded.querySelector('.nbody') === null];
        folded.querySelector('summary').click(); await until(() => folded.querySelector('.nbody')); out.push(folded.open && !!folded.querySelector('.nbody'));
        const assumptions = folded.querySelector('.assumptions'); out.push(!!assumptions && !assumptions.open); assumptions.querySelector('summary').click(); await until(() => assumptions.open); out.push(assumptions.open && assumptions.innerText.includes('existing menu pattern'));
        run.steps[0].summary = '## What I did\\n\\nChanged during repaint.'; run.steps[0].summaryBody = run.steps[0].summary;
        await until(() => document.querySelector('.nstep[open] .said')?.textContent.includes('Changed during repaint.'));
        out.push(document.querySelector('.nstep[open]').open && !!document.querySelector('.nstep[open] .nbody'));
        const keep = () => document.querySelector('.switch[aria-label="Keep A step"]');
        keep().click(); out.push(!!btn('Merge now'), text().includes('Merge now is off: 1 step is switched off')); keep().click();
        btn('Merge now').click(); out.push([...document.querySelectorAll('[aria-label="Merge now"][role=group] .row .meta')].map(m => m.textContent).join(' / '), posts.length);
        btn('Merge and push').click(); await until(() => text().includes('Merged 28 commits and pushed'));
        return [...out, posts.length, text().includes('Merged 28 commits and pushed'), !!btn('Review and merge')];
      } finally { window.fetch = real; }`), [true, true, true, true, true, false, true, 'No agent looks at it first. / 28 commits · 146 tests passed · will be pushed to GitHub / 1 commit · no tests were run · stays on this machine', 0, 1, true, false]);
  });
  await t.test('phone and desktop: the switch above Review and merge changes the button and what it sends, is remembered, and is gone when there is nothing to review', () => {
    const at = JSON.stringify(`#/d/${encodeURIComponent(self)}/night?key=2026-01-05`);
    // sent[]: what the button posted. The post is refused, so the page stays where it is
    const setup = `const real = window.fetch, sent = [], run = { key: '2026-01-05', branch: 'night/2026-01-05', status: 'reported', startAt: 1, wakeAt: 2, endedAt: 2, tz: 'UTC', trees: { '/r/hub': '/w/1' }, forYou: [], steps: [{ id: 'a', title: 'A step', status: 'done', commit: { commits: 1 }, summary: 'Done.' }], mergeCheck: {} };
      const reply = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
      window.fetch = async (u, o) => /night\\/review$/.test(u) ? (sent.push(JSON.parse(o.body)), reply({ error: 'test: not now' }, 409)) : /night\\?key=/.test(u) ? reply({ settings: {}, brief: { state: 'off' }, hub: '/r/hub', recurring: [], builtins: [], tasks: [], accounts: [], runs: [], run, merge: [], preview: false, declined: [], now: 1 }) : real(u, o);
      const sw = () => document.querySelector('label.row:has(.switch)'), auto = () => sw()?.querySelector('.switch'), review = () => [...document.querySelectorAll('.night-acts .btn')].find(b => b.textContent.startsWith('Review')), keep = () => document.querySelector('.switch[aria-label="Keep A step"]');
      const send = async () => { const n = sent.length; review().click(); await until(() => sent.length > n && !review().disabled); return sent.at(-1); };
      location.hash = '#/threads'; await wait(200); location.hash = ${at};`;
    for (const [w, h] of [['390', '844'], ['1280', '800']]) {
      ab('set', 'viewport', w, h);
      assert.deepEqual(page(`${setup} try { if (!await until(review)) return 'no button';
        const out = [auto().checked, sw().innerText.split('\\n')[0], sw().offsetHeight >= 44, sw().getBoundingClientRect().bottom <= review().getBoundingClientRect().top, sw().querySelector('.name').scrollWidth <= sw().querySelector('.name').clientWidth, document.documentElement.scrollWidth, review().textContent, await send()];
        sw().click(); out.push(auto().checked, review().textContent, await send()); keep().click(); out.push(review().textContent, await send()); keep().click(); return out;
      } finally { window.fetch = real; }`),
      [false, 'Merge by itself if the review finds nothing serious', true, true, true, Number(w), 'Review and merge', { key: '2026-01-05', drop: [] }, true, 'Review, then merge', { key: '2026-01-05', drop: [], auto: true }, 'Review, then merge (1 left out)', { key: '2026-01-05', drop: ['a'], auto: true }], w);
      ab('reload');
      assert.deepEqual(page(`${setup} try { if (!await until(review)) return 'no button'; const out = [auto().checked, review().textContent]; sw().click(); out.push(auto().checked, review().textContent);
        run.landed = true; location.hash = '#/threads'; await wait(200); location.hash = ${at}; await until(() => document.querySelector('#app main').innerText.includes('Already merged.')); return [...out, !!sw(), !!review()];
      } finally { window.fetch = real; }`), [true, 'Review, then merge', false, 'Review and merge', false, false], `${w} after a reload`);
    }
  });
  await t.test('phone: what each computer needs is one closed line with a command to copy, and its lines leave while you look', () => {
    ab('set', 'viewport', '390', '844');
    assert.deepEqual(page(`const real = window.fetch, clip = navigator.clipboard.writeText, copied = []; navigator.clipboard.writeText = async x => { copied.push(x); };
      const run = { key: '2026-01-04', branch: 'night/2026-01-04', status: 'reported', startAt: 1, wakeAt: 2, endedAt: 2, tz: 'UTC', trees: { '/r/hub': '/w/1' }, forYou: [], steps: [{ id: 'a', title: 'A step', status: 'done', commit: { commits: 1 }, summary: 'Done.' }], mergeCheck: { '/r/hub': { state: 'clean', commits: 2, tests: { pass: 146, fail: 0 } } } };
      let merge = [{ path: '/r/hub', name: 'hub', push: true, text: 'Merges cleanly' }], computers = { text: 'After merging: 1 computer needs a command', lines: ['laptop: run ./bootstrap.sh in Git Bash', 'The others do it by themselves'], cmd: true, warn: false };
      window.fetch = async (u, o) => /night\\?key=/.test(u) ? new Response(JSON.stringify({ settings: {}, brief: { state: 'off' }, hub: '/r/hub', recurring: [], builtins: [], tasks: [], accounts: [], runs: [], run, merge, computers, preview: false, declined: [], now: 1 }), { headers: { 'content-type': 'application/json' } }) : real(u, o);
      try {
        location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}/night?key=2026-01-04`)};
        const fold = () => document.querySelector('#app main details.computers'), head = () => fold()?.querySelector('summary'), text = () => document.querySelector('#app main').innerText, items = () => [...fold().querySelectorAll('li')].map(x => x.textContent);
        if (!await until(fold)) return 'no fold';
        const out = [fold().open, head().textContent, head().offsetHeight >= 44, document.documentElement.scrollWidth];
        head().focus(); head().click(); await until(() => fold().open); const copy = () => fold().querySelector('.fix .act'); out.push(items(), copy().offsetHeight >= 44, document.documentElement.scrollWidth); copy().click(); await until(() => copied.length); out.push(copied[0]);
        // merged: the same place, still open and with focus where it was
        head().focus(); merge = []; run.landed = true; computers = { text: '1 computer still needs a command', lines: ['laptop: run ./bootstrap.sh in Git Bash'], cmd: true, warn: true };
        await until(() => /still needs/.test(head()?.textContent)); out.push(fold().open, document.activeElement === head(), items().length, document.documentElement.scrollWidth);
        computers = { text: 'Nothing to do on your computers.', lines: [], cmd: false, warn: false }; const at = location.hash; location.hash = '#/threads'; await wait(200); location.hash = at; await until(() => text().includes('Nothing to do')); out.push(!!fold(), text().includes('Nothing to do on your computers.'));
        return out;
      } finally { window.fetch = real; navigator.clipboard.writeText = clip; }`),
    [false, 'After merging: 1 computer needs a command', true, 390, ['laptop: run ./bootstrap.sh in Git Bash', 'The others do it by themselves'], true, 390, './bootstrap.sh', true, true, 1, 390, false, true]);
    ab('set', 'viewport', '1280', '800');
  });
  await t.test('What changed shows the two versions and nothing else', () => {
    const v = ['one', 'two'].map(x => { const f = path.join(state, `${x}.md`); fs.writeFileSync(f, `${x}\n`); return encodeURIComponent(f); });
    assert.deepEqual(page(`location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}/file?path=${v[1]}&diff=${v[0]}&v=2&was=1`)};
      if (!await until(() => document.querySelector('.fdiff'))) return 'no diff'; const all = document.querySelector('.fdiff').parentNode; return [...all.childNodes].filter(x => x.nodeType === 3 && x.data).map(x => x.data);`), []);
  });
  await t.test('a failed Night step shows Try again and changes to Retrying immediately', () => {
    assert.deepEqual(page(`const real = window.fetch, posts = [], reply = v => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });
      const run = { key: '2026-01-03-2300', branch: 'night/2026-01-03-2300', status: 'reported', startAt: 1, wakeAt: 2, endedAt: 2, tz: 'UTC', trees: { '/r/hub': '/w/1' }, steps: [{ id: 'bad', title: 'Broken step', status: 'failed', summary: 'It failed.' }] };
      window.fetch = async (u, o) => { if (/night\\/retry$/.test(u)) { posts.push(JSON.parse(o.body)); return reply({ id: 'bad' }); }
        if (/night$/.test(u)) return reply({ settings: { enabled: false }, brief: { state: 'reported' }, hub: '/r/hub', recurring: [], builtins: [], tasks: [], accounts: [], runs: [], run, retry: ['bad'], merge: [], included: [], preview: false, declined: [], yes: [], now: 1 }); return real(u, o); };
      try { location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}/night`)}; const row = () => [...document.querySelectorAll('.nstep')].find(x => x.textContent.includes('Broken step')), btn = () => [...document.querySelectorAll('#app main button')].find(x => ['Try again', 'Retrying…'].includes(x.textContent));
        if (!await until(row)) return 'no row'; row().querySelector('summary').click(); if (!await until(btn)) return 'no button'; btn().click(); return [btn().textContent, posts];
      } finally { window.fetch = real; }`), ['Retrying…', [{ key: '2026-01-03-2300', id: 'bad' }]]);
  });
  await t.test('a night without internet says since when, in the night’s own time zone, and that it carries on by itself', () => {
    assert.deepEqual(page(`const real = window.fetch, reply = v => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } }), since = Date.parse('2026-01-04T00:20:00Z');
      const run = { key: '2026-01-04-0100', branch: 'night/2026-01-04-0100', status: 'running', startAt: 1, wakeAt: 2, tz: 'Europe/Athens', trees: {}, steps: [{ id: 'a', title: 'Waiting step', status: 'queued' }] };
      window.fetch = async (u, o) => /night$/.test(u) ? reply({ settings: { enabled: false }, brief: { state: 'blocked', zone: 'Europe/Athens', blocked: { offline: true, since, error: 'x' } }, hub: '/r/hub', recurring: [], builtins: [], tasks: [], accounts: [], runs: [], run, merge: [], included: [], preview: false, declined: [], yes: [], now: 1 }) : real(u, o);
      try { location.hash = ''; location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}/night`)}; const card = () => [...document.querySelectorAll('#app main [role=status]')].find(x => x.textContent.includes('no internet'));
        if (!await until(card)) return 'no card'; const clean = s => s.replace(/\\s/g, ' '); return [...card().querySelectorAll('.name, .meta')].map(x => clean(x.textContent)).concat(clean(document.querySelector('#app .subtitle').textContent).split(' · ')[1]);
      } finally { window.fetch = real; }`), ['Paused: no internet since 2:20 AM', 'It carries on by itself.', 'Paused: no internet since 2:20 AM']);
  });
  await t.test('phone: an open file has one row of buttons, and More opens and closes the rest', () => {
    ab('set', 'viewport', '390', '844');
    const file = path.join(import.meta.dirname, 'package.json');
    assert.equal(page(`location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}/file?path=${encodeURIComponent(file)}`)};
      if (!await until(() => !document.body.classList.contains('wide') && document.querySelector('.acts-more-btn')?.offsetParent)) return 'no More button';
      const more = document.querySelector('.acts-more'), btn = document.querySelector('.acts-more-btn'), seen = () => [...document.querySelectorAll('.file-acts .btn')].filter(b => b.offsetParent);
      const row = seen(); if (new Set(row.map(b => b.offsetTop)).size !== 1 || row.some(b => b.offsetHeight < 44)) return 'not one 44px row';
      btn.click(); if (!more.offsetParent || seen().length <= row.length) return 'did not open';
      btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return more.offsetParent ? 'stayed open' : row.map(b => b.textContent).join();`), 'Download,More,Ask the agent');
  });
});

test('a message sent without a connection waits, survives a reload, and arrives exactly once', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 120_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-outbox-')), session = `hub-outbox-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  const bin = path.join(T, 'bin'), home = path.join(T, 'home'), repo = path.join(T, 'repo');
  for (const d of [bin, path.join(home, '.claude-personal'), repo]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, '.claude-personal', '.claude.json'), '{}');
  // fake claude: logged in, answers at once; never a real agent turn
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh
[ "$1" = auth ] && { echo '{"loggedIn":true}'; exit 0; }
cat > /dev/null
echo '{"type":"system","subtype":"init","session_id":"s1"}'
echo '{"type":"result","is_error":false,"result":"ok"}'
`, { mode: 0o755 });
  // the page's connection, kept across reloads. off: every API call fails; lost: a POST reaches the hub but its answer doesn't come back
  fs.writeFileSync(path.join(T, 'net.js'), `{ const real = window.fetch; window.fetch = async (u, o) => {
    const net = localStorage.getItem('test.net'), api = String(u).startsWith('/api/');
    if (api && net === 'off' && (o?.method ?? 'GET') === 'GET' && /(threads\\/[^/]+|\\/status)$/.test(u)) return real(u, o); // the first load belongs to the live stream, which this can't cut
    if (api && net === 'off') throw new TypeError('test: offline');
    const r = await real(u, o);
    if (api && net === 'lost' && o?.method === 'POST' && /threads(\\/[^/]+\\/messages)?$/.test(u)) { localStorage.setItem('test.net', 'off'); throw new TypeError('test: reply lost'); }
    return r;
  }; }`);
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: home, HUB_DIR: repo, HUB_PORT: String(port), HUB_STATE: path.join(T, 'state'), HUB_NTFY_TOPIC: '', PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 });
    const out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms));
    const until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    const net = v => localStorage.setItem('test.net', v), back = () => { net('on'); dispatchEvent(new Event('online')); };
    const rows = () => [...document.querySelectorAll('.out-line')].map(x => x.textContent), left = () => Object.keys(localStorage).filter(k => k.startsWith('hub.outbox.')).length;
    const shown = s => [...document.querySelectorAll('.msg-user')].filter(x => x.textContent === s).length;
    const box = () => document.querySelector('.composer textarea[aria-label="Message"]');
    const type = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    const send = async v => { await until(box); type(box(), v); box().form.requestSubmit(); };
    const press = s => [...document.querySelectorAll('.out-acts button')].find(b => b.textContent === s).click(); ${body} })()`).result;
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(T, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  // connection: close, since the browser calls block this process long enough for a kept socket to go stale
  const call = (p, body) => fetch(`${base}api/${p}`, { headers: { connection: 'close', 'content-type': 'application/json' }, ...(body && { method: 'POST', body: JSON.stringify(body) }) }).then(r => r.json());
  const said = async id => { const x = await call(`threads/${id}`); return [...x.turns.filter(y => y.role === 'user'), ...x.queue].map(y => y.text); };
  const self = (await call('devices')).find(d => d.self).id, { id } = await call('threads', { text: 'start' });
  const at = `#/d/${encodeURIComponent(self)}/t/${id}`, WAITING = 'Waiting for connection. Sends when Hub is open.';
  ab('open', `${base}${at}`, '--init-script', path.join(T, 'net.js')); ab('set', 'viewport', '390', '844');

  await t.test('the sidebar never prints "null" when no sign-in is about to run out', () => {
    assert.equal(page(`await until(() => document.querySelector('.side-top .brand')); return document.querySelector('.side-top').textContent.includes('null');`), false);
  });
  await t.test('no connection: a waiting row, still there after a reload, then exactly one message', async () => {
    assert.deepEqual(page(`await until(() => shown('start')); net('off'); await send('from the bus'); await until(() => rows().length); await send('and one more'); await until(() => rows().length === 2);
      return [rows(), box().value];`), [[WAITING, WAITING], '']);
    ab('reload');
    assert.deepEqual(page(`await until(() => rows().length); return [rows(), left()];`), [[WAITING, WAITING], 2]);
    assert.deepEqual(await said(id), ['start']);
    // from here on, every frame shows the message exactly once: no gap and no double as the row turns into the real one
    assert.deepEqual(page(`await until(() => shown('start')); const seen = new Set(); let on = true; (function look() { seen.add(shown('from the bus')); if (on) requestAnimationFrame(look); })();
      back(); await until(() => !left() && shown('and one more')); await wait(500); on = false; return [[...seen], rows(), shown('from the bus'), shown('and one more')];`), [[1], [], 1, 1]);
    assert.deepEqual(await said(id), ['start', 'from the bus', 'and one more']);
  });
  await t.test('what is typed while a message is still going out stays in the box, and in the draft', async () => {
    assert.deepEqual(page(`await until(() => shown('and one more')); const real = window.fetch; let go; window.fetch = async (u, o) => { if (/messages$/.test(u)) await new Promise(ok => go = ok); return real(u, o); };
      const out = []; for (const [sent, then] of [['slow one', 'slow one and more'], ['slow two', 'next thought']]) {
        await send(sent); await until(() => go); type(box(), then); go(); go = null; await until(() => shown(sent) && box().value !== then || (sent === 'slow two' && shown(sent))); await wait(200);
        out.push(box().value, Object.keys(localStorage).some(k => localStorage.getItem(k).includes(box().value))); }
      window.fetch = real; type(box(), ''); return out;`), ['and more', true, 'next thought', true]);
    assert.deepEqual((await said(id)).slice(-2), ['slow one', 'slow two']);
  });
  await t.test('an edit replaces the message and what came after it', async () => {
    const idle = async () => { for (let i = 0; ; i++) { const x = await call(`threads/${id}`); if (x.status === 'idle' && !x.queue.length) return x; assert.ok(i < 100, 'still busy'); await new Promise(r => setTimeout(r, 100)); } };
    const x = await idle(), turnId = x.turns.find(y => y.text === 'slow one').id;
    await call(`threads/${id}/rewind`, { turnId, text: 'edited' }); await idle();
    assert.deepEqual((await said(id)).slice(-2), ['and one more', 'edited']);
  });
  await t.test('the hub took the message but its answer was lost: still one message', async () => {
    page(`net('lost'); await send('lost reply'); await until(() => localStorage.getItem('test.net') === 'off'); await wait(300);`);
    ab('reload');
    page(`await until(() => shown('start')); back(); await until(() => !left()); await wait(300);`);
    assert.deepEqual((await said(id)).filter(x => x === 'lost reply'), ['lost reply']);
    assert.deepEqual(page(`return [shown('lost reply'), rows(), left()];`), [1, [], 0]);
  });
  await t.test('Edit puts the text back in the box; after 24 hours it asks; a removed thread keeps the text', async () => {
    assert.deepEqual(page(`net('off'); await send('fix me'); await until(() => rows().length); press('Edit'); await until(() => box().value); const v = box().value; type(box(), ''); return [v, rows(), left()];`), ['fix me', [], 0]);
    assert.match(page(`await send('old one'); await until(() => rows().length); const k = Object.keys(localStorage).find(k => k.startsWith('hub.outbox.'));
      localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)), at: Date.now() - 25 * 3600_000 })); back(); await until(() => /Not sent/.test(rows()[0])); await wait(500); return rows()[0];`), /^Not sent\. It waited over 24 hours/);
    assert.ok(!(await said(id)).includes('old one'));
    page(`press('Send now'); await until(() => !left());`);
    assert.equal((await said(id)).filter(x => x === 'old one').length, 1);
    for (let i = 0; (await call(`threads/${id}`)).status !== 'idle'; i++) { assert.ok(i < 100); await new Promise(r => setTimeout(r, 100)); }
    page(`net('off'); await send('too late'); await until(() => rows().length);`);
    await fetch(`${base}api/threads/${id}`, { method: 'DELETE', headers: { connection: 'close' } });
    assert.deepEqual(page(`back(); await until(() => /Not sent/.test(rows()[0])); location.hash = '#/threads'; await until(() => document.querySelector('.out-list .name'));
      const r = [rows()[0], document.querySelector('.out-list .name').textContent]; press('Edit in a new thread'); await until(() => document.querySelector('form.new textarea')); return [...r, document.querySelector('form.new textarea').value, left()];`),
      ['Not sent. This thread was archived or deleted.', 'too late', 'too late', 0]);
  });
  await t.test('a new thread waits at the top of Threads with its settings and starts once, even when its answer was lost', async () => {
    const before = (await call('threads')).length, form = `const f = document.querySelector('form.new'), area = f.querySelector('textarea[aria-label="Message"]');`;
    assert.deepEqual(page(`${form} type(area, 'brand new idea'); const e = f.querySelector('select[aria-label="Effort"]'); e.value = 'high'; e.dispatchEvent(new Event('change'));
      net('off'); f.requestSubmit(); await until(() => rows().length); return [location.hash, rows()];`), ['#/threads', [WAITING]]);
    page(`press('Edit'); await until(() => document.querySelector('form.new')); ${form} type(area, area.value + ', edited'); f.requestSubmit(); await until(() => rows().length); back(); await until(() => !left());`);
    const made = (await call('threads')).filter(x => x.clientId);
    assert.deepEqual(made.map(x => [x.title, x.effort]), [['brand new idea, edited', 'high']]);
    assert.deepEqual(page(`const link = () => document.querySelector('main a.row[href$="${made[0].id}"]'); await until(link); const r = rows(); link().click(); await until(() => shown('brand new idea, edited')); return [r, shown('brand new idea, edited')];`), [[], 1]);
    page(`location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}?new=`)}; await until(() => document.querySelector('form.new')); ${form} type(area, 'started or not'); net('lost'); f.requestSubmit();
      await until(() => localStorage.getItem('test.net') === 'off'); await wait(300); back(); await until(() => !left()); await wait(300);`);
    assert.equal((await call('threads')).length, before + 2);
  });
  await t.test('a message with a file stays in the box, and sending it again after a lost answer adds nothing', async () => {
    const { id: other } = await call('threads', { text: 'files here' });
    assert.deepEqual(page(`location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}/t/${other}`)}; await until(() => shown('files here'));
      const d = new DataTransfer(); d.items.add(new File(['hi'], 'a.txt', { type: 'text/plain' })); const i = document.querySelector('.composer input[type=file]'); i.files = d.files; i.dispatchEvent(new Event('change')); await until(() => document.querySelector('.composer .thumb'));
      net('lost'); await send('with a file'); await until(() => document.querySelector('.toast')); const r = [document.querySelector('.toast').textContent, box().value, document.querySelectorAll('.composer .thumb').length, left()];
      net('on'); await until(() => !document.querySelector('.send').disabled); box().form.requestSubmit(); await until(() => !box().value); return [...r, box().value];`),
      ['No connection. Your message is still here.', 'with a file', 1, 0, '']);
    assert.equal((await said(other)).filter(x => x === 'with a file').length, 1);
  });
  // a page left for a fresh load stays in the browser for the back button; its streams used to stay open too, and the third load hung
  const thread = (await call('threads', { text: 'left open' })).id, load = n => `${base}?load=${n}#/d/${encodeURIComponent(self)}/t/${thread}`;
  const rename = title => fetch(`${base}api/threads/${thread}`, { method: 'PATCH', headers: { connection: 'close', 'content-type': 'application/json' }, body: JSON.stringify({ title }) });
  const named = s => page(`net('on'); const at = [() => document.querySelector('h1.t1')?.textContent, () => document.querySelector('.side-threads')?.textContent];
    await until(() => at.every(f => f()?.includes(${JSON.stringify(s)}))); return at.map(f => !!f()?.includes(${JSON.stringify(s)}));`);
  await t.test('ten loads in a row with a thread open, plain reloads and fresh ones, each under 5 seconds', () => {
    ab('set', 'viewport', '1280', '800');
    for (let i = 1; i <= 10; i++) {
      const t0 = Date.now();
      if (i % 2) ab('open', load(i)); else ab('reload');
      assert.ok(page(`return await until(() => shown('left open'));`), `load ${i} never showed the thread`);
      assert.ok(Date.now() - t0 < 5000, `load ${i} took ${Date.now() - t0} ms`);
    }
  });
  await t.test('a page brought back by the back button gets live updates again, in the thread and the sidebar', async () => {
    page(`window.kept = true;`);
    ab('open', load('away')); page(`await until(() => shown('left open'));`);
    ab('back');
    assert.equal(page(`await until(() => shown('left open')); return window.kept;`), true, 'the browser loaded the page anew instead of bringing it back, so this checks nothing');
    await rename('Renamed after back');
    assert.deepEqual(named('Renamed after back'), [true, true]);
  });
});

test('the For you list: sorted lines folded away, ticks the same in every browser, an old night as before', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-foryou-')), base = `http://127.0.0.1:${port}/`, sessions = ['a', 'b'].map(x => `hub-foryou-${process.pid}-${x}`);
  const night = (key, over) => { fs.mkdirSync(path.join(state, 'night', key), { recursive: true }); fs.writeFileSync(path.join(state, 'night', key, 'run.json'), JSON.stringify({ key, state, branch: `night/${key}`, status: 'reported', notified: true, why: 'Every step is done.', startAt: Date.now() - 9e6, endedAt: Date.now() - 1e6, wakeAt: Date.now(), tz: 'UTC', trees: {}, ...over })); };
  const step = (id, title, ...forYou) => ({ id, kind: 'task', title, status: 'done', summary: 'Done.', forYou: forYou.map(action => ({ action, repo: null })) });
  const item = (id, action, from, settledBy = null) => ({ id, action, repo: null, due: null, from, settledBy, lines: [id] });
  night('2026-12-20', { steps: [step('a', 'Old step', 'Water the plants', 'Water the plants')] });
  night('2026-12-21', { steps: [step('a', 'One', 'Pick a colour'), step('b', 'Two', 'Pick a colour', 'Send the commits')], forYou: [item('a:0', 'Pick a colour', ['One', 'Two']), item('b:1', 'Send the commits', ['Two'], 'Three')] });
  const made = Date.now(); // one time for every row: they sort newest first, so a millisecond between two rows would swap them
  const end = (id, action, over) => ({ id, action, also: [], repo: null, first: '2026-12-18', last: '2026-12-20', nights: 3, at: made, done: false, doneAt: null, settledBy: null, ...over });
  fs.writeFileSync(path.join(state, 'loose.json'), JSON.stringify([end('l1', 'Pick a colour'), end('l2', 'Return the library books'), end('l3', 'Fix the fence', { nights: 1 }), end('l4', 'Old and ticked', { done: true, doneAt: Date.now() }), end('l5', 'Call the plumber', { settledBy: 'Four' })]));
  const joined = [['j1', 'Clean the oven and the hob'], ['j2', 'Clean the hob'], ['j3', 'The hob needs cleaning']].map(([id, action]) => end(id, action, { nights: 1, at: Date.now() - 9e5 }));
  const looseFile = path.join(state, 'loose.json');
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  t.after(async () => { for (const s of sessions) spawnSync('agent-browser', ['--session', s, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const self = (await fetch(`${base}api/devices`, { headers: { connection: 'close' } }).then(r => r.json())).find(d => d.self).id;
  const ab = (s, ...args) => {
    const r = spawnSync('agent-browser', ['--session', s, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const page = (s, body) => ab(s, 'eval', `(async () => { const until = async f => { for (let i = 0; i < 80 && !f(); i++) await new Promise(r => setTimeout(r, 100)); return !!f(); };
    const boxes = () => [...document.querySelectorAll('.foryou input:not([data-line^="loose:"])')]; await until(() => boxes().length); ${body} })()`).result;
  const at = `${base}#/d/${encodeURIComponent(self)}/night`, [a, b] = sessions;
  ab(a, 'open', at); ab(b, 'open', at);
  assert.deepEqual(page(a, `const d = document.querySelector('.foryou details'); const r = [document.querySelector('.foryou').innerText.split('\\n').filter(Boolean), d.open, d.querySelector('summary').innerText]; d.querySelector('summary').click();
    await until(() => d.open); return [...r, [...d.querySelectorAll('.meta, .acts-row button')].map(x => x.innerText)];`),
    [['Pick a colour', '2 steps: One, Two', 'Do it', 'Not now'], false, 'Already sorted by the night (1)', ['Sorted by: Three', 'Do it']]);
  page(b, `const real = window.fetch; let late = 0; window.fetch = async (u, o) => { const r = await real(u, o); if (/night\\/check$/.test(u)) { await new Promise(r => setTimeout(r, 300)); late++; } return r; };
    location.hash = '#/threads'; await until(() => !boxes().length); location.hash = ${JSON.stringify(at.slice(at.indexOf('#')))}; await until(() => boxes().length); boxes()[0].focus(); await until(() => late); await new Promise(r => setTimeout(r, 100)); window.fetch = real;`);
  assert.equal(page(b, `return document.activeElement === boxes()[0];`), true, 'the bedtime check coming back late keeps focus'); // and a focused tick box must not hold the refresh back
  page(a, `boxes()[0].click(); await until(() => boxes()[0].checked);`);
  assert.deepEqual(page(b, `await until(() => boxes()[0].checked); return [boxes().map(x => x.checked), document.activeElement === boxes()[0]];`), [[true, false], true], 'the second browser, without a reload');
  ab(a, 'reload');
  assert.deepEqual(page(a, `return [boxes().map(x => x.checked), Object.keys(localStorage).filter(k => k.startsWith('hub.forYou'))];`), [[true, false], []]);
  // Loose ends: closed, without what tonight's list has or what is ticked; a tick or Not now counts at once and can be undone
  assert.deepEqual(page(a, `const d = [...document.querySelectorAll('.foryou details')].at(-1), name = () => [...document.querySelectorAll('.foryou details summary')].at(-1).innerText, out = [d.open, name()]; d.querySelector('summary').click(); await until(() => d.open);
    out.push([...d.querySelectorAll('.row .name, .row .meta')].slice(1).map(x => x.innerText)); const box = d.querySelector('input'); box.focus(); box.click(); out.push(name());
    d.querySelector('[aria-label="Not now: Fix the fence"]').click(); await until(() => /sorted\\)/.test(name())); out.push(name(), !!d.querySelector('[aria-label="Undo not now: Fix the fence"]')); return out;`),
    [false, 'Loose ends (2)', ['Return the library books', 'since Dec 18, raised 3 nights', 'Fix the fence', 'since Dec 18, raised once', 'Call the plumber', 'Sorted by: Four'], 'Loose ends (1)', 'Loose ends (all sorted)', true]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(state, 'loose.json'), 'utf8')).find(x => x.id === 'l2').done, true);
  // a joined row: '3 joined' opens the wordings, and Split brings them back
  fs.writeFileSync(looseFile, JSON.stringify([...JSON.parse(fs.readFileSync(looseFile, 'utf8')), { ...joined[0], also: joined.slice(1).map(x => x.action), joined }]));
  assert.deepEqual(page(a, `document.activeElement?.blur(); const row = () => [...document.querySelectorAll('.foryou .row.top')].find(r => /^Clean the oven/.test(r.querySelector('.name').innerText)), btn = () => row().querySelector('.up-meta button'); await until(() => row());
    const out = [btn().innerText, btn().getAttribute('aria-expanded'), !!row().querySelector('.up-also')]; btn().click(); out.push(btn().getAttribute('aria-expanded'), document.activeElement === btn(), [...row().querySelectorAll('li')].map(x => x.innerText));
    row().querySelector('[aria-label^="Split:"]').click(); await until(() => !row().querySelector('.up-meta')); out.push([...document.querySelectorAll('.foryou .name')].filter(x => /hob/.test(x.innerText)).length); return out;`),
    ['3 joined', 'false', false, 'true', true, ['Clean the oven and the hob', 'Clean the hob', 'The hob needs cleaning'], 3]);
  // an old night: every line as it was, ticks read from and saved in this browser
  page(a, `localStorage.setItem('hub.forYou.2026-12-20', '["a:1"]'); location.hash += '?key=2026-12-20'; return await until(() => /Old step/.test(document.querySelector('.foryou')?.innerText));`);
  assert.deepEqual(page(a, `const r = boxes().map(x => x.checked); boxes()[0].click(); return [r, JSON.parse(localStorage.getItem('hub.forYou.2026-12-20')).sort(), document.querySelector('.foryou details')];`), [[false, true], ['a:0', 'a:1'], null]);
});

test('Nice to do: optional lines in a closed fold with the same buttons, its count right at once, on a phone and a desktop', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-nice-')), base = `http://127.0.0.1:${port}/`, session = `hub-nice-${process.pid}`, at = Date.now() - 1e6;
  const item = (i, action, over) => ({ id: `s:${i}`, action, repo: null, due: null, from: ['Look for new tools'], settledBy: null, lines: [`s:${i}`], ...over }), optional = true;
  const night = (key, forYou) => { fs.mkdirSync(path.join(state, 'night', key), { recursive: true }); fs.writeFileSync(path.join(state, 'night', key, 'run.json'), JSON.stringify({ key, state, branch: 'x', status: 'reported', notified: true, startAt: at, endedAt: at, wakeAt: at, tz: 'UTC', trees: {}, steps: [], forYou })); };
  night('2026-12-21', [item(0, 'Pay the electricity bill'), item(1, 'Try the new colour picker', { optional }), item(2, 'Paint the fence green?', { optional }), item(3, 'Read the long guide about garden ponds before spring', { optional }), item(4, 'Send the commits', { optional, settledBy: 'Three' })]);
  night('2026-12-20', [item(0, 'Only a nice one', { optional })]); night('2026-12-19', [item(0, 'Optional: an old line')]);
  fs.writeFileSync(path.join(state, 'loose.json'), '[]');
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const self = (await fetch(`${base}api/devices`, { headers: { connection: 'close' } }).then(r => r.json())).find(d => d.self).id, url = `${base}#/d/${encodeURIComponent(self)}/night`;
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const page = body => ab('eval', `(async () => { const until = async f => { for (let i = 0; i < 80 && !f(); i++) await new Promise(r => setTimeout(r, 100)); return !!f(); };
    const groups = () => [...document.querySelectorAll('.foryou')], nice = () => groups().map(g => g.querySelector('details')).find(d => /^Nice to do/.test(d?.innerText)), title = () => nice().querySelector('summary').innerText.trim();
    const names = g => [...g.querySelectorAll('.row.top .name')].map(x => x.innerText), btn = l => nice().querySelector('[aria-label="' + l + '"]'); await until(() => groups().length); ${body} })()`).result;
  ab('set', 'viewport', '390', '844'); ab('open', url);
  assert.deepEqual(page(`const d = nice(), out = [names(groups()[0]), groups().map(g => g.querySelector('summary')?.innerText.trim() ?? null), d.open]; d.querySelector('summary').click(); await until(() => d.open); return [...out, names(d), [...d.querySelectorAll('.acts-row')].map(r => [...r.querySelectorAll('button')].map(x => x.innerText).join(' '))];`),
    [['Pay the electricity bill'], [null, 'Nice to do (3)', 'Already sorted by the night (1)'], false, ['Try the new colour picker', 'Paint the fence green?', 'Read the long guide about garden ponds before spring'], ['Do it Not now', 'Yes No Not now', 'Do it Not now']]);
  for (const [least, ...size] of [[36, 'viewport', '1280', '800'], [44, 'device', 'iPhone 14']]) { // the desktop first: once a touch screen, it stays one
    ab('set', ...size);
    assert.deepEqual(page(`await until(() => document.body.classList.contains('wide') === ${least === 36}); const h = [...nice().querySelectorAll('summary, .acts-row button, .check')].map(x => x.getBoundingClientRect().height); return [h.length, Math.min(...h) >= ${least}, document.documentElement.scrollWidth <= innerWidth];`), [11, true, true], size.join(' '));
  }
  assert.deepEqual(page(`const out = [], box = nice().querySelector('input'); box.click(); out.push(title()); box.click(); out.push(title()); box.click(); btn('No: Paint the fence green?').click(); out.push(title());
    btn('Not now: Read the long guide about garden ponds before spring').click(); await until(() => /sorted/.test(title())); out.push(title(), nice().open); return out;`), ['Nice to do (2)', 'Nice to do (3)', 'Nice to do (1)', 'Nice to do (all sorted)', true]);
  for (let i = 0; ; i++) { const r = JSON.parse(fs.readFileSync(path.join(state, 'night', '2026-12-21', 'run.json'), 'utf8')); if (r.ticks?.['s:1']) break; assert.ok(i < 60, 'the tick was never saved'); await new Promise(r => setTimeout(r, 50)); }
  ab('reload'); assert.equal(page(`await until(nice); return title();`), 'Nice to do (all sorted)', 'kept by the hub');
  // a night with nothing else, and one from before the tag
  page(`location.hash += '?key=2026-12-20'; await until(() => /Only a nice one/.test(document.querySelector('.foryou')?.textContent));`);
  assert.deepEqual(page(`return [groups().length, title(), nice().open];`), [1, 'Nice to do (1)', false]);
  page(`location.hash = location.hash.replace('12-20', '12-19'); await until(() => /an old line/.test(document.querySelector('.foryou')?.textContent));`);
  assert.deepEqual(page(`return [names(groups()[0]), !!nice()];`), [['Optional: an old line'], false]);
});

test('Yes and No on a question: shown at once with focus kept, taken back by Undo, rolled back when refused, seen by a second browser', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-yesno-')), base = `http://127.0.0.1:${port}/`, [a, b] = ['a', 'b'].map(x => `hub-yesno-${process.pid}-${x}`), at = Date.now() - 1e6, key = '2026-12-21';
  fs.mkdirSync(path.join(state, 'night', key), { recursive: true }); fs.writeFileSync(path.join(state, 'night.json'), JSON.stringify({ recurring: [], tasks: [], settings: { enabled: true, tz: 'UTC', tzAuto: false } }));
  const item = (i, action) => ({ id: `s:${i}`, action, repo: null, due: null, from: ['One'], settledBy: null, lines: [`s:${i}`] });
  fs.writeFileSync(path.join(state, 'night', key, 'run.json'), JSON.stringify({ key, state, branch: 'x', status: 'reported', notified: true, startAt: at, endedAt: at, wakeAt: at, tz: 'UTC', trees: {}, steps: [], forYou: [item(0, 'Paint the fence?'), item(1, 'Call the plumber')] }));
  const end = (id, action) => ({ id, action, also: [], repo: null, first: '2026-12-18', last: key, nights: 3, at, done: false, doneAt: null, settledBy: null });
  fs.writeFileSync(path.join(state, 'loose.json'), JSON.stringify([end('l1', 'Decide whether to sell the old bike')]));
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  t.after(async () => { for (const s of [a, b]) spawnSync('agent-browser', ['--session', s, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const self = (await fetch(`${base}api/devices`, { headers: { connection: 'close' } }).then(r => r.json())).find(d => d.self).id;
  const ab = (s, ...args) => {
    const r = spawnSync('agent-browser', ['--session', s, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const page = (s, body) => ab(s, 'eval', `(async () => { const until = async f => { for (let i = 0; i < 80 && !f(); i++) await new Promise(r => setTimeout(r, 100)); return !!f(); };
    const row = w => [...document.querySelectorAll('.foryou .row.top')].find(r => r.querySelector('.name').innerText.includes(w)), btn = l => document.querySelector('.foryou [aria-label="' + l + '"]');
    const look = w => [row(w).querySelector('.meta').innerText.replace(/\\s+/g, ' ').trim(), [...row(w).querySelectorAll('.acts-row button')].map(x => x.innerText).join(' '), row(w).classList.contains('dim')], focus = () => document.activeElement?.getAttribute('aria-label');
    await until(() => row('fence')); ${body} })()`).result;
  const url = `${base}#/d/${encodeURIComponent(self)}/night`, tasks = () => JSON.parse(fs.readFileSync(path.join(state, 'night.json'), 'utf8')).tasks.map(x => x.title);
  const waitFor = async ok => { for (let i = 0; !ok(); i++) { assert.ok(i < 60, 'the hub never saved it'); await new Promise(r => setTimeout(r, 50)); } };
  ab(a, 'set', 'viewport', '390', '844'); ab(a, 'open', url); ab(b, 'open', url);
  assert.deepEqual(page(a, `return [look('fence'), look('plumber'), [...row('fence').querySelectorAll('.acts-row button')].every(x => x.offsetHeight >= 44 && x.offsetWidth >= 44), row('fence').querySelector('.up-meta button').offsetHeight >= 44, document.documentElement.scrollWidth <= innerWidth];`),
    [['One Ask about it', 'Yes No Not now', false], ['One', 'Do it Not now', false], true, true, true], 'a line that asks nothing stays as it was');
  // Yes: on screen before the hub has answered, and focus is on Undo
  const open = ['Paint the fence?', 'One Ask about it', 'Yes No Not now'];
  assert.deepEqual(page(a, `const b = btn('Yes: Paint the fence?'); b.focus(); b.click(); return [look('fence'), focus()];`), [['Yes: on the night list', 'Undo', true], 'Undo yes: Paint the fence?']);
  await waitFor(() => tasks().length); assert.deepEqual(tasks(), ['Yes: Paint the fence?']);
  // the second browser gets it by itself, also with focus on one of the buttons that go away
  assert.deepEqual(page(b, `btn('No: Paint the fence?')?.focus(); await until(() => btn('Undo yes: Paint the fence?')); return [look('fence')[0], focus()?.replace(/^.*: /, '')];`), ['Yes: on the night list', 'Paint the fence?']);
  assert.deepEqual(page(a, `btn('Undo yes: Paint the fence?').click(); return [look('fence'), focus()];`), [[open[1], open[2], false], 'Yes: Paint the fence?']);
  await waitFor(() => !tasks().length);
  // No on Loose ends: the count drops at once, Undo is there, and after a reload the line is gone
  assert.deepEqual(page(a, `const s = [...document.querySelectorAll('.foryou details summary')].at(-1), was = s.innerText; s.click(); await until(() => btn('No: Decide whether to sell the old bike').offsetHeight); btn('No: Decide whether to sell the old bike').click();
    return [was, s.innerText, look('bike'), focus()];`), ['Loose ends (1)', 'Loose ends (all sorted)', ['No: the nights won’t ask again', 'Undo', true], 'Undo no: Decide whether to sell the old bike']);
  await waitFor(() => fs.existsSync(path.join(state, 'night', 'declined.json'))); ab(a, 'reload');
  assert.equal(page(a, `return !!row('bike');`), false);
  // refused: back to how it was, with the hub's reason
  await fetch(`${base}api/night/settings`, { method: 'PUT', headers: { 'content-type': 'application/json', connection: 'close' }, body: '{"enabled":false}' });
  assert.deepEqual(page(a, `btn('Yes: Paint the fence?').click(); const at = look('fence')[0]; await until(() => btn('Yes: Paint the fence?')); return [at, look('fence'), focus(), /night shift is off/.test(document.body.innerText)];`),
    ['Yes: on the night list', [open[1], open[2], false], 'Yes: Paint the fence?', true]);
  assert.deepEqual(tasks(), []);
});

test('a failed task in Up next: its row, Try again and Remove at once with focus kept, a refused one comes back, a double tap takes one, on a phone and a desktop', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-failed-')), base = `http://127.0.0.1:${port}/`, s = `hub-failed-${process.pid}`;
  const long = 'Repaint the long fence behind the garden shed before the rain comes, first the north side and then the south side', why = 'The paint shop was closed on that day, so only a small part of the north side is done and the rest still waits for a second tin of paint.';
  const task = (id, title, status, more) => ({ id, title, prompt: `${title}, all of it`, source: 'you', status, at: 1, ...more }), failed = (id, title, more) => task(id, title, 'failed', { night: '2026-12-27', failedWhy: why, ...more });
  fs.writeFileSync(path.join(state, 'night.json'), JSON.stringify({ recurring: [], settings: { enabled: false, tz: 'UTC', tzAuto: false },
    tasks: [failed('f1', long), failed('f2', 'Mow the lawn', { failedWhy: '' }), failed('f3', 'Trim the hedge'), failed('g1', 'Water the plants', { repo: '/r/garden', project: 'garden' }), task('q1', 'Sweep the yard', 'queued')] }));
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  t.after(async () => { spawnSync('agent-browser', ['--session', s, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const self = (await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self).id;
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', s, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const page = body => ab('eval', `(async () => { const until = async f => { for (let i = 0; i < 80 && !f(); i++) await new Promise(r => setTimeout(r, 100)); return !!f(); };
    const btn = l => document.querySelector('.uplist [aria-label="' + l + '"]'), rows = () => [...document.querySelectorAll('.uplist')].map(g => [...g.children].map(r => (r.matches('.tfail') ? 'x ' : '') + r.querySelector('.name').textContent.slice(0, 16)));
    const line = () => document.activeElement?.dataset.line, heads = () => [...document.querySelectorAll('h3.sub')].map(x => x.textContent).slice(0, 2), rest = () => new Promise(r => setTimeout(r, 600));
    await until(() => document.querySelector('.uplist')); ${body} })()`).result;
  const saved = () => JSON.parse(fs.readFileSync(path.join(state, 'night.json'), 'utf8')).tasks.map(x => `${x.id ?? ''} ${x.status}`);
  const waitFor = async ok => { for (let i = 0; !ok(); i++) { assert.ok(i < 60, `the hub never saved it: ${saved()}`); await new Promise(r => setTimeout(r, 50)); } };
  const first = 'Repaint the long';
  for (const [w, h] of [[390, 844], [320, 700], [1280, 900]]) {
    ab('set', 'viewport', String(w), String(h)); ab('open', `${base}#/d/${encodeURIComponent(self)}/night`);
    const v = page(`const r = document.querySelector('.tfail'), one = e => e.offsetHeight < 30 && getComputedStyle(e).textOverflow === 'ellipsis', bs = [...document.querySelectorAll('.tfail .btn')];
      return { rows: rows(), heads: heads(), meta: [...document.querySelectorAll('.tfail .meta')].map(x => x.textContent), one: one(r.querySelector('.name')) && one(r.querySelector('.meta')), labels: [...r.querySelectorAll('.btn')].map(x => x.textContent),
        tap: bs.every(x => x.offsetHeight >= 44 && x.offsetWidth >= 44), side: bs.every((x, i) => !(i % 2) || x.offsetTop === bs[i - 1].offsetTop), fits: document.documentElement.scrollWidth <= innerWidth };`);
    assert.deepEqual(v, { rows: [['Sweep the yard', `x ${first}`, 'x Mow the lawn', 'x Trim the hedge'], ['x Water the plants']], heads: ['This setup and the hub · 1', 'garden'],
      meta: [`Failed on Dec 27 · ${why}`, 'Failed on Dec 27', `Failed on Dec 27 · ${why}`, `Failed on Dec 27 · ${why}`], one: true, labels: ['Try again', 'Remove'], tap: w < 1000 ? true : v.tap, side: true, fits: true }, `${w} px`);
  }

  // a repaint by the poll, with focus on a button: another task joins the list
  page(`btn('Remove: Mow the lawn').focus();`);
  await fetch(`${base}api/night/tasks`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"text":"Feed the cat"}' });
  assert.deepEqual(page(`await until(() => rows()[0].includes('Feed the cat')); return [rows()[0].slice(0, 2), line()];`), [['Sweep the yard', 'Feed the cat'], 'task:f2:x']);

  // Try again: a waiting row before the hub has answered, focus on it, and the second tap is not a second go
  assert.deepEqual(page(`await rest(); const b = btn('Try again: ${long}'); b.focus(); b.click(); b.click(); return [rows()[0], heads()[0], line()];`),
    [['Sweep the yard', 'Feed the cat', first, 'x Mow the lawn', 'x Trim the hedge'], 'This setup and the hub · 3', 'task:f1']);
  await waitFor(() => saved().includes('f1 queued')); assert.equal(saved().filter(x => x.startsWith('f1')).length, 1);

  // refused: back where it was, with the reason, and focus on the button again
  assert.deepEqual(page(`await rest(); const real = window.fetch; window.fetch = async (u, o) => o?.method === 'PATCH' ? new Response('{"error":"test: the disk is full"}', { status: 500, headers: { 'content-type': 'application/json' } }) : real(u, o);
    const b = btn('Try again: Mow the lawn'); b.focus(); b.click(); const at = rows()[0]; await until(() => btn('Try again: Mow the lawn')); window.fetch = real; return [at.slice(2), rows()[0].slice(2), line(), /the disk is full/.test(document.body.innerText)];`),
    [[first, 'Mow the lawn', 'x Trim the hedge'], [first, 'x Mow the lawn', 'x Trim the hedge'], 'task:f2', true]);
  assert.ok(saved().includes('f2 failed'));

  // Remove: the next row slides up under the finger, and a double tap must not take that one too
  assert.deepEqual(page(`await rest(); const b = btn('Remove: Mow the lawn'); b.focus(); b.click(); btn('Remove: Trim the hedge').click(); return [rows()[0].slice(2), line()];`), [[first, 'x Trim the hedge'], 'task:f3']);
  await waitFor(() => !saved().some(x => x.startsWith('f2'))); assert.ok(saved().includes('f3 failed'));
  ab('reload'); assert.deepEqual(page('return rows();')[0], ['Sweep the yard', 'Feed the cat', first, 'x Trim the hedge']);
});

test('Sort them: Loose ends one card at a time, every answer with its Undo, a refused one comes back, and stopping halfway carries on later', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 120_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-sort-')), state = path.join(T, 'state'), home = path.join(T, 'home'), bin = path.join(T, 'bin'), base = `http://127.0.0.1:${port}/`, s = `hub-sort-${process.pid}`, at = Date.now() - 1e6, key = '2026-12-21';
  for (const d of [home, bin, path.join(state, 'night', key)]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(state, 'night.json'), JSON.stringify({ recurring: [], tasks: [], settings: { enabled: true, tz: 'UTC', tzAuto: false } }));
  fs.writeFileSync(path.join(state, 'night', key, 'run.json'), JSON.stringify({ key, state, branch: 'x', status: 'reported', notified: true, startAt: at, endedAt: at, wakeAt: at, tz: 'UTC', trees: {}, steps: [], forYou: [] }));
  const end = (id, action, day, over) => ({ id, action, also: [], repo: null, first: `2026-12-${day}`, last: `2026-12-${day}`, nights: 1, at, done: false, doneAt: null, settledBy: null, ...over });
  const looseFile = path.join(state, 'loose.json'), lines = [end('l7', 'Sweep the yard', '09', { keptAt: at }), end('l3', 'Merge the recipes branch', '12', { repo: '/r/recipes' }), end('l1', 'Return the library books', '10', { nights: 3 }), end('l5', 'Sort the photo album', '14'),
    end('l2', 'Decide whether to repaint the shed', '11'), end('l4', 'Call the plumber about the tap', '13'), end('l6', 'Clean the oven', '15'), end('l10', 'Oil the door', '17'), end('l9', 'Paint the fence', '16'), end('l8', 'Fix the gate', '08', { settledBy: 'Four' })];
  fs.writeFileSync(looseFile, JSON.stringify(lines));
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  t.after(async () => { spawnSync('agent-browser', ['--session', s, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(T, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const self = (await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self).id;
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', s, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  // look(): the place, the text and the focused button of the card; tap(label): a real button of it
  const page = body => ab('eval', `(async () => { const until = async f => { for (let i = 0; i < 80 && !f(); i++) await new Promise(r => setTimeout(r, 100)); return !!f(); };
    const fold = () => [...document.querySelectorAll('.foryou details')].at(-1), name = () => fold().querySelector('summary').innerText, card = () => document.querySelector('.sort');
    const btns = () => [...card().querySelectorAll('.sort-b .btn')], focus = () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.innerText;
    const look = () => [card().querySelector('.num').innerText, card().querySelector('.q').innerText, focus()], tap = l => [...card().querySelectorAll('button')].find(b => b.innerText === l).click();
    const start = async () => { await until(fold); if (!fold().open) { fold().querySelector('summary').click(); await until(() => fold().open); } const b = fold().querySelector('[data-line="sort:start"]'); b?.click(); return !!b; };
    ${body} })()`).result;
  const row = id => JSON.parse(fs.readFileSync(looseFile, 'utf8')).find(x => x.id === id), tasks = () => JSON.parse(fs.readFileSync(path.join(state, 'night.json'), 'utf8')).tasks.map(x => x.title);
  const declined = () => { try { return JSON.parse(fs.readFileSync(path.join(state, 'night', 'declined.json'), 'utf8')); } catch { return []; } };
  const saved = async (ok, what) => { for (let i = 0; !ok(); i++) { assert.ok(i < 80, `the hub never saved it: ${what}`); await new Promise(r => setTimeout(r, 50)); } };
  const BOOKS = 'Return the library books', SHED = 'Decide whether to repaint the shed', MERGE = 'Merge the recipes branch', TAP = 'Call the plumber about the tap', ALBUM = 'Sort the photo album', OVEN = 'Clean the oven', FENCE = 'Paint the fence', DOOR = 'Oil the door', YARD = 'Sweep the yard';
  ab('set', 'viewport', '390', '844'); ab('open', `${base}#/d/${encodeURIComponent(self)}/night`);

  assert.deepEqual(page(`await until(fold); fold().querySelector('summary').click(); await until(() => fold().open); const b = fold().querySelector('[data-line="sort:start"]'), first = fold().children[1].contains(b), big = b.offsetHeight >= 44; b.click();
    return [name(), first, big, fold().querySelectorAll('.row.top').length, look(), card().querySelector('.meta').innerText, btns().map(x => x.innerText)];`),
    ['Loose ends (9)', true, true, 0, ['1 of 9', BOOKS, `Done: ${BOOKS}`], 'since Dec 10, raised 3 nights', ['Done', 'Not now', 'Keep', 'Do it']], 'oldest first, one card instead of the list');
  // Done: the next card at once, before the hub has answered; Undo brings the card back
  assert.deepEqual(page(`tap('Done'); return [look(), name(), btns().map(x => x.innerText), [...card().querySelectorAll('button')].every(x => x.offsetHeight >= 44 && x.offsetWidth >= 44), document.documentElement.scrollWidth <= innerWidth];`),
    [['2 of 9', SHED, `Yes: ${SHED}`], 'Loose ends (8)', ['Yes', 'No', 'Not now', 'Done', 'Keep', 'Ask about it'], true, true]);
  await saved(() => row('l1').done, 'Done');
  assert.deepEqual(page(`tap('Undo'); return [look(), name()];`), [['1 of 9', BOOKS, `Done: ${BOOKS}`], 'Loose ends (9)']); await saved(() => !row('l1').done, 'Undo of Done');
  page(`tap('Done');`); await saved(() => row('l1').done, 'Done again');
  // the answers of a question, each with its Undo
  for (const [label, is] of [['Yes', () => tasks()[0] === `Yes: ${SHED}`], ['No', () => declined()[0]?.no === true], ['Not now', () => declined()[0]?.until > Date.now() + 13 * 864e5]]) {
    assert.deepEqual(page(`tap(${JSON.stringify(label)}); return look();`), ['3 of 9', MERGE, `Done: ${MERGE}`], label); await saved(is, label);
    const t0 = Date.now(); assert.deepEqual(page(`tap('Undo'); return look();`), ['2 of 9', SHED, `Yes: ${SHED}`], `Undo of ${label}`);
    await saved(() => !tasks().length && !declined().length && row('l2').at >= t0, `Undo of ${label}`); // at: the hub's second file, a moment after the first
  }
  // Keep: still open, at the back, its 30 days start again; Undo puts both back
  let was; do { was = row('l2').at; await new Promise(r => setTimeout(r, 200)); } while (row('l2').at !== was); // the last Undo can write it twice, some ms apart
  assert.deepEqual(page(`tap('Keep'); return [look(), name(), card().querySelector('.meta').innerText];`), [['3 of 9', MERGE, `Done: ${MERGE}`], 'Loose ends (8)', 'since Dec 12, raised once · recipes'], 'a line with a project names it');
  await saved(() => row('l2').keptAt > was, 'Keep'); assert.equal(row('l2').at, row('l2').keptAt); page(`tap('Undo');`); await saved(() => !row('l2').keptAt, 'Undo of Keep'); assert.equal(row('l2').at, was);
  page(`tap('Keep');`); await saved(() => row('l2').keptAt, 'Keep again');
  // refused: the card comes back with the hub's reason, also when he is one further by then
  assert.deepEqual(page(`const real = window.fetch; window.fetch = async (u, o) => { if (!/night\\/decline$/.test(u)) return real(u, o); await new Promise(r => setTimeout(r, 300)); return new Response('{"error":"test: the disk is full"}', { status: 500, headers: { 'content-type': 'application/json' } }); };
    tap('Not now'); const out = [look()]; tap('Done'); out.push(look()); await until(() => card().querySelector('[role="alert"]')); window.fetch = real; return [...out, look(), card().querySelector('[role="alert"]').innerText, name()];`),
    [['4 of 9', TAP, `Done: ${TAP}`], ['5 of 9', ALBUM, `Done: ${ALBUM}`], ['4 of 9', MERGE, `Done: ${MERGE}`], 'test: the disk is full', 'Loose ends (7)']);
  await saved(() => row('l4').done, 'the one after it still counts'); assert.deepEqual([declined(), row('l3').done], [[], false]);
  // an Undo the hub refuses: the answer stays, and he is told
  assert.deepEqual(page(`tap('Done'); const real = window.fetch; window.fetch = async (u, o) => /night\\/loose$/.test(u) && /false/.test(o.body) ? new Response('{"error":"test: too late"}', { status: 409, headers: { 'content-type': 'application/json' } }) : real(u, o);
    tap('Undo'); const out = [look()[1]]; await until(() => document.querySelector('.toast')); window.fetch = real; return [...out, look(), document.querySelector('.toast').innerText];`), [MERGE, ['5 of 9', ALBUM, `Done: ${ALBUM}`], 'test: too late']);
  await saved(() => row('l3').done, 'Done on the third');
  // a poll that brings news repaints the card in place, with focus where it was
  fs.writeFileSync(looseFile, JSON.stringify(JSON.parse(fs.readFileSync(looseFile, 'utf8')).map(x => x.id === 'l5' ? { ...x, nights: 2 } : x)));
  assert.deepEqual(page(`btns()[2].focus(); await until(() => /2 nights/.test(card().innerText)); return look();`), ['5 of 9', ALBUM, `Keep: ${ALBUM}`]);
  // Escape stops: the list is back without the ones that are done. Later it carries on with the rest, and the one just kept isn't asked again
  assert.deepEqual(page(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return [!!card(), [...fold().querySelectorAll('.row.top .name')].map(x => x.innerText).sort(), document.activeElement.dataset.line];`),
    [false, [ALBUM, OVEN, SHED, 'Fix the gate', DOOR, FENCE, YARD].sort(), 'sort:start']);
  ab('reload'); ab('set', 'media', 'reduced-motion');
  assert.deepEqual(page(`await start(); return [look(), getComputedStyle(card().querySelector('.learn-card')).animationName];`), [['1 of 5', ALBUM, `Done: ${ALBUM}`], 'none'], 'no motion when the device asks for none');
  // to the end: how it went, with Undo for the last one too
  assert.deepEqual(page(`tap('Keep'); tap('Done'); tap('Not now'); tap('Done'); const last = look(); tap('Keep'); const end = () => [card().querySelector('[role="status"]').innerText, focus(), name()], out = [last, end()];
    tap('Undo'); out.push(look()); tap('Keep'); out.push(end()); return out;`),
    [['5 of 5', YARD, `Done: ${YARD}`], ['2 done, 2 kept, 1 put off', 'Close', 'Loose ends (3)'], ['5 of 5', YARD, `Done: ${YARD}`], ['2 done, 2 kept, 1 put off', 'Close', 'Loose ends (3)']]);
  await saved(() => row('l7').keptAt > at && row('l5').keptAt && row('l6').done && row('l10').done && declined()[0]?.action === FENCE, 'the last five');
  assert.deepEqual(page(`tap('Close'); return [!!card(), await start(), document.activeElement === fold().querySelector('summary'), fold().querySelectorAll('.row.top').length];`), [false, false, true, 4], 'under 5 open: only the list');
});

test('Pick rows in an open file: marks stay with the file, and go to the right project or thread as typed text', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-pick-')), session = `hub-pick-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  const bin = path.join(T, 'bin'), home = path.join(T, 'home'), state = path.join(T, 'state'), jobs = path.join(T, 'jobs'), kept = path.join(state, 'uploads', 'n1', 'f1', 'apply-queue.md');
  for (const d of [bin, path.join(home, '.claude-personal'), jobs, path.dirname(kept), path.join(state, 'night', '2026-12-21')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, '.claude-personal', '.claude.json'), '{}');
  const reply = '| # | Company | Role |\n|---|---|---|\n| 1 | Acme Rail | Intern |\n| 2 | Globex | Data Intern |\n| 3 | Initech | QA Intern |\n\n| # | Company |\n|---|---|\n| 1 | Short table |';
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh
[ "$1" = auth ] && { echo '{"loggedIn":true}'; exit 0; }
cat > /dev/null
cat <<'END'
{"type":"system","subtype":"init","session_id":"s1"}
${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } })}
{"type":"result","is_error":false,"result":"ok"}
END
`, { mode: 0o755 });
  const queue = `# Apply queue

## Apply today

| # | App | Company | Role | Where | Why | Link |
|---|---|---|---|---|---|---|
| 1 | APP-1203 | Acme Rail | Technology Summer Internship | Leeds | Closes Friday, and they ask for Python | [Apply](https://example.com/1) |
| 2 | APP-1204 | Globex | Data Intern | Remote | Small team | [Apply](https://example.com/2) |
| 3 | APP-1207 | Initech | QA Intern | York | Good match for the test project | [Apply](https://example.com/3) |

## Next week

| # | App | Company | Role | Where | Why | Link |
|---|---|---|---|---|---|---|
| 1 | APP-1210 | Umbrella Foods | Platform Intern | Bath | Opens Monday | [Apply](https://example.com/4) |

## You already marked these

| App | Company | Role |
|---|---|---|
| APP-1188 | Hooli | Web Intern |
`;
  fs.writeFileSync(kept, queue); fs.writeFileSync(path.join(jobs, 'queue.csv'), 'Company,Role\nAcme Rail,Intern\n'); fs.writeFileSync(path.join(jobs, 'plain.md'), '# Notes\n\nNothing to pick.\n');
  fs.writeFileSync(path.join(state, 'projects.tsv'), `jobs\t${jobs}\t-\t-\n`);
  fs.writeFileSync(path.join(state, 'night', '2026-12-21', 'run.json'), JSON.stringify({ key: '2026-12-21', state, branch: 'night/2026-12-21', status: 'reported', notified: true, why: 'Every step is done.', startAt: Date.now() - 9e6, endedAt: Date.now() - 1e6, wakeAt: Date.now(), tz: 'UTC', trees: {},
    steps: [{ id: 'a', kind: 'task', title: 'Find roles', status: 'done', summary: `The list ${'now '.repeat(60)}opens.`, repo: jobs, files: [{ name: 'apply-queue.md', stored: kept }] }] }));
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: home, HUB_DIR: T, HUB_PORT: String(port), HUB_STATE: state, HUB_NTFY_TOPIC: '', PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) }, stdio: 'ignore' });
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(T, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); const until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    const btn = s => [...document.querySelectorAll('button')].find(b => b.textContent === s && b.offsetParent), rows = () => [...document.querySelectorAll('.viewer .pickable')], tags = () => [...document.querySelectorAll('.viewer tbody tr')].map(r => r.querySelector('.mark-tag')?.textContent ?? '');
    const chip = s => [...document.querySelectorAll('.pickbar .chip')].find(b => b.textContent === s), tray = () => document.querySelector('.cmt-head').innerText.split('\\n').filter(Boolean); ${body} })()`).result;
  const call = (p, body) => fetch(`${base}api/${p}`, { headers: { connection: 'close', 'content-type': 'application/json' }, ...(body && { method: 'POST', body: JSON.stringify(body) }) }).then(r => r.json());
  const self = encodeURIComponent((await call('devices')).find(d => d.self).id), file = (p, back) => `#/d/${self}/file?path=${encodeURIComponent(p)}${back ? `&back=${encodeURIComponent(back)}` : ''}`;
  ab('open', `${base}#/d/${self}/night`); ab('set', 'viewport', '390', '844');

  await t.test('a closed step shows its result, two lines at most on a phone', () => {
    assert.deepEqual(page(`await until(() => !document.body.classList.contains('wide') && document.querySelector('.said')); const x = document.querySelector('.nstep:not([open]) .said'), lh = parseFloat(getComputedStyle(x).lineHeight) || x.offsetHeight / 2;
      return [x.textContent.endsWith('now…'), Math.round(x.offsetHeight / lh), document.documentElement.scrollWidth <= 390];`), [true, 2, true]);
  });
  await t.test('opened from the morning report: rows of every table are picked by tap or key, links and heights stay as they were', () => {
    assert.deepEqual(page(`await until(() => document.querySelector('.nstep')); document.querySelector('.nstep').open = true; await until(() => document.querySelector('.shots a')); document.querySelector('.shots a').click(); await until(() => btn('Pick rows'));
      const before = rows().length; btn('Pick rows').click(); const h = document.querySelector('.viewer').offsetHeight, bar = document.querySelector('.composer').offsetHeight, off = chip('Done').disabled;
      document.querySelector('.viewer a').addEventListener('click', e => e.preventDefault()); document.querySelector('.viewer a').click(); const link = rows()[0].getAttribute('aria-selected');
      rows()[0].click(); rows()[3].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      const sel = rows().map(r => r.getAttribute('aria-selected')), same = bar === document.querySelector('.composer').offsetHeight; chip('Done').click();
      const focus = document.activeElement === rows()[0]; rows()[4].click(); chip('Later').click();
      return [before, off, link, sel, same, focus, tags(), h === document.querySelector('.viewer').offsetHeight, tray(), rows().every(r => r.offsetHeight >= 44)];`),
    [0, true, 'false', ['true', 'false', 'false', 'true', 'false'], true, true, ['Done', '', '', 'Done', 'Later'], true, ['2 done, 1 later', 'Send 3 marks'], true]);
  });
  await t.test('marks survive a reload, the same mark again clears one, and the source view has none to pick', () => {
    ab('reload');
    assert.deepEqual(page(`await until(() => btn('Pick rows')); const kept = tags(); btn('Pick rows').click(); rows()[3].click(); chip('Done').click(); const less = tags();
      btn('Source').click(); const src = [!!btn('Pick rows'), document.querySelector('.pickbar').hidden, tray()]; btn('Source').click(); return [kept, less, src, tags()];`),
    [['Done', '', '', 'Done', 'Later'], ['Done', '', '', '', 'Later'], [false, true, ['1 done, 1 later', 'Send 2 marks']], ['Done', '', '', '', 'Later']]);
  });
  await t.test('Ask and Send type into a new thread in the step’s project; Ask keeps the marks, Send clears them', () => {
    const box = `await until(() => document.querySelector('form.new textarea')); const typed = [new URLSearchParams(location.hash.split('?')[1]).get('new'), document.querySelector('form.new textarea').value];`;
    assert.deepEqual(page(`btn('Pick rows').click(); rows()[1].click(); chip('Ask').click(); ${box} history.back(); await until(() => btn('Pick rows')); return [typed, tags()];`),
      [['jobs', `About APP-1204 Globex (Data Intern) in \`${kept}\`: `], ['Done', '', '', '', 'Later']]);
    assert.deepEqual(page(`btn('Send 2 marks').click(); ${box} history.back(); await until(() => btn('Pick rows')); return [typed, tags(), document.querySelector('.cmt-tray').hidden];`),
      [['jobs', `Rows I marked in \`${kept}\`:\nDone: APP-1203 Acme Rail (Technology Summer Internship)\nLater: APP-1188 Hooli (Web Intern)`], ['', '', '', '', ''], true]);
  });
  await t.test('a CSV has it, a page with no rows doesn’t; from a thread the text lands in that thread’s box, unsent, and its own Pick rows is as before', async () => {
    const { id } = await call('threads', { text: 'start' }), at = `#/d/${self}/t/${id}`;
    for (let i = 0; (await call(`threads/${id}`)).status !== 'idle'; i++) { assert.ok(i < 100); await new Promise(r => setTimeout(r, 100)); }
    assert.equal(page(`location.hash = ${JSON.stringify(file(path.join(jobs, 'plain.md')))}; await until(() => document.querySelector('.viewer .prose')?.innerText.includes('Nothing')); return !!btn('Pick rows');`), false);
    assert.deepEqual(page(`location.hash = ${JSON.stringify(file(path.join(jobs, 'queue.csv'), at))}; await until(() => btn('Pick rows')); btn('Pick rows').click(); rows()[0].click(); chip('Skip').click(); btn('Send 1 mark').click();
      const box = () => document.querySelector('.composer textarea[aria-label="Message"]'); await until(() => box()?.value && btn('Pick rows')); const typed = box().value;
      btn('Pick rows').click(); const r = [...document.querySelectorAll('.turn .pickable')], bar = () => document.querySelector('.pickbar'), hid = bar().hidden; r[0].click(); r[2].click(); const n = bar().innerText.split('\\n')[0]; chip('Done').click();
      return [typed, r.length, hid, n, bar().hidden, box().value, document.querySelectorAll('.mark-tag').length];`),
    ['Rows I marked in queue.csv:\nSkip: #1 Acme Rail (Intern)', 3, true, '2 picked', true, 'Rows I marked in queue.csv:\nSkip: #1 Acme Rail (Intern)\nDone: #1 Acme Rail (Intern), #3 Initech (QA Intern)', 0]);
    assert.equal((await call(`threads/${id}`)).turns.filter(x => x.role === 'user').length, 1);
  });
});

test('Pinned threads: kept after a reload, 8 at most, gone when archived, and the Night and machine chips still decide', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-pins-')), session = `hub-pins-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  fs.mkdirSync(path.join(state, 'threads'));
  const names = ['Recruiting tracker', 'LeetCode: two pointers', 'Learning: how DNS works', 'Fix the camera jitter', 'College bills', 'Trip to Oslo', 'Resume wording', 'Garden plan', 'Bike repair', 'Night · Tidy the docs'];
  names.forEach((title, i) => { const at = Date.now() - (i + 1) * 600_000; fs.writeFileSync(path.join(state, 'threads', `p${i}.json`), JSON.stringify({ id: `p${i}`, title, status: 'idle', provider: 'personal', ...(i === 9 && { night: '2026-12-20' }),
    project: { name: i < 2 ? 'me/jobs' : `me/project-${i}`, path: `/tmp/p${i}` }, queue: [], sessions: {}, createdAt: at, updatedAt: at, turns: [{ id: 'u', role: 'user', text: 'hi' }, { id: 'a', role: 'assistant', provider: 'personal', status: 'done', endedAt: at, items: [] }] })); });
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const shot = name => process.env.HUB_SHOTS && ab('screenshot', path.join(process.env.HUB_SHOTS, `${name}.png`));
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    const ids = s => [...document.querySelectorAll('#app main ' + s + ' a.row')].map(a => a.getAttribute('href').split('/').pop()), pins = () => ids('.pins'), below = () => ids('.pins ~ .group'), saved = () => JSON.parse(localStorage.getItem('hub.pins'));
    const pin = (id, where = '.group') => [...document.querySelectorAll('#app main ' + where + ' .trow')].filter(r => r.querySelector('a').getAttribute('href').endsWith('/t/' + id)).at(-1).querySelector('.pin');
    const chip = s => [...document.querySelectorAll('#app main .chip')].find(b => b.textContent.startsWith(s)), said = () => document.querySelector('.toast')?.textContent; ${body} })()`).result;
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const self = (await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self).id;
  ab('open', `${base}#/threads`); ab('set', 'viewport', '390', '844');

  await t.test('pin order, the usual groups unchanged, a 44 px button, nothing wider than the phone', () => {
    assert.deepEqual(page(`await until(() => ids('.group').length); const before = ids('.group'), none = !document.querySelector('.pins');
      pin('p2').click(); pin('p0').click(); const b = pin('p0').getBoundingClientRect();
      return [none, pins(), String(below()) === String(before), saved(), pin('p0', '.pins').getAttribute('aria-label'), pin('p3').getAttribute('aria-label'), b.width >= 44 && b.height >= 44, document.documentElement.scrollWidth];`),
    [true, ['p2', 'p0'], true, ['p2', 'p0'], 'Unpin “Recruiting tracker”', 'Pin “Fix the camera jitter”', true, 390]);
  });
  await t.test('still there after a reload; a search shows its results alone', () => {
    ab('reload');
    assert.deepEqual(page(`await until(() => pins().length); const out = [pins()]; const q = document.querySelector('.toolbar input'); q.value = 'bike'; q.dispatchEvent(new Event('input'));
      out.push(ids('.group'), !!document.querySelector('.pins')); q.value = ''; q.dispatchEvent(new Event('input')); return [...out, pins()];`), [['p2', 'p0'], ['p8'], false, ['p2', 'p0']]);
  });
  await t.test('a ninth is refused; an archived thread leaves at the next load and its place can be used', async () => {
    assert.deepEqual(page(`for (const i of [3, 4, 5, 6, 7, 1]) pin('p' + i).click(); pin('p8').click(); await until(() => /already/.test(said())); return [pins(), said()];`),
      [['p2', 'p0', 'p3', 'p4', 'p5', 'p6', 'p7', 'p1'], '8 threads are pinned already. Unpin one first']);
    assert.equal((await fetch(`${base}api/threads/p3`, { method: 'DELETE' })).status, 200);
    assert.deepEqual(page(`await until(() => !pins().includes('p3')); const left = pins(); pin('p8').click(); await until(() => pins().includes('p8')); return [left, pins(), saved().length];`),
      [['p2', 'p0', 'p4', 'p5', 'p6', 'p7', 'p1'], ['p2', 'p0', 'p4', 'p5', 'p6', 'p7', 'p1', 'p8'], 8]);
  });
  await t.test('Unpin with the keyboard keeps the focus in the list', () => {
    assert.deepEqual(page(`const b = pin('p4', '.pins'); b.focus(); b.click(); await wait(100); return [pins().includes('p4'), document.activeElement.matches('.trow > .pin')];`), [false, true]);
  });
  await t.test('the thread’s quick actions pin and unpin it', () => {
    assert.deepEqual(page(`location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}/t/p4`)}; const act = s => [...document.querySelectorAll('.cmds .chip')].find(b => b.textContent === s), open = async () => { document.querySelector('[aria-label="Commands"].attach').click(); await until(() => act('Fork thread')); };
      await until(() => document.querySelector('.turn')); await open(); act('Pin thread').click(); const out = [saved().at(-1)]; await wait(200); await open(); out.push(!!act('Pin thread')); act('Unpin thread').click(); return [...out, saved().includes('p4')];`), ['p4', false, false]);
  });
  await t.test('a pinned night thread waits for the Night chip unless it needs you; the machine chip filters pins too', () => {
    // a second machine, and a night thread there that needs an answer
    assert.deepEqual(page(`localStorage.setItem('hub.pins', '["p9","far","asks","p0"]'); const real = window.fetch, reply = x => new Response(JSON.stringify(x), { headers: { 'content-type': 'application/json' } });
      window.fetch = async (u, o) => { const r = await real(u, o); if (/api\\/devices/.test(u)) return reply([...await r.json(), { id: 'laptop', online: true, hub: true, self: false }]); if (!/all\\/threads$/.test(u)) return r;
        const l = await r.json(), p0 = l.find(x => x.id === 'p0'); return reply([...l, { ...p0, id: 'far', title: 'On the laptop', device: 'laptop' }, { ...p0, id: 'asks', title: 'Night · Asks', night: '2026-12-20', waiting: 'question', device: 'laptop' }]); };
      location.hash = '#/projects'; await wait(300); location.hash = '#/threads'; await until(() => pins().includes('far') && chip('laptop')); const out = [pins()];
      chip('Night').click(); out.push(pins()); chip('laptop').click(); out.push(pins()); chip('Night').click(); chip(${JSON.stringify(self)}).click(); out.push(pins()); chip('All machines').click(); return [...out, pins()];`),
    [['far', 'asks', 'p0'], ['p9', 'far', 'asks', 'p0'], ['far', 'asks'], ['p0'], ['far', 'asks', 'p0']]);
  });
  if (process.env.HUB_SHOTS) for (const [k, w, h, theme] of [['phone-dark', 390, 844, 'dark'], ['phone-sumi', 390, 844, 'sumi'], ['small-dorfic', 320, 568, 'dorfic'], ['desktop-riso', 1280, 800, 'riso-dark']]) {
    ab('set', 'viewport', String(w), String(h)); page(`localStorage.setItem('hub.pins', '["p0","p1","p2"]'); localStorage.setItem('hub.theme', '${theme}'); location.hash = '#/threads'; return 1;`); ab('reload');
    page(`await until(() => pins().length); await wait(600); return 1;`); shot(`pins-${k}`);
  }
  await t.test('an archived thread stays read-only even when a different thread updates', async () => {
    ab('set', 'viewport', '1280', '800');
    assert.equal(page(`location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}/t/p4`)}; return await until(() => document.querySelector('.thread .turn'));`), true);
    assert.equal((await fetch(`${base}api/threads/p4`, { method: 'DELETE' })).status, 200);
    assert.equal(page(`return await until(() => document.querySelector('.band').textContent.includes('was archived'));`), true);
    assert.equal(page(`const q = document.querySelector('#side .side-q'); q.value = 'Bike'; q.dispatchEvent(new Event('input'));
      return await until(() => document.querySelector('#side .side-tl')?.textContent.includes('Bike repair'));`), true);
    assert.equal((await fetch(`${base}api/threads/p8`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Bike is fixed' }) })).status, 200);
    assert.deepEqual(page(`const updated = await until(() => document.querySelector('#side .side-tl')?.textContent.includes('Bike is fixed'));
      return [updated, document.querySelector('.band').textContent.includes('was archived'), [...document.querySelectorAll('.turns .acts button')].filter(b => b.offsetHeight).map(b => b.textContent.trim())];`), [true, true, ['Copy']]);
  });
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('Coming up: add, change the date, remove with Undo, Undo in a thread, and no edit buttons on an older hub', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-coming-')), session = `hub-coming-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  const day = n => new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-CA'), file = path.join(state, 'upcoming.json');
  fs.mkdirSync(path.join(state, 'threads'));
  fs.writeFileSync(path.join(state, 'threads', 'bills.json'), JSON.stringify({ id: 'bills', title: 'College bills', status: 'idle', provider: 'personal', queue: [], sessions: {}, createdAt: 1, updatedAt: 2, turns: [{ id: 'u', role: 'user', text: 'hi' },
    { id: 'a', role: 'assistant', provider: 'personal', status: 'done', endedAt: 2, items: [{ kind: 'deadline', id: 'm1', item: 'i1', action: 'Pay the tuition bill', due: day(9), added: true }] }] }));
  fs.writeFileSync(file, '[]');
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    const btn = s => [...document.querySelectorAll('.coming button, .toast button, .dl-line button')].find(b => b.textContent === s && b.offsetParent), rows = () => [...document.querySelectorAll('.coming .row .body')].map(x => [...x.children].slice(0, 2).map(c => c.innerText).join(' ').replace(/\\s+/g, ' ').trim());
    const field = (k, v) => { document.querySelector('.up-form input[type=' + k + ']').value = v; }; ${body} })()`).result;
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const { id: self } = (await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self);
  ab('open', `${base}#/threads`); ab('set', 'viewport', '390', '844');
  // empty: one button and no title; the form refuses to go without a date, and Escape closes it
  assert.deepEqual(page(`await until(() => btn('Add a deadline')); const out = [document.querySelector('.coming').offsetHeight <= 44, !!document.querySelector('.coming h2')];
    btn('Add a deadline').click(); field('text', 'Send the form'); btn('Add').click(); await wait(200); out.push(document.querySelector('.toast').textContent);
    field('date', ${JSON.stringify(day(5))}); btn('Add').click(); await until(() => rows().length); out.push(rows(), document.querySelector('.toast').textContent.startsWith('Added, due ')); return out;`),
  [true, false, 'Pick a date', ['Send the form in 5 days'], true]);
  // a tap on the date: move it; then Remove and Undo
  assert.deepEqual(page(`document.querySelector('.up-meta button').click(); const h = document.activeElement.type; field('date', ${JSON.stringify(day(1))}); btn('Save').click(); await until(() => rows()[0]?.endsWith('tomorrow')); const out = [h, rows()];
    document.querySelector('.up-meta button').click(); btn('Remove').click(); await until(() => btn('Undo')); out.push(rows()); btn('Undo').click(); await until(() => rows().length); return [...out, rows()];`),
  ['date', ['Send the form tomorrow'], [], ['Send the form tomorrow']]);
  // an item from a thread links to it; Undo on the thread's line takes it off
  fs.writeFileSync(file, JSON.stringify([{ id: 'i1', made: 'm1', action: 'Pay the tuition bill', due: day(9), done: false, remindedAt: [], thread: { id: 'bills', title: 'College bills' } }]));
  ab('reload');
  assert.deepEqual(page(`await until(() => rows().length); const out = [rows()]; document.querySelector('.up-meta a').click(); await until(() => btn('Undo')); const line = () => document.querySelector('.dl-line').textContent;
    out.push(location.hash.endsWith('/t/bills'), line().startsWith('Added to Coming up: Pay the tuition bill, due ')); btn('Undo').click(); await until(() => !btn('Undo')); return [...out, line().startsWith('Removed from Coming up: ')];`),
  [['Pay the tuition bill in 9 days College bills'], true, true, true]);
  assert.deepEqual(await fetch(`${base}api/upcoming`).then(r => r.json()), []);
  // a joined item: every wording shows when it is opened, and Split brings them back
  const part = (id, action) => ({ id, action, due: day(4), done: false, remindedAt: [] });
  fs.writeFileSync(file, JSON.stringify([{ ...part('j1', 'Do the coding test and the interview'), also: [part('j1', 'Do the coding test and the interview'), part('j2', 'Take the online exam')] }]));
  assert.deepEqual(page(`location.hash = '#/threads'; await until(() => rows()[0]?.includes('joined')); const out = [rows()]; document.querySelector('.up-meta button').click();
    out.push([...document.querySelectorAll('.up-also li')].map(x => x.textContent)); btn('Split').click(); await until(() => rows().length === 2); return [...out, rows()];`),
  [['Do the coding test and the interview in 4 days · 2 joined'], ['Do the coding test and the interview', 'Take the online exam'], ['Do the coding test and the interview in 4 days', 'Take the online exam in 4 days']]);
  // what the night found done: one closed row at the end with the count; it opens to the lines, what was seen and Undo, which puts one back
  const night = (id, action, n, more) => ({ id, action, due: day(n), done: false, remindedAt: [], ...more }), by = { settledBy: 'Check every project', settledAt: Date.now() };
  fs.writeFileSync(file, JSON.stringify([night('n1', 'Pay the electricity bill', 4), night('n2', 'Apply to Globex', 2, { ...by, settledWhy: 'APP-12 says applied <b>' }), night('n3', 'Apply to Initech', 3, by)]));
  ab('open', `${base}#/`); ab('reload');
  assert.deepEqual(page(`location.hash = '#/threads'; const box = () => document.querySelector('.up-sorted'), open = () => [...document.querySelectorAll('.coming .group > .row .name')].map(x => x.textContent);
    await until(box); const out = [open(), box().open, box().innerText.trim(), box().firstChild.offsetHeight >= 44, box() === box().parentNode.lastChild]; box().firstChild.click(); await wait(200);
    out.push([...box().querySelectorAll('.name')].map(x => x.textContent), [...box().querySelectorAll('.name + .meta')].map(x => x.textContent), document.documentElement.scrollWidth);
    box().querySelector('.btn').click(); out.push(open(), box().open, box().firstChild.innerText.trim(), document.activeElement === box().firstChild); await until(() => document.querySelector('.toast')?.textContent.includes('Back in Coming up')); return out;`),
  [['Pay the electricity bill'], false, '2 sorted by the night', true, true, ['Apply to Globex', 'Apply to Initech'], ['APP-12 says applied <b>', 'No reason given'], 390,
    ['Apply to Globex', 'Pay the electricity bill'], true, '1 sorted by the night', true]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).map(x => [x.id, !!x.settledBy, !!x.noSettle]).sort(), [['n1', false, false], ['n2', false, true], ['n3', true, false]]);
  // a refused Undo puts the line back where it was
  assert.deepEqual(page(`const real = window.fetch; window.fetch = (u, o) => /upcoming\\/n3$/.test(u) ? Promise.resolve(new Response('{"error":"No such item."}', { status: 404, headers: { 'content-type': 'application/json' } })) : real(u, o);
    const n = () => document.querySelector('.up-sorted')?.querySelectorAll('.btn').length ?? 0; document.querySelector('.up-sorted .btn').click(); const gone = n(); await until(n); window.fetch = real; return [gone, n(), document.querySelector('.toast').textContent];`), [0, 1, 'No such item.']);
  fs.writeFileSync(file, '[]'); ab('open', `${base}#/`); ab('reload');
  // an older hub answers with the bare list: the row is there, its buttons aren't
  assert.deepEqual(page(`const real = window.fetch; window.fetch = async (u, o) => /upcoming\\?v=2$/.test(u) ? new Response(JSON.stringify([{ id: 'x', action: 'From an older hub', due: ${JSON.stringify(day(3))}, done: false }]), { headers: { 'content-type': 'application/json' } }) : real(u, o);
    location.hash = '#/threads'; await until(() => rows().length); return [rows(), !!btn('Add a deadline'), document.querySelectorAll('.up-meta button').length];`), [['From an older hub in 3 days'], false, 0]);
});

test('a Ticked off line and its Undo in a thread, on a phone and a desktop, in a light and a dark theme', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-ticked-')), session = `hub-ticked-${process.pid}`, base = `http://127.0.0.1:${port}/`, file = path.join(state, 'upcoming.json');
  const job = 'Apply to Globex’s summer internship in Leeds, with the cover letter and the signed form', due = new Date(Date.now() + 5 * 86_400_000).toLocaleDateString('en-CA'), at = Date.now() - 1000;
  const looks = [['phone', 390, 844], ['desktop', 1280, 800]].flatMap(([k, w, h]) => ['light', 'dark'].map(theme => [`${k}-${theme}`, w, h, theme]));
  fs.mkdirSync(path.join(state, 'threads'));
  for (const [k] of looks) fs.writeFileSync(path.join(state, 'threads', `${k}.json`), JSON.stringify({ id: k, title: 'Globex cover letter', status: 'idle', provider: 'personal', queue: [], sessions: {}, createdAt: 1, updatedAt: 2, turns: [{ id: 'u', role: 'user', text: 'I submitted the Globex one. Add it to my notes too.' },
    { id: 'a', role: 'assistant', provider: 'personal', status: 'done', endedAt: 2, items: [{ kind: 'tool', id: 't1', name: 'mcp__hub__mark_done', detail: '' }, { kind: 'tool', id: 't2', name: 'hub.mark_done', detail: '' }, { kind: 'text', text: 'It’s in your notes, with today’s date.' },
      { kind: 'ticked', id: `m-${k}`, item: k, list: 'coming', action: job, doneAt: at, added: true }, { kind: 'ticked', id: `n-${k}`, item: 'other', list: 'loose', action: 'Ask Globex about the start date', added: false }] }] }));
  fs.writeFileSync(file, JSON.stringify(looks.map(([k]) => ({ id: k, action: `${job} (${k})`, ownText: true, due, done: true, doneAt: at, remindedAt: [] }))));
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const shot = name => process.env.HUB_SHOTS && ab('screenshot', path.join(process.env.HUB_SHOTS, `${name}.png`)); // HUB_SHOTS=<folder>: keep pictures for a report
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    const line = i => document.querySelectorAll('.dl-line')[i], undo = i => line(i).querySelector('button'); ${body} })()`).result;
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const { id: self } = (await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self);
  ab('open', `${base}#/threads`);
  for (const [k, w, h, theme] of looks) {
    ab('set', 'viewport', String(w), String(h)); page(`localStorage.setItem('hub.theme', '${theme}'); return 1;`); ab('open', `${base}?${k}#/d/${self}/t/${k}`);
    assert.deepEqual(page(`await until(() => line(1) && undo(0)); await wait(400); const b = undo(0).getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.top + 2);
      return [line(0).textContent, line(1).textContent, !!undo(1), undo(0).getAttribute('aria-label'), b.height >= 44 && b.width >= 44, hit === undo(0), document.documentElement.scrollWidth <= innerWidth, document.body.innerText.includes('mark_done')];`),
    [`Ticked off: ${job}Undo`, 'Already ticked off: Ask Globex about the start date', false, `Undo: ${job}`, true, true, true, false], k);
    shot(`ticked-${k}`);
    assert.equal(page(`undo(0).click(); await until(() => !undo(0)); return line(0).textContent;`), `Open again: ${job}`, k);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).find(x => x.id === k).done, false, k);
  }
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('a night task from a thread: the line opens the Night tab, Undo takes it off and brings back the one it replaced, on a phone and a desktop', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-nighttask-')), session = `hub-nighttask-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  const jobs = 'Check every job opening on the list and note which ones closed, with the reason', sizes = [['phone', 390, 844], ['desktop', 1280, 800]];
  fs.mkdirSync(path.join(state, 'threads'));
  const old = k => ({ id: `old-${k}`, title: `Check the openings once, ${k}`, prompt: 'Check the openings', source: 'you', status: 'queued', at: 1 });
  for (const [k] of sizes) fs.writeFileSync(path.join(state, 'threads', `${k}.json`), JSON.stringify({ id: k, title: `Jobs ${k}`, status: 'idle', provider: 'personal', queue: [], sessions: {}, createdAt: 1, updatedAt: 2, turns: [{ id: 'u', role: 'user', text: 'Check them every night' },
    { id: 'a', role: 'assistant', provider: 'personal', status: 'done', endedAt: 2, items: [{ kind: 'tool', id: 't1', name: 'mcp__hub__add_night_task', detail: '' }, { kind: 'text', text: 'Done, it runs every night.' },
      { kind: 'nighttask', id: `m-${k}`, task: `r-${k}`, title: jobs, when: 'Every night', project: 'money/Recruiting', added: true, replaced: old(k) },
      { kind: 'nighttask', id: `n-${k}`, task: 'other', title: 'Tidy the notes', when: 'Once', added: false }] }] }));
  fs.writeFileSync(path.join(state, 'night.json'), JSON.stringify({ tasks: [], recurring: sizes.map(([k], i) => ({ id: `r-${k}`, title: `${jobs} (${k})`, prompt: jobs, on: true, at: 2 + i })), settings: { tz: 'UTC', tzAuto: false } }));
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    const line = i => document.querySelectorAll('.dl-line')[i], undo = i => line(i).querySelector('button'); ${body} })()`).result;
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const { id: self } = (await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self), saved = () => JSON.parse(fs.readFileSync(path.join(state, 'night.json'), 'utf8'));
  ab('open', `${base}#/threads`);
  for (const [k, w, h] of sizes) {
    ab('set', 'viewport', String(w), String(h));
    const at = `#/d/${self}/t/${k}`;
    assert.deepEqual(page(`location.hash = ${JSON.stringify(at)}; await until(() => line(1) && undo(0)); const a = line(0).querySelector('a'), r = a.getBoundingClientRect(); a.scrollIntoView({ block: 'center' }); await wait(300);
      const out = [a.textContent, !!undo(0), line(1).textContent, !!undo(1), r.height >= 44, document.documentElement.scrollWidth <= innerWidth, document.body.innerText.includes('add_night_task')];
      a.click(); await until(() => document.querySelector('.nights')); return [...out, location.hash.endsWith('/night')];`),
    [`Added to the night shift: ${jobs} · Every night · Recruiting · replaces the one-off task`, true, 'Already on the night shift: Tidy the notes · Once · hub', false, true, true, false, true], k);
    assert.deepEqual(page(`location.hash = ${JSON.stringify(at)}; await until(() => line(1) && undo(0)); undo(0).click(); await until(() => !undo(0)); return line(0).textContent;`), `Taken off the night shift: ${jobs} · Every night · Recruiting · the one-off task is back`, k);
    assert.ok(!saved().recurring.some(x => x.id === `r-${k}`), k); assert.deepEqual(saved().tasks.find(x => x.id === `old-${k}`), old(k));
  }
  assert.equal(saved().tasks.length, 2);
});

test('a new thread’s form: under Threads whatever was open last, and a typed message survives Do it; archiving lands on Threads; Coming up stays put', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-newform-')), session = `hub-newform-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  fs.mkdirSync(path.join(state, 'threads'));
  fs.writeFileSync(path.join(state, 'threads', 'bills.json'), JSON.stringify({ id: 'bills', title: 'College bills', status: 'idle', provider: 'personal', queue: [], sessions: {}, createdAt: 1, updatedAt: 2, turns: [{ id: 'u', role: 'user', text: 'hi' }, { id: 'a', role: 'assistant', provider: 'personal', status: 'done', endedAt: 2, items: [] }] }));
  fs.writeFileSync(path.join(state, 'upcoming.json'), JSON.stringify(['Send the form', 'Book the train'].map((action, i) => ({ id: `i${i}`, action, due: new Date(Date.now() + (i + 2) * 86_400_000).toLocaleDateString('en-CA'), done: false, remindedAt: [] }))));
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const { id: self } = (await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self), d = `#/d/${encodeURIComponent(self)}`;
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    const d = ${JSON.stringify(d)}, title = () => document.querySelector('#app h1')?.textContent, box = () => document.querySelector('form.new textarea')?.value, go = async (hash, f) => { location.hash = hash; return await until(f); };
    const doIt = i => document.querySelectorAll('.coming button[aria-label^="Do it"]')[i].click(), said = () => document.querySelector('.toast')?.textContent ?? ''; ${body} })()`).result;
  ab('open', base); ab('set', 'viewport', '390', '844');
  // a minute of polls in 1.2 s: the same answer leaves the row and the keyboard's place alone, a new one is drawn
  assert.deepEqual(page(`const real = window.setInterval; window.setInterval = (f, ms) => real(f, ms === 5000 ? 50 : ms);
    await go('#/threads', () => document.querySelector('.coming .check input')); const row = document.querySelector('.coming .check input'); row.focus(); await wait(1500);
    const out = [row.isConnected, document.activeElement === row]; await fetch('/api/upcoming/i1', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"done":true}' });
    out.push(await until(() => document.querySelectorAll('.coming .check').length === 1)); await fetch('/api/upcoming/i1', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"done":false}' });
    out.push(await until(() => document.querySelectorAll('.coming .check').length === 2)); window.setInterval = real; return out;`), [true, true, true, true]);
  // Accounts open last: the form still comes up under Threads, from its address and from +, and an unsent message never sits on top of Accounts
  assert.deepEqual(page(`await go(d + '?tab=accounts', () => title() === 'Accounts'); await go(d + '?new=', () => box() !== undefined); const out = [title()];
    const a = document.querySelector('form.new textarea'); a.value = 'my own words'; a.dispatchEvent(new Event('input', { bubbles: true }));
    await go(d + '?tab=accounts', () => title() === 'Accounts'); await wait(600); out.push(box() === undefined);
    [...document.querySelectorAll('#app .bar [aria-label="New thread"]')].at(-1).click(); await until(() => box() !== undefined); return [...out, title(), box()];`), ['Threads', true, 'Threads', 'my own words']);
  // Do it says when it takes the place of a typed message, and Undo brings that back; replacing its own untouched text says nothing
  assert.deepEqual(page(`await go('#/threads', () => document.querySelector('.coming .check')); doIt(0); await until(() => box() === 'Send the form'); const out = [said()];
    document.querySelector('.toast button').click(); await until(() => box() === 'my own words'); out.push(box()); document.querySelector('.toast')?.remove();
    localStorage.removeItem('hub.draft.' + decodeURIComponent(d.slice(4)) + '/new');
    for (const i of [0, 1]) { await go('#/threads', () => document.querySelector('.coming .check')); doIt(i); await until(() => box() !== undefined); } return [...out, box(), said()];`),
  ['Replaced the message you hadn’t sentUndo', 'my own words', 'Book the train', '']);
  // the hub restarted onto new code: no reload while an attachment waits in the form, and one as soon as it's gone
  assert.deepEqual(page(`await go(d + '?new=', () => document.querySelector('form.new input[type=file]')); window.kept = true; const real = window.fetch, { code } = await (await real('/api/version')).json(); let pending = true;
    window.fetch = (u, o) => String(u) === '/api/version' ? Promise.resolve(new Response(JSON.stringify({ code, pending, waitingOn: 0 }))) : real(u, o);
    const f = document.querySelector('form.new input[type=file]'), dt = new DataTransfer(); dt.items.add(new File(['a'], 'notes.txt', { type: 'text/plain' })); f.files = dt.files; f.dispatchEvent(new Event('change'));
    await until(() => document.querySelector('.thumb')); document.activeElement.blur(); const look = () => document.dispatchEvent(new Event('visibilitychange'));
    look(); await wait(300); pending = false; look(); await wait(500); const out = [window.kept, document.querySelectorAll('.thumb').length];
    document.querySelector('.thumb .rm').click(); setTimeout(look, 300); return out;`), [true, 1]);
  await new Promise(r => setTimeout(r, 1500));
  assert.equal(page(`await until(() => document.querySelector('#app h1')); return window.kept === undefined;`), true);
  assert.deepEqual(page(`await go(d + '?tab=accounts', () => title() === 'Accounts'); await go(d + '/t/bills', () => document.querySelector('[aria-label="Archive thread"]')?.disabled === false && document.querySelector('.turn'));
    document.querySelector('[aria-label="Archive thread"]').click(); await until(() => title() === 'Threads'); return [location.hash, title()];`), ['#/threads', 'Threads']);
});

test('Projects and Learning keep the rows that didn’t change: focus stays through every refresh, and a change replaces only its own row', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-keptrows-')), session = `hub-keptrows-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const { id: self } = (await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self);
  // the hub's answers about three made-up projects (one on two machines), which a test changes in place
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); }, self = ${JSON.stringify(self)};
    if (!window.fake) {
      const copy = (device, name) => ({ device, online: true, name, path: '/p/' + name, graph: null }), status = text => ({ text, at: Date.now() - 40 * 86_400_000 }), learn = (title, due) => ({ title, icon: null, cards: 3, due, steps: { done: 1, total: 4, next: 'Scales' } });
      window.fake = { 'all/projects': [{ key: 'a', name: 'apple', origin: null, copies: [copy(self, 'apple')], status: status('Ripe'), learn: learn('Apple', 2) }, { key: 'b', name: 'berry', origin: null, copies: [copy(self, 'berry')], status: status('Red'), learn: learn('Berry', 0) },
        { key: 'c', name: 'cherry', origin: 'x', copies: [copy(self, 'cherry'), copy('other', 'cherry')] }], sync: { '/p/berry': { changed: 1, ahead: 0, behind: 0, upstream: 'origin/main', pushable: true } }, stars: [{ device: self, path: '/p/apple/cv.pdf', name: 'cv.pdf' }] };
      const realFetch = window.fetch; window.fetch = (u, o) => { const k = Object.keys(fake).find(k => String(u).endsWith('/' + k)); return k ? Promise.resolve(new Response(JSON.stringify(fake[k]), { headers: { 'content-type': 'application/json' } })) : realFetch(u, o); };
      // the 15 s poll every 50 ms, each one 31 s later on the clock, so every poll draws the screen again
      const realInterval = window.setInterval, now = Date.now; let later = 0; window.polls = 0; Date.now = () => now.call(Date) + later; window.setInterval = (f, ms) => ms === 15000 ? realInterval(() => { later += 31_000; polls++; f(); }, 50) : realInterval(f, ms);
    }
    const rows = () => [...document.querySelectorAll('#app .group:not(.learn-today) button.row')], polled = async () => { const n = polls; await until(() => polls > n + 8); await wait(100); }, kept = was => was.map(x => x.isConnected), focused = x => document.activeElement === x;
    ${body} })()`).result;
  ab('open', base); ab('set', 'viewport', '390', '844');

  await t.test('Projects: a row, its buttons and the ones under the list', () => {
    assert.deepEqual(page(`location.hash = '#/projects'; await until(() => document.querySelector('.starred') && document.querySelector('.row-acts button.act')); const was = [...rows(), document.querySelector('.starred'), document.querySelector('.row-acts button.act'), ...document.querySelectorAll('.proj-foot > *')], out = [was.length];
      for (const x of [was[0], was[3], was.at(-1)]) { x.focus(); await polled(); out.push(focused(x)); } return [...out, kept(was).every(Boolean)];`), [7, true, true, true, true]);
  });
  await t.test('Projects: a new status line and a removed star each replace only their own node', () => {
    assert.deepEqual(page(`const was = rows(), star = document.querySelector('.starred'); was[0].focus(); fake['all/projects'][1].status.text = 'Blue'; await until(() => /Blue/.test(rows()[1].textContent)); const out = [kept(was), focused(was[0])];
      const now = rows(); fake.stars = []; await until(() => !document.querySelector('.starred')); return [...out, kept(now), focused(now[0]), star.isConnected];`), [[true, false, true], true, [true, true, true], true, false]);
  });
  await t.test('Projects: “Start on” stays open and keeps the keyboard, and a push shows Pushing… and then why it failed', () => {
    assert.deepEqual(page(`rows()[2].focus(); rows()[2].click(); const chip = document.querySelector('.group .pick .chip'), out = [rows()[2].getAttribute('aria-expanded'), focused(rows()[2])]; chip.focus(); await polled(); out.push(focused(chip)); rows()[2].click(); out.push(chip.isConnected);
      const act = () => document.querySelector('.row-acts button.act'), was = rows(); let answer; const f = window.fetch; window.fetch = (u, o) => String(u).endsWith('/sync/push') ? new Promise(ok => { answer = () => ok(new Response(JSON.stringify({ state: fake.sync['/p/berry'], error: 'test: refused' }), { headers: { 'content-type': 'application/json' } })); }) : f(u, o);
      act().click(); await polled(); out.push(act().textContent, act().disabled, kept(was)); answer(); await until(() => /refused/.test(rows()[1].textContent)); window.fetch = f;
      return [...out, act().textContent, act().disabled, [...document.querySelectorAll('.row-acts button.act')].map(b => b.textContent), kept(was)];`),
    ['true', true, true, false, 'Pushing…', true, [true, true, true], 'Push now', false, ['Push now', 'Fix with an agent'], [true, false, true]]);
  });
  await t.test('Learning: the same, with the review line and the link under the form', () => {
    assert.deepEqual(page(`location.hash = '#/learn'; await until(() => document.querySelector('.learn-row')); const link = document.querySelector('.learn-new + .list-note a'), was = [...rows(), ...document.querySelectorAll('.row-acts > *'), document.querySelector('.learn-today a'), link], out = [was.length];
      for (const x of [was[1], link]) { x.focus(); await polled(); out.push(focused(x)); } out.push(kept(was).every(Boolean));
      const now = rows(); now[0].focus(); fake['all/projects'][1].learn.steps = { done: 2, total: 4, next: 'Chords' }; await until(() => /Chords/.test(rows()[1].textContent)); out.push(kept(now), focused(now[0]));
      rows()[1].focus(); fake['all/projects'][1].learn.due = 1; await until(() => /Review 3 cards/.test(document.querySelector('.learn-today').textContent)); return [...out, focused(rows()[1]), document.querySelector('.learn-new + .list-note').textContent];`),
    [11, true, true, true, [true, false], true, true, 'A new topic gets its own folder in ~/learning. Already have a folder? Use that folder.']);
  });
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('Coming up: Practise first only on a coding test, and what it types, on a phone and a desktop, light and dark', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-practise-')), bin = path.join(state, 'bin'), session = `hub-practise-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  const day = n => new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-CA'), exam = 'Do the Acme coding test and the voice interview; the links are in the email from Monday';
  fs.mkdirSync(bin);
  for (const f of ['tailscale', 'claude']) fs.writeFileSync(path.join(bin, f), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(state, 'upcoming.json'), JSON.stringify([['a', exam, 4, 'me/jobs'], ['b', 'Do the Globex voice interview', 5, 'me/jobs'], ['c', 'Pay the electricity bill', 6, null]].map(([id, action, n, project]) => ({ id, action, due: day(n), project, done: false, remindedAt: [] }))));
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state, HUB_NTFY_TOPIC: '', PATH: [bin, process.env.PATH].join(path.delimiter) }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    const rows = () => [...document.querySelectorAll('.coming .group > .row')], btns = r => [...r.querySelectorAll('.btn')], box = () => document.querySelector('.new textarea'); ${body} })()`).result;
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  ab('open', `${base}#/threads`);
  for (const [w, h] of [['390', '844'], ['1280', '800']]) for (const theme of ['dark', 'light']) {
    const at = `${w} px, ${theme}`;
    ab('set', 'viewport', w, h); page(`localStorage.setItem('hub.theme', '${theme}'); location.hash = '#/threads';`); ab('reload');
    assert.deepEqual(page(`await until(() => rows().length === 3); const [r] = rows(), [d, p] = btns(r).map(b => b.getBoundingClientRect()), out = r.getBoundingClientRect();
      return [getComputedStyle(document.documentElement).colorScheme, rows().map(r => btns(r).map(b => b.textContent)), btns(r).at(-1).getAttribute('aria-label'), p && d && p.top === d.top && d.right < p.left && p.right <= out.right, ${w} > 1000 || (p.height >= 44 && d.height >= 44), document.documentElement.scrollWidth <= innerWidth];`),
    [theme, [['Do it', 'Practise first'], ['Do it'], ['Do it']], `Practise first: ${exam}`, true, true, true], at);
    // typed, not sent, and with no project, so Auto picks ~/leetcode; Do it beside it still goes to the row's own project
    assert.deepEqual(page(`btns(rows()[0])[1].click(); await until(() => box()); const out = [box().value, location.hash.split('?')[1]]; location.hash = '#/threads'; await until(() => rows().length === 3);
      btns(rows()[0])[0].click(); await until(() => box()?.value === ${JSON.stringify(exam)}); return [...out, location.hash.split('?')[1], (await fetch('/api/threads').then(r => r.json())).length];`),
    [`LeetCode mock test, like the real one: ${exam}. Ask me how long it is if you don't know, then start.`, 'new=', 'new=me%2Fjobs', 0], at);
  }
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('Coming up: far-off job applications share one closed row, with the count, the first one and every button inside, on a phone and a desktop', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-jobsrow-')), session = `hub-jobsrow-${process.pid}`, base = `http://127.0.0.1:${port}/`, file = path.join(state, 'upcoming.json');
  const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); }, read = id => JSON.parse(fs.readFileSync(file, 'utf8')).find(x => x.id === id);
  const long = 'Globex’s summer internship in Leeds, with the cover letter and the signed form from the college', stay = 'Ask Hooli if a summer stay is possible, and apply if it is';
  const list = [['near', 'Apply to Initech’s internship in Oslo', 2], ['long', `Apply to ${long}`, 3], ['stay', stay, 5], ['trial', 'Cancel the music trial before it charges', 6], ['ship', 'Apply to Umbrella’s internship in Boston', 8],
    ['chess', 'Register for the chess club evening', 9], ['bill', 'Pay the electricity bill', 12], ['rome', 'Apply to Vandelay’s internship in Rome', 20]].map(([id, action, n]) => ({ id, action, due: day(n), done: false, remindedAt: [] }));
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const shot = name => process.env.HUB_SHOTS && ab('screenshot', path.join(process.env.HUB_SHOTS, `${name}.png`));
  // main(): the lines outside the row; said(): the row's two lines; inside(): name and days of each line in it; again(): what another device's change does, without the minute's wait
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    const box = () => document.querySelector('.up-jobs'), head = () => box().querySelector('summary'), text = x => x?.textContent, main = () => [...document.querySelectorAll('.coming .group > .row')].map(r => text(r.querySelector('.name') ?? r));
    const said = () => [...head().querySelectorAll('.name, .meta')].map(text), inside = () => [...box().querySelectorAll(':scope > div.row')].map(r => text(r.querySelector('.name')).split(' ')[2] + ' ' + text(r.querySelector('.up-meta')));
    const line = s => [...document.querySelectorAll('.coming .row')].find(r => text(r.querySelector('.name'))?.includes(s)), btn = s => [...document.querySelectorAll('.up-form button')].find(b => b.textContent === s);
    const again = async () => { const old = document.querySelector('.coming .group'); line('music trial').querySelector('.up-meta button').click(); btn('Cancel').click(); await wait(500); return document.querySelector('.coming .group') !== old; };
    const posts = window.posts ??= []; if (!window.realFetch) { window.realFetch = window.fetch; window.fetch = (u, o) => { if (u === '/api/used' && o?.method === 'POST') posts.push(JSON.parse(o.body)); return realFetch(u, o); }; } ${body} })()`).result;
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  ab('open', base); page(`localStorage.setItem('hub.countTest', '1');`); // counts what you use also in a driven browser
  for (const [k, w, h] of [['phone', 390, 844], ['desktop', 1280, 800]]) {
    fs.writeFileSync(file, JSON.stringify(list)); ab('set', 'viewport', String(w), String(h)); ab('open', `${base}?${k}#/threads`);
    // closed at first: due in 2 days stays with the others, due in 3 is in the row, and 'more' counts only the lines outside it; the days show although the name is cut
    assert.deepEqual(page(`await until(box); const days = head().querySelector('.up-next > :last-child').getBoundingClientRect(), r = head().getBoundingClientRect();
      return [main(), box().open, said(), days.right <= r.right && days.width > 0, r.height >= 44, box() === box().parentNode.lastChild, document.documentElement.scrollWidth <= innerWidth];`),
    [['Apply to Initech’s internship in Oslo', 'Cancel the music trial before it charges', 'Register for the chess club evening', '1 more'], false, ['4 job applications', `next: ${long}, in 3 days`], true, true, true, true], k);
    shot(`jobs-${k}-closed`);
    // open: every line with its tick, date and Do it; still open after a redraw, and one opening is counted once
    assert.deepEqual(page(`head().click(); await wait(300); const out = [inside(), [...box().querySelectorAll(':scope > div.row')].every(r => r.querySelector('.check input') && r.querySelector('.btn'))];
      out.push(await again(), box().open, main().length); Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete document.visibilityState;
      await wait(100); return [...out, posts.map(p => p['jobs-row'] ?? 0).reduce((a, b) => a + b, 0)];`), [['Globex’s in 3 days', 'if in 5 days', 'Umbrella’s in 8 days', 'Vandelay’s in 20 days'], true, true, true, 4, 1], k);
    shot(`jobs-${k}-open`);
    // changing a date happens in place; a tap on the row can't fold the form away
    assert.deepEqual(page(`line('Umbrella').querySelector('.up-meta button').click(); const out = [!!box().querySelector('.up-form')]; head().click(); await wait(100); out.push(box().open);
      document.querySelector('.up-form input[type=date]').value = ${JSON.stringify(day(4))}; btn('Save').click(); await until(() => line('Umbrella')?.innerText.includes('in 4 days')); return [...out, box().open, inside()];`),
    [true, true, true, ['Globex’s in 3 days', 'Umbrella’s in 4 days', 'if in 5 days', 'Vandelay’s in 20 days']], k);
    assert.equal(read('ship').due, day(4), k);
    // a tick changes the count and the first one at once, and unticking brings them back
    assert.deepEqual(page(`const b = line('Globex').querySelector('.check input'); b.click(); await until(() => said()[0].startsWith('3')); const out = [said(), box().open]; b.click(); await until(() => said()[0].startsWith('4')); return [...out, said()[1]];`),
      [['3 job applications', 'next: Umbrella’s internship in Boston, in 4 days'], true, `next: ${long}, in 3 days`], k);
    // moved to 2 days from now it leaves the row; the three left are too few for one, so the list is as before
    assert.deepEqual(page(`line('Umbrella').querySelector('.up-meta button').click(); document.querySelector('.up-form input[type=date]').value = ${JSON.stringify(day(2))}; btn('Save').click(); await until(() => !box()); return [!!box(), main()];`),
      [false, ['Apply to Initech’s internship in Oslo', 'Apply to Umbrella’s internship in Boston', `Apply to ${long}`, '5 more']], k);
  }
  // a far-off job typed in as the fourth makes the row, already open, so what was added is on screen
  assert.deepEqual(page(`[...document.querySelectorAll('.coming button')].find(b => b.textContent === 'Add a deadline').click(); document.querySelector('.up-form input[type=text]').value = 'Apply to Wonka’s internship';
    document.querySelector('.up-form input[type=date]').value = ${JSON.stringify(day(30))}; btn('Add').click(); await until(box); return [box().open, inside().at(-1), said()[0]];`), [true, 'Wonka’s in 30 days', '4 job applications']);
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('Coming up: lines past their date share one closed row, with every button inside, Take all off and its Undo, on a phone and a desktop', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 120_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-pastrow-')), session = `hub-pastrow-${process.pid}`, base = `http://127.0.0.1:${port}/`, file = path.join(state, 'upcoming.json');
  const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); }, read = () => JSON.parse(fs.readFileSync(file, 'utf8')), open = () => read().filter(x => !x.done).map(x => x.id).sort().join(' ');
  const line = (id, action, n, more) => ({ id, action, due: day(n), done: false, remindedAt: [], ...more }), put = l => fs.writeFileSync(file, JSON.stringify(l));
  const today = ['Charge the camera', 'Feed the cat', 'Mow the lawn', 'Post the parcel', 'Wash the car'];
  const ahead = [line('a1', 'Pay the water bill', 1), line('a2', 'Book the dentist', 2), line('a3', 'Return the library books', 5), line('a4', 'Renew the bus pass', 9)];
  const list = [line('p1', 'Send the Globex form', -1), line('p2', 'Apply to Initech’s internship in Oslo', -2, { link: 'https://careers.example.com/jobs/41' }), line('p3', 'Call the plumber', -2), line('p4', 'Take the Hooli coding test', -3), line('p5', 'Sell the old bike', -4), line('p6', 'Cancel the music trial', -6), ...ahead,
    ...['Umbrella', 'Vandelay', 'Wonka', 'Stark'].map((c, i) => line(`j${i}`, `Apply to ${c}’s internship`, 10 + i))];
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const shot = name => process.env.HUB_SHOTS && ab('screenshot', path.join(process.env.HUB_SHOTS, `${name}.png`));
  // main(): the lines outside the rows; said(): the row's two lines; inside(): the lines in it
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    const box = () => document.querySelector('.up-past'), head = () => box().querySelector('summary'), text = x => x?.textContent, main = () => [...document.querySelectorAll('.coming .group > .row')].map(r => text(r.querySelector('.name') ?? r));
    const said = () => [...head().querySelectorAll('.name, .meta')].map(text), inside = () => [...document.querySelectorAll('.up-past > div.row .name')].map(text), take = () => [...box().querySelectorAll('.btn')].find(b => /^Take (all|it)/.test(b.textContent) && b.offsetParent);
    const line = s => [...document.querySelectorAll('.coming .row')].find(r => text(r.querySelector('.name'))?.includes(s)), btn = s => [...document.querySelectorAll('.up-form button, .toast button')].find(b => b.textContent === s), toast = () => document.querySelector('.toast')?.firstChild.textContent;
    const move = (s, d) => { line(s).querySelector('.up-meta button').click(); document.querySelector('.up-form input[type=date]').value = d; btn('Save').click(); };
    const refuse = (re, m) => { const real = window.fetch; window.fetch = (u, o) => re.test(u) && o?.method === m ? Promise.resolve(new Response('{"error":"The disk is full."}', { status: 500, headers: { 'content-type': 'application/json' } })) : real(u, o); return () => { window.fetch = real; }; }; ${body} })()`).result;
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  for (const [k, w, h] of [['phone', 390, 844], ['desktop', 1280, 800]]) {
    put(list); ab('set', 'viewport', String(w), String(h)); ab('open', `${base}?${k}#/threads`);
    // closed at first: what is still ahead has the 3 places, then N more, this row and the applications row; only the count is yellow
    assert.deepEqual(page(`await until(box); const g = [...box().parentNode.children], days = head().querySelector('.up-next > :last-child').getBoundingClientRect(), colour = s => getComputedStyle(head().querySelector(s)).color;
      return [main(), box().open, said(), g.slice(-3).map(x => x.className.split(' ').pop()), head().offsetHeight >= 44, days.width > 0 && days.right <= innerWidth, colour('.name .warn') !== colour('.name'), head().querySelectorAll('.warn').length, document.documentElement.scrollWidth <= innerWidth];`),
    [['Pay the water bill', 'Book the dentist', 'Return the library books', '1 more'], false, ['6 past their date', 'latest: Send the Globex form, yesterday'], ['row', 'up-past', 'up-jobs'], true, true, true, 1, true], k);
    shot(`past-${k}-closed`);
    // open with the keyboard: the latest first, each line with its own buttons, the last button last
    page('await until(box); head().focus();'); ab('press', 'Enter');
    assert.deepEqual(page(`await until(() => box().open); const has = s => [...line(s).querySelectorAll('.btn, a.btn')].map(text), b = [...box().querySelectorAll('.btn, .up-meta button')].filter(x => x.offsetParent);
      return [inside(), has('Globex'), has('Initech'), has('Hooli'), box().querySelectorAll('.check input').length, box().querySelectorAll('.up-meta button').length, text(take()), box().lastChild.contains(take()), ${k === 'phone'} ? b.filter(x => x.offsetHeight < 44).map(text) : []];`),
    [['Send the Globex form', 'Apply to Initech’s internship in Oslo', 'Call the plumber', 'Take the Hooli coding test', 'Sell the old bike', 'Cancel the music trial'], ['Do it'], ['Open', 'Prepare answers', 'I applied'], ['Do it', 'Practise first'], 6, 6, 'Take all 6 off', true, []], k);
    shot(`past-${k}-open`);
    // the minute’s check, its timer caught so the test needn’t wait: nothing new leaves the page alone, something new redraws it. Open and with the keyboard’s place kept both times
    page(`location.hash = '#/night'; await until(() => !box()); const real = window.setInterval; window.setInterval = (f, ms, ...a) => { if (ms === 5000) window.tick5 = f; return real(f, ms, ...a); }; location.hash = '#/threads'; await until(box); window.setInterval = real; return box().open;`);
    const minute = `for (let i = 0; i < 12; i++) await window.tick5(); await wait(300);`;
    assert.deepEqual(page(`const out = [box().open]; head().click(); head().focus(); const was = box(); ${minute} return [...out, box() === was, box().open, document.activeElement === head()];`), [false, true, true, true], k + ': closed again after leaving the screen');
    put(read().map(x => x.id === 'a1' ? { ...x, action: 'Pay the gas bill' } : x));
    assert.deepEqual(page(`const was = box(); ${minute} const out = [main()[0], box() === was, box().open, document.activeElement === head()]; line('plumber').querySelector('.check input').focus(); return out;`), ['Pay the gas bill', false, true, true], k);
    put(read().map(x => x.id === 'a1' ? { ...x, action: 'Pay the water bill' } : x));
    assert.deepEqual(page(`${minute} return [main()[0], document.activeElement === line('plumber').querySelector('.check input')];`), ['Pay the water bill', true], k);
    // changing a date happens in place, never folded away and without Take all meanwhile; a date ahead moves the line to the list, where it is in sight
    assert.deepEqual(page(`line('old bike').querySelector('.up-meta button').click(); const out = [!!box().querySelector('.up-form'), !!take()]; head().click(); await wait(100); out.push(box().open);
      document.querySelector('.up-form input[type=date]').value = ${JSON.stringify(day(3))}; btn('Save').click(); await until(() => main().includes('Sell the old bike')); return [...out, box().open, said()[0], text(take()), main()];`),
    [true, false, true, true, '5 past their date', 'Take all 5 off', ['Pay the water bill', 'Book the dentist', 'Sell the old bike', '2 more']], k);
    assert.deepEqual(page(`move('music trial', ${JSON.stringify(day(30))}); await until(() => main().includes('Cancel the music trial')); return [said()[0], main().at(-1), main().length];`), ['4 past their date', 'Cancel the music trial', 6], k + ': a far one opens the list instead of landing behind N more');
    // a tick changes the count, the latest and the button at once
    assert.deepEqual(page(`const b = line('Globex').querySelector('.check input'); b.click(); await until(() => said()[0].startsWith('3')); const out = [said(), text(take()), box().open]; b.click(); await until(() => said()[0].startsWith('4')); return [...out, said()[1], text(take())];`),
      [['3 past their date', 'latest: Apply to Initech’s internship in Oslo, 2 days ago'], 'Take all 3 off', true, 'latest: Send the Globex form, yesterday', 'Take all 4 off'], k);
    // one line can’t be saved and another arrived since the button was drawn: both stay, and Undo brings the rest back
    put([...read(), line('p7', 'Water the plants', -1)]);
    assert.deepEqual(page(`const again = refuse(/upcoming\\/p3$/, 'DELETE'); const b = take(); b.click(); const out = [b.disabled]; await until(() => toast()?.includes('removed')); again(); out.push(toast()); await until(() => inside().length === 2); return [...out, inside(), said()[0], box().open];`),
      [true, '3 removed from Coming up, 1 couldn’t be saved and stays', ['Water the plants', 'Call the plumber'], '2 past their date', true], k);
    assert.equal(open(), 'a1 a2 a3 a4 j0 j1 j2 j3 p3 p5 p6 p7', k);
    shot(`past-${k}-notice`);
    assert.deepEqual(page(`btn('Undo').click(); const out = [said()[0], box().open]; await wait(600); return [...out, said()[0], inside().length, text(take())];`), ['5 past their date', true, '5 past their date', 5, 'Take all 5 off'], k);
    assert.equal(open(), 'a1 a2 a3 a4 j0 j1 j2 j3 p1 p2 p3 p4 p5 p6 p7', k);
    // all of them off: no row, nothing else touched, the keyboard isn’t lost; an Undo the hub refuses says so
    assert.deepEqual(page(`take().focus(); take().click(); await until(() => !box()); const out = [!!box(), toast(), main().length, document.activeElement.textContent]; const again = refuse(/upcoming\\/p1$/, 'POST');
      btn('Undo').click(); await until(() => toast()?.includes('brought back')); again(); await until(() => inside().length === 4); return [...out, toast(), said()[0], box().open];`),
    [false, '5 removed from Coming up', 6, 'Add a deadline', '1 couldn’t be brought back', '4 past their date', true], k);
    assert.equal(open(), 'a1 a2 a3 a4 j0 j1 j2 j3 p2 p3 p4 p5 p6 p7', k);
    // nothing can be saved: nothing leaves, and there is nothing to undo
    assert.deepEqual(page(`const again = refuse(/upcoming\\/p/, 'DELETE'); take().click(); await until(() => toast()?.includes('stay')); again(); await wait(300); return [toast(), !!btn('Undo'), inside().length, take().disabled, box().querySelectorAll('.dim').length];`), ['4 couldn’t be saved and stay', false, 4, false, 0], k);
    // one alone is no row: after what is due today and tomorrow, still yellow. 5 due today are all in sight
    put([line('p1', 'Send the Globex form', -1), ...today.map((x, i) => line(`t${i}`, x, 0)), ...ahead]); ab('open', `${base}?${k}1#/threads`);
    assert.deepEqual(page(`await until(() => line('Globex')); return [!!box(), main(), text(line('Globex').querySelector('.warn'))];`), [false, today.concat('Pay the water bill', 'Send the Globex form', '3 more'), 'overdue 1 day'], k);
    shot(`past-${k}-single`);
    // Remove and Undo on a line behind N more: it comes back in sight. Two past their date, brought back one at a time, land in an open row
    assert.deepEqual(page(`[...document.querySelectorAll('.coming button')].find(b => b.textContent === '3 more').click(); line('bus pass').querySelector('.up-meta button').click(); btn('Remove').click(); await until(() => btn('Undo')); const out = [main().length]; btn('Undo').click(); await until(() => line('bus pass')); return [...out, main().length];`), [9, 10], k);
    put([line('p1', 'Send the Globex form', -1), line('p3', 'Call the plumber', -2)]); ab('open', `${base}?${k}2#/threads`);
    assert.deepEqual(page(`await until(box); const out = [box().open, main()]; head().click(); line('plumber').querySelector('.up-meta button').click(); btn('Remove').click(); await until(() => !box()); out.push(main()); btn('Undo').click(); await until(box); return [...out, box().open, said()[0]];`),
      [false, [], ['Send the Globex form'], true, '2 past their date'], k);
  }
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('Open on a line with a link: Coming up, For you, Loose ends and Sort them; after it I applied ticks the line and types the message, on a phone and a desktop', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 120_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-open-')), bin = path.join(state, 'bin'), jobs = path.join(state, 'jobs'), base = `http://127.0.0.1:${port}/`, session = `hub-open-${process.pid}`, at = Date.now() - 1e6, key = '2026-12-21';
  for (const d of [bin, jobs, path.join(state, 'night', key)]) fs.mkdirSync(d, { recursive: true });
  for (const f of ['tailscale', 'claude']) fs.writeFileSync(path.join(bin, f), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(state, 'projects.tsv'), `jobs\t${jobs}\t-\t-\n`);
  const day = n => new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-CA'), JOB = 'https://careers.example.com/jobs/41?ref=a&b="><i>x', BILL = 'https://pay.example.org/bill/7', GLOBEX = 'Apply to Globex’s summer internship in Leeds', WATER = 'Pay the water bill';
  const dated = [['a', GLOBEX, 3, JOB], ['b', WATER, 4, BILL], ['c', 'Book the dentist', 5]], item = (i, action, link, over) => ({ id: `s:${i}`, action, repo: jobs, due: null, from: ['Look for jobs'], settledBy: null, lines: [`s:${i}`], ...(link && { link }), ...over });
  const end = (id, action, d, link) => ({ id, action, also: [], repo: jobs, first: `2026-12-${d}`, last: `2026-12-${d}`, nights: 1, at, done: false, doneAt: null, settledBy: null, ...(link && { link }) });
  const file = f => path.join(state, f), read = f => JSON.parse(fs.readFileSync(file(f), 'utf8')), RUN = `night/${key}/run.json`;
  const fill = () => {
    fs.writeFileSync(file('upcoming.json'), JSON.stringify(dated.map(([id, action, n, link]) => ({ id, action, due: day(n), project: 'jobs', repo: jobs, done: false, remindedAt: [], ...(link && { link }) }))));
    fs.writeFileSync(file('loose.json'), JSON.stringify([end('l1', 'Apply to Initech', '10', JOB.replace('41', '43')), end('l2', 'Call the plumber', '11'), end('l3', 'Return the books', '12'), end('l4', 'Oil the door', '13'), end('l5', 'Paint the fence', '14')]));
    fs.writeFileSync(file(RUN), JSON.stringify({ key, state, branch: 'x', status: 'reported', notified: true, startAt: at, endedAt: at, wakeAt: at, tz: 'UTC', trees: {}, steps: [],
      forYou: [item(0, 'Apply to Hooli', JOB.replace('41', '42')), item(1, 'Sell the old bike?', BILL), item(2, 'Clean the oven'), item(3, 'Read the page', 'javascript:alert(1)')] }));
  };
  fill();
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state, HUB_NTFY_TOPIC: '', PATH: [bin, process.env.PATH].join(path.delimiter) }, stdio: 'ignore' });
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const self = (await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self).id, night = `#/d/${encodeURIComponent(self)}/night`;
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  // tap: a real click on the button; the page an Open link leads to is made up, so only the going there is held back
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    window.held ??= !document.addEventListener('click', e => { if (e.target.closest('a[target="_blank"]')) e.preventDefault(); });
    const row = w => [...document.querySelectorAll('.foryou .row.top')].find(r => r.querySelector('.name').innerText.includes(w)), seen = r => [...r.querySelectorAll('.btn')].filter(b => b.offsetParent), names = r => seen(r).map(b => b.innerText);
    const tap = (r, l) => seen(r).find(b => b.innerText === l).click(), box = () => document.querySelector('.new textarea'), typed = () => /^I applied/.test(box()?.value), fits = () => document.documentElement.scrollWidth <= innerWidth;
    const link = r => { const a = r.querySelector('a.btn'); return [a.getAttribute('href'), a.target, a.rel, a.getAttribute('aria-label')]; }, big = r => seen(r).every(b => b.offsetHeight >= 44 && b.offsetWidth >= 44); ${body} })()`).result;
  const saved = async (ok, what) => { for (let i = 0; !ok(); i++) { assert.ok(i < 80, `the hub never saved it: ${what}`); await new Promise(r => setTimeout(r, 50)); } };
  const href = n => new URL(JOB.replace('41', n)).href, applied = (what, n) => [`I applied to ${what} ${href(n)}`, 'new=jobs'];
  ab('open', `${base}#/threads`);
  for (const [w, h] of [['390', '844'], ['1280', '800']]) {
    const phone = w === '390'; fill(); ab('set', 'viewport', w, h); page(`localStorage.removeItem('hub.opened'); location.hash = '#/threads';`); ab('reload');
    // Coming up: Open on the two with a link, I applied only after it and only on the job
    assert.deepEqual(page(`await until(() => row('dentist')); const g = row('Globex'), b = row('water'); const out = [[g, b, row('dentist')].map(names), link(g), g.querySelector('i'), ${!phone} || (big(g) && big(b)), fits()];
      tap(g, 'Open'); tap(b, 'Open'); return [...out, names(g), names(b), ${!phone} || big(g), fits()];`),
    [[['Open', 'Prepare answers'], ['Open', 'Do it'], ['Do it']], [href('41'), '_blank', 'noopener noreferrer', `Open careers.example.com: ${GLOBEX}`], null, true, true, ['Open', 'Prepare answers', 'I applied'], ['Open', 'Do it'], true, true], w);
    ab('reload'); // an iPhone may have thrown the app out meanwhile
    assert.deepEqual(page(`await until(() => row('Globex')); const out = names(row('Globex')); localStorage.setItem(${JSON.stringify(`hub.draft.${self}/new`)}, 'half a thought'); tap(row('Globex'), 'I applied'); await until(box);
      return [out, box().value, location.hash.split('?')[1], document.querySelector('.toast')?.innerText.includes('Replaced the message')];`), [['Open', 'Prepare answers', 'I applied'], ...applied(GLOBEX.replace('Apply to ', ''), '41'), true], w);
    await saved(() => read('upcoming.json').find(x => x.id === 'a').done, 'the tick in Coming up'); assert.equal((await fetch(`${base}api/threads`).then(r => r.json())).length, 0, 'typed, not sent');
    // For you: a job, a question, a plain line, and an address that must never become a link
    page(`location.hash = ${JSON.stringify(night)};`);
    assert.deepEqual(page(`await until(() => row('Hooli')); const j = row('Hooli'), q = row('old bike'); const out = [[j, q, row('oven'), row('Read the page')].map(names), link(j)[3], ${!phone} || (big(j) && big(q)), fits()]; tap(j, 'Open'); tap(q, 'Open');
      out.push(names(j), names(q), ${!phone} || big(j), fits()); tap(j, 'I applied'); await until(typed); return [...out, box().value, location.hash.split('?')[1]];`),
    [[['Open', 'Prepare answers', 'Not now'], ['Open', 'Yes', 'No', 'Not now'], ['Do it', 'Not now'], ['Do it', 'Not now']], 'Open careers.example.com: Apply to Hooli', true, true, ['Open', 'Prepare answers', 'Not now', 'I applied'], ['Open', 'Yes', 'No', 'Not now'], true, true, ...applied('Hooli', '42')], w);
    await saved(() => read(RUN).ticks?.['s:0'], 'the tick in the report');
    // Loose ends: the row, then the same line as a card; I applied counts as Done there
    page(`location.hash = ${JSON.stringify(night)};`);
    assert.deepEqual(page(`const fold = () => [...document.querySelectorAll('.foryou details')].at(-1), card = () => document.querySelector('.sort'), btns = () => names(card().querySelector('.sort-b')); await until(fold); fold().querySelector('summary').click(); await until(() => fold().open);
      const out = [names(row('Initech')), fits()]; fold().querySelector('[data-line="sort:start"]').click(); out.push(btns()); tap(card(), 'Open'); out.push(btns(), big(card().querySelector('.sort-b')), fits());
      tap(card(), 'I applied'); await until(typed); return [...out, box().value, location.hash.split('?')[1]];`),
    [['Open', 'Prepare answers', 'Not now'], true, ['Done', 'Not now', 'Keep', 'Prepare answers', 'Open'], ['Done', 'Not now', 'Keep', 'Prepare answers', 'Open', 'I applied'], true, true, ...applied('Initech', '43')], w);
    await saved(() => read('loose.json').find(x => x.id === 'l1').done, 'the tick in Loose ends');
  }
  // refused: the line is open again and he is told; the message is still there to send
  fill(); page(`location.hash = '#/threads';`); ab('reload');
  assert.deepEqual(page(`await until(() => row('Globex')); const real = window.fetch; window.fetch = (u, o) => /upcoming\\/a$/.test(u) ? Promise.resolve(new Response('{"error":"test: the disk is full"}', { status: 500, headers: { 'content-type': 'application/json' } })) : real(u, o);
    if (!names(row('Globex')).includes('I applied')) tap(row('Globex'), 'Open'); tap(row('Globex'), 'I applied'); await until(box); await until(() => /disk is full/.test(document.querySelector('.toast')?.innerText)); window.fetch = real; return [/disk is full/.test(document.querySelector('.toast')?.innerText), box().value.startsWith('I applied to Globex')];`), [true, true]);
  assert.equal(read('upcoming.json').find(x => x.id === 'a').done, false);
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('Prepare answers instead of Do it on a job line, in Coming up, its closed row, For you, Loose ends and Sort them, on two phones and a desktop', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 150_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-answers-')), bin = path.join(state, 'bin'), jobs = path.join(state, 'jobs'), base = `http://127.0.0.1:${port}/`, session = `hub-answers-${process.pid}`, at = Date.now() - 1e6, key = '2026-12-21';
  for (const d of [bin, jobs, path.join(state, 'night', key)]) fs.mkdirSync(d, { recursive: true });
  for (const f of ['tailscale', 'claude']) fs.writeFileSync(path.join(bin, f), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(state, 'projects.tsv'), `jobs\t${jobs}\t-\t-\n`);
  const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); }, ODD = 'https://careers.example.com/jobs/41?ref=a&b="><i>x', put = (f, x) => fs.writeFileSync(path.join(state, f), JSON.stringify(x));
  const near = 'Apply to Globex’s summer internship in Leeds', far = 'Apply to Umbrella’s internship in Boston', many = 'Apply first to Acme, Hooli and Initech; they show no deadline, so they could close any time', end = 'Apply to Vandelay soon; they interview as applications arrive';
  put('upcoming.json', [['near', near, 1, ODD], ['test', 'Do the Acme coding test', 2], ['bill', 'Pay the electricity bill', 2], ['far', far, 5], ['f2', 'Apply to Wonka’s internship', 6], ['f3', 'Apply to Stark’s internship', 7], ['f4', 'Apply to Wayne’s internship', 8]]
    .map(([id, action, n, link]) => ({ id, action, due: day(n), project: id === 'far' ? null : 'jobs', done: false, remindedAt: [], ...(link && { link }) })));
  put('loose.json', [end, 'Call the plumber', 'Return the books', 'Oil the door', 'Paint the fence'].map((action, i) => ({ id: `l${i}`, action, also: [], repo: jobs, first: `2026-12-1${i}`, last: `2026-12-1${i}`, nights: 1, at, done: false, doneAt: null, settledBy: null, ...(!i && { link: ODD }) })));
  const item = (i, action, over) => ({ id: `s:${i}`, action, repo: jobs, due: null, from: ['Look for jobs'], settledBy: null, lines: [`s:${i}`], ...over });
  put(`night/${key}/run.json`, { key, state, branch: 'x', status: 'reported', notified: true, startAt: at, endedAt: at, wakeAt: at, tz: 'UTC', trees: {}, steps: [],
    forYou: [item(0, many, { link: ODD }), item(1, 'Should a night task apply to Soylent’s internship (yes sends nothing)?'), item(2, 'Clean the oven'), item(3, 'Apply to Tyrell’s internship', { settledBy: 'Look for jobs' })] });
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state, HUB_NTFY_TOPIC: '', PATH: [bin, process.env.PATH].join(path.delimiter) }, stdio: 'ignore' });
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const self = (await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self).id, night = `#/d/${encodeURIComponent(self)}/night`, draft = `hub.draft.${self}/new`;
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const shot = name => { if (process.env.HUB_SHOTS) { page('await wait(600);'); ab('screenshot', path.join(process.env.HUB_SHOTS, `${name}.png`)); } }; // after the screen change has faded
  // fine(): every button of that row is on screen, not cut, and on a phone big enough for a finger; go(): tap it and read the form it opens
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    const row = w => [...document.querySelectorAll('.foryou .row.top')].find(r => r.querySelector('.name').textContent.includes(w)), seen = r => [...r.querySelectorAll('.btn')].filter(b => b.offsetParent), names = r => seen(r).map(b => b.textContent);
    const fine = r => document.documentElement.scrollWidth <= innerWidth && seen(r).every(b => { const x = b.getBoundingClientRect(); return x.left >= 0 && x.right <= innerWidth && b.scrollWidth <= b.clientWidth && (innerWidth > 1000 || (x.height >= 44 && x.width >= 44)); });
    const box = () => document.querySelector('.new textarea'), fold = i => [...document.querySelectorAll('.foryou details')].at(i), card = () => document.querySelector('.sort-b');
    const heights = () => [...new Set([...document.querySelectorAll('.foryou .row.top .btn')].filter(b => b.offsetParent).map(b => b.offsetHeight))]; // of every row's buttons in these lists
    const go = async r => { const b = seen(r).find(b => b.textContent === 'Prepare answers'), label = b.getAttribute('aria-label'); b.click(); await until(() => box()?.value.startsWith('Prepare my answers')); return [label, box()?.value, location.hash.split('?')[1]]; }; ${body} })()`).result;
  const opens = (action, link, project = 'jobs') => [`Prepare answers: ${action}`, answersText(action, link), `new=${project}`], JOB = 'Prepare answers';
  ab('open', `${base}#/threads`); page(`localStorage.setItem('hub.countTest', '1');`); // counts what you use also in a driven browser
  for (const [w, h] of [[320, 640], [390, 844], [1280, 800]]) {
    const tall = w > 1000 ? 36 : 44;
    ab('set', 'viewport', String(w), String(h)); page(`localStorage.removeItem(${JSON.stringify(draft)}); location.hash = '#/threads';`); ab('reload');
    assert.deepEqual(page(`await until(() => row('Globex')); const r = row('Globex'); return [names(r), names(row('coding test')), names(row('bill')), fine(r), heights()];`), [['Open', JOB], ['Do it', 'Practise first'], ['Do it'], true, [tall]], w);
    page(`document.querySelector('.up-jobs summary').click(); await wait(300);`); shot(`answers-${w}-coming`);
    assert.deepEqual(page(`const r = row('Umbrella'), out = [names(r), fine(r), ...await go(r)]; await wait(100); return [...out, box().scrollTop, box().offsetHeight > 200, document.documentElement.scrollWidth <= innerWidth];`), [[JOB], true, ...opens(far, null, ''), 0, true, true], `${w}: in the closed row, with no project`);
    shot(`answers-${w}-form`);
    // the message typed there and never sent is offered back; the address in the new one is text, on its own line
    assert.deepEqual(page(`box().value = 'half a thought'; box().dispatchEvent(new Event('input', { bubbles: true })); location.hash = '#/threads'; await until(() => row('Globex')); const out = await go(row('Globex'));
      const t = document.querySelector('.toast'); out.push(t.innerText.includes('Replaced the message')); [...t.querySelectorAll('button')].find(b => b.textContent === 'Undo').click(); await until(() => box()?.value === 'half a thought'); return [...out, box().value];`),
    [...opens(near, ODD), true, 'half a thought'], w);
    page(`localStorage.removeItem(${JSON.stringify(draft)}); location.hash = ${JSON.stringify(night)}; await until(() => row('Hooli')); row('Hooli').scrollIntoView({ block: 'center' });`); shot(`answers-${w}-foryou`);
    assert.deepEqual(page(`await wait(300); fold(0).open = true; await until(() => seen(row('Tyrell')).length); const r = row('Hooli'); return [names(r), names(row('Soylent')), names(row('oven')), names(row('Tyrell')), fine(r), heights(), ...await go(r)];`),
      [['Open', JOB, 'Not now'], ['Yes', 'No', 'Not now'], ['Do it', 'Not now'], ['Do it'], true, [tall], ...opens(many, ODD)], w);
    page(`location.hash = ${JSON.stringify(night)}; await until(() => row('Hooli')); fold(-1).open = true; await until(() => row('Vandelay')?.offsetParent);`);
    assert.deepEqual(page(`const r = row('Vandelay'); return [names(r), names(row('plumber')), fine(r), heights(), ...await go(r)];`), [['Open', JOB, 'Not now'], ['Do it', 'Not now'], true, [tall], ...opens(end, ODD)], w);
    page(`location.hash = ${JSON.stringify(night)}; await until(() => row('Hooli')); fold(-1).open = true; await until(() => document.querySelector('[data-line="sort:start"]')?.offsetParent); document.querySelector('[data-line="sort:start"]').click(); await until(card); card().scrollIntoView({ block: 'center' }); await wait(400);`); shot(`answers-${w}-sort`);
    assert.deepEqual(page(`return [names(card()), fine(card()), ...await go(card())];`), [['Done', 'Not now', 'Keep', JOB, 'Open'], true, ...opens(end, ODD)], w);
  }
  assert.equal((await fetch(`${base}api/threads`).then(r => r.json())).length, 0, 'typed, never sent');
  assert.equal(page(`let n = 0; const real = window.fetch; window.fetch = (u, o) => { if (u === '/api/used' && o?.method === 'POST') n += JSON.parse(o.body)['prepare-answers'] ?? 0; return real(u, o); }; location.hash = '#/threads'; await until(() => row('Globex')); await go(row('Globex'));
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete document.visibilityState; await wait(200); return n > 0;`), true, 'counted in What you use');
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('Coming up’s own sign-in line: Sign in, the command and Copy, nothing to tick; the two steps come back after a reload, in Accounts too, on a phone and a desktop', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 120_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-signin-')), bin = path.join(state, 'bin'), session = `hub-signin-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  for (const d of ['bin', '.claude-personal', '.claude-school']) fs.mkdirSync(path.join(state, d));
  for (const d of ['.claude-personal', '.claude-school']) fs.writeFileSync(path.join(state, d, '.claude.json'), '{}');
  fs.writeFileSync(path.join(state, 'signed-in.json'), '{"school":true}');
  const due = n => new Date(Date.now() + n * 86_400_000), day = n => due(n).toLocaleDateString('en-CA');
  fs.writeFileSync(path.join(state, 'upcoming.json'), JSON.stringify([{ id: 'a', action: 'Renew the Claude personal sign-in on this PC with `claude auth login`', due: day(1), done: false }, { id: 'b', action: 'Pay the electricity bill', due: day(2), done: false }]));
  fs.writeFileSync(path.join(bin, 'tailscale'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh
if [ "$2" = login ]; then
  printf "If the browser didn't open, visit:\\nhttps://claude.ai/oauth/authorize?state=$$\\nPaste code here if prompted > "
  while read -r code; do case "$code" in
    good'#'*) echo '{"loggedIn":true,"email":"me@example.com"}' > "${state}/school"; exit 0;; *'#'*) exit 1;; *) echo "That doesn't look like the full code." >&2;;
  esac; done; exit 1
fi
case "$CLAUDE_CONFIG_DIR" in *school) cat "${state}/school" 2>/dev/null || { echo '{"loggedIn":false}'; exit 1; }; exit 0;; esac
echo '{"loggedIn":true,"loginExpiresAt":"${due(6).toISOString()}"}'
`, { mode: 0o755 });
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state, HUB_NTFY_TOPIC: '', PATH: [bin, process.env.PATH].join(path.delimiter) }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const { id: self } = (await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self);
  ab('open', `${base}#/threads`);
  for (const [w, h] of [['390', '844'], ['1280', '800']]) {
    ab('set', 'viewport', w, h); ab('reload');
    assert.deepEqual(ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), rows = () => [...document.querySelectorAll('.coming .group > .row')]; for (let i = 0; i < 80 && rows().length < 3; i++) await wait(100);
      let copied; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async x => { copied = x; } } });
      const line = rows()[2], copy = line.querySelector('.fix button'), box = line.getBoundingClientRect(), c = copy.getBoundingClientRect(), edge = r => Math.round(r.querySelector('.body').getBoundingClientRect().left); copy.click(); await wait(50);
      return [rows().map(r => [r.querySelector('.name').textContent, r.querySelector('.meta').textContent, r.querySelectorAll('input').length, [...r.querySelectorAll('button')].map(b => b.textContent)]), copied, copy.textContent,
        c.height >= 44 && c.right <= box.right && line.scrollWidth <= line.clientWidth, Math.abs(edge(rows()[1]) - edge(line)) <= 1]; })()`).result,
    [[[`Claude school is signed out on ${self}`, 'now', 0, ['Sign in', 'Copy']], ['Pay the electricity bill', 'in 2 days', 1, ['in 2 days', 'Do it']], [`Sign in to Claude personal again on ${self}`, 'in 6 days', 0, ['Sign in', 'Copied']]],
      'CLAUDE_CONFIG_DIR=~/.claude-personal claude auth login', 'Copied', true, true], `${w} px`);
  }

  // the two steps, in the school line of Coming up and in Accounts
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async (f, what) => { for (let i = 0; i < 100; i++) { const v = await f(); if (v) return v; await wait(100); } throw new Error('never: ' + (what ?? f)); };
    const line = () => [...document.querySelectorAll('.coming .row.top, .acct')].find(r => /Claude school/.test(r.textContent)), box = () => line()?.querySelector('.signin'), form = () => box()?.querySelector('form'), btn = name => [...box().querySelectorAll('button')].find(b => b.textContent === name && !b.hidden);
    const code = v => { const i = form().querySelector('input'); i.focus(); i.value = v; btn('Finish').click(); return until(() => box()?.querySelector('[role=alert]')?.textContent, 'an answer'); };
    const fits = () => [...box().querySelectorAll('a, button:not([hidden]), input')].every(x => { const r = x.getBoundingClientRect(); return Math.round(r.height) >= 44 && r.left >= 0 && r.right <= innerWidth; }) && line().scrollWidth <= line().clientWidth;
    ${body} })()`).result;
  const shot = name => process.env.SHOTS && ab('screenshot', path.join(process.env.SHOTS, `signin-${name}.png`));
  for (const [w, h, where] of [['390', '844', '#/threads'], ['1280', '800', `#/d/${self}?tab=accounts`]]) {
    fs.rmSync(path.join(state, 'school'), { force: true }); // signed out again
    fs.writeFileSync(path.join(state, '.claude-school', '.credentials.json'), w); // the hub looks again within 15 s
    for (let i = 0; !(await fetch(`${base}api/info`).then(r => r.json())).accounts.school.signedOut; i++) { assert.ok(i < 200, 'still signed in'); await new Promise(r => setTimeout(r, 100)); }
    ab('set', 'viewport', w, h); ab('open', `${base}${where}`); ab('reload');
    page(`await until(box); await wait(300);`); shot(`${w}-closed`);
    const [link, ...a] = page(`btn('Sign in').click(); await until(form); const x = form().querySelector('a'); return [x.href, x.target, x.rel, document.activeElement === x, fits(), box().querySelector('.fix')];`);
    assert.match(link, /^https:\/\/claude\.ai\/oauth\/authorize\?state=\d+$/); assert.deepEqual(a, ['_blank', 'noopener noreferrer', true, true, null], JSON.stringify(page(`return [...box().querySelectorAll('a, button, input')].map(x => [x.textContent, x.getBoundingClientRect().height, x.getBoundingClientRect().right]).concat(line().scrollWidth, line().clientWidth);`))); shot(`${w}-open`);
    ab('reload'); // what iOS does to an app left for the browser
    assert.equal(page(`await until(form, 'the steps after a reload'); return form().querySelector('a').href;`), link);
    assert.deepEqual(page(`const said = await code('WORD-half'); return [said, form().querySelector('input').value, btn('Finish').disabled, fits()];`), ['That doesn’t look like the full code. Copy all of it, including the # in the middle.', 'WORD-half', false, true]); shot(`${w}-half`);
    // a poll that brings news doesn't take the field away, and nothing of the code is on this device
    fs.writeFileSync(path.join(state, 'upcoming.json'), JSON.stringify([{ id: `n${w}`, action: 'A new bill', due: day(3), done: false }]));
    assert.deepEqual(page(`form().querySelector('input').focus(); await wait(6000); return [form()?.querySelector('input').value, document.activeElement.tagName, JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes('WORD-')];`), ['WORD-half', 'INPUT', false]);
    assert.deepEqual(page(`const said = await code('wrong#x'); return [said, btn('Finish') ?? null, !!btn('Start again'), form().querySelector('input').value];`), ['Claude didn’t accept that code. Start again for a new link.', null, true, 'wrong#x']); shot(`${w}-refused`);
    assert.notEqual(page(`btn('Start again').click(); await until(() => btn('Finish')); return form().querySelector('a').href;`), link);
    assert.deepEqual(page(`btn('Cancel').click(); await wait(300); return [!!form(), !!btn('Sign in'), document.activeElement.textContent, (await fetch('/api/accounts/school/signin').then(r => r.json())).url];`), [false, true, 'Sign in', null]);
    page(`btn('Sign in').click(); await until(form); const i = form().querySelector('input'); i.focus(); i.value = 'good#x'; btn('Finish').click(); await until(() => !box(), 'the box goes'); await wait(300);`); shot(`${w}-done`);
    assert.deepEqual(page(`return [document.querySelector('.toast').firstChild.textContent, line()?.textContent ?? null];`), ['Signed in as me@example.com', w === '390' ? null : 'Claude schoolReady. Usage shows after its first turn'], where);
  }
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('a job set to a signed-out account: one yellow line with Sign in and the command, its own small line, and the reason in the report, on two phones and a desktop', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 120_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-cantrun-')), bin = path.join(state, 'bin'), session = `hub-cantrun-${process.pid}`, base = `http://127.0.0.1:${port}/`, night = path.join(state, 'night');
  for (const d of ['bin', '.claude-oak', '.claude-pinecone']) fs.mkdirSync(path.join(state, d));
  for (const d of ['.claude-oak', '.claude-pinecone']) fs.writeFileSync(path.join(state, d, '.claude.json'), '{}');
  fs.writeFileSync(path.join(state, 'signed-in.json'), '{"oak":true,"pinecone":true}');
  const job = (id, title, account) => ({ id, title, prompt: title, source: 'you', status: 'queued', at: 1, account });
  fs.writeFileSync(path.join(state, 'night.json'), JSON.stringify({ settings: { enabled: true, tz: 'UTC', tzAuto: false }, tasks: [job('a', 'Check my email for replies from the garden club', 'pinecone'), job('b', 'Sweep the yard', 'oak')], recurring: [{ id: 'r', title: 'Sort the post', prompt: 'Sort the post', on: true, account: 'pinecone' }] }));
  const step = (id, title, more) => ({ id, kind: 'task', title, source: 'you', status: 'skipped', ...more });
  const run = (key, why, steps, at) => { fs.mkdirSync(path.join(night, key), { recursive: true }); fs.writeFileSync(path.join(night, key, 'run.json'), JSON.stringify({ key, state, branch: `night/${key}`, status: 'reported', notified: true, why, startAt: at, endedAt: at + 1e6, wakeAt: at + 2e6, tz: 'UTC', trees: {}, steps })); };
  run('2026-12-20', 'What’s left needs an account that reached its night budget.', [step('o', 'An older job', { waitingFor: 'pinecone' })], Date.now() - 2e8); // from before the reason was kept
  run('2026-12-21', '1 job needs Claude pinecone, which is signed out. The rest needs an account that reached its night budget.', [step('x', 'Check my email', { account: 'pinecone', waitingFor: 'pinecone', waitingWhy: 'signed out' }), step('y', 'Water the plants', { account: 'oak', waitingFor: 'oak' })], Date.now() - 1e8);
  fs.writeFileSync(path.join(bin, 'tailscale'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\ncase "$CLAUDE_CONFIG_DIR" in *pinecone) cat "${state}/pinecone" 2>/dev/null || { echo '{"loggedIn":false}'; exit 1; }; exit 0;; esac\necho '{"loggedIn":true}'\n`, { mode: 0o755 });
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state, HUB_NTFY_TOPIC: '', PATH: [bin, process.env.PATH].join(path.delimiter) }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const self = (await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self).id, at = `#/d/${encodeURIComponent(self)}/night`;
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 200; i++) { const v = f(); if (v) return v; await wait(100); } throw new Error('never: ' + f); };
    const row = (all, text) => [...document.querySelectorAll(all)].find(r => r.querySelector('.name')?.textContent.includes(text)), line = () => row('.checks .row', 'can’t run'), meta = (all, text) => row(all, text)?.querySelector('.meta').textContent; ${body} })()`).result;
  const shot = name => process.env.SHOTS && ab('screenshot', path.join(process.env.SHOTS, `cantrun-${name}.png`));
  ab('open', `${base}${at}`);
  for (const [w, h] of [['390', '844'], ['320', '700'], ['1280', '900']]) {
    ab('set', 'viewport', w, h); ab('open', `${base}${at}`); ab('reload');
    assert.deepEqual(page(`await until(line); const l = line(), n = l.querySelector('.name'), edge = l.getBoundingClientRect().right;
      return [[...document.querySelectorAll('.checks .name')].filter(x => x.textContent.includes('can’t run')).length, n.firstChild.textContent, l.querySelector('.meta').textContent, l.querySelector('.dot').className, [...l.querySelectorAll('button')].map(b => b.textContent), l.querySelector('code').textContent,
        [...l.querySelectorAll('button, code, .name')].every(x => x.getBoundingClientRect().right <= edge) && n.scrollWidth <= n.clientWidth && document.documentElement.scrollWidth <= innerWidth, [...l.querySelectorAll('button')].every(b => b.offsetHeight >= 44)];`),
    [1, '2 jobs can’t run tonight: Claude pinecone is signed out', 'Check my email for replies from the garden club, and 1 more.', 'dot warn', ['Sign in', 'Copy'], 'CLAUDE_CONFIG_DIR=~/.claude-pinecone claude auth login', true, true], `${w} px`);
    page(`line().scrollIntoView({ block: 'center' });`); shot(`${w}-ready`);
    assert.deepEqual(page(`return [meta('.uplist .row', 'Check my email'), meta('.uplist .row', 'Sweep').toLowerCase(), meta('.row', 'Sort the post'), meta('.nstep .row', 'Check my email'), meta('.nstep .row', 'Water')];`),
      ['Yours · Waits for Claude pinecone, signed out', 'yours · runs on oak', 'Waits for Claude pinecone, signed out · This setup and the hub', 'Not reached · waiting for Claude pinecone, signed out', 'Not reached · waiting for Claude oak'], `${w} px`);
    assert.deepEqual(page(`return [...document.querySelectorAll('.uplist .meta, .nstep .meta')].filter(x => /signed out/.test(x.textContent)).map(x => x.scrollWidth <= x.clientWidth);`), [true, true], `${w} px: the reason is never cut off`);
    page(`row('.uplist .row', 'Check my email').scrollIntoView({ block: 'center' });`); shot(`${w}-upnext`);
    page(`row('.nstep .row', 'Check my email').scrollIntoView({ block: 'center' });`); shot(`${w}-report`);
    ab('open', `${base}${at}?key=2026-12-20`);
    assert.equal(page(`await until(() => row('.nstep .row', 'An older job')); return meta('.nstep .row', 'An older job');`), 'Not reached · waiting for Claude pinecone', 'a report from before');
  }
  // signed in meanwhile, maybe on another device: both lines go by themselves
  ab('open', `${base}${at}`); page(`await until(line);`);
  fs.writeFileSync(path.join(state, 'pinecone'), '{"loggedIn":true}'); fs.writeFileSync(path.join(state, '.claude-pinecone', '.credentials.json'), '{}');
  assert.equal(page(`await until(() => !line() && document.querySelector('.checks')); return meta('.uplist .row', 'Check my email').toLowerCase();`), 'yours · runs on pinecone');
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('night-shift threads stay behind the Night chip in every thread list and in search', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 120_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-nights-')), bin = path.join(state, 'bin'), session = `hub-nights-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  for (const d of ['threads', 'bin', '.claude-personal']) fs.mkdirSync(path.join(state, d));
  fs.writeFileSync(path.join(state, '.claude-personal', '.claude.json'), '{}');
  fs.writeFileSync(path.join(bin, 'tailscale'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\n[ "$1" = auth ] && { echo \'{"loggedIn":true}\'; exit 0; }\nexec sleep 100\n', { mode: 0o755 }); // a turn that keeps working
  const add = (id, title, project, minutes, text, more) => { const at = Date.now() - minutes * 60_000;
    fs.writeFileSync(path.join(state, 'threads', `${id}.json`), JSON.stringify({ id, title, status: 'idle', provider: 'personal', project: { name: project, path: state }, queue: [], sessions: {}, createdAt: at, updatedAt: at, seenAt: at,
      turns: [{ id: `u-${id}`, role: 'user', text: 'hello' }, { id: `a-${id}`, role: 'assistant', provider: 'personal', status: 'done', startedAt: at - 60_000, endedAt: at, items: [{ kind: 'text', text }] }], ...more })); };
  add('day1', 'Fix the login page', 'me/site', 600, 'The lighthouse score is fine.');
  add('day2', 'Lighthouse photos', 'me/photos', 660, 'Sorted.');
  add('old', 'Plan the garden', 'me/garden', 60 * 24 * 5, 'Tomatoes first.');
  for (let i = 0; i < 35; i++) add(`n${i}`, `Night · Tidy up ${i}`, 'site · night', 60 + i, 'Checked the lighthouse again.', { night: '2026-01-02' });
  add('ask', 'Pick a colour', 'me/site', 50, 'Which one?'); // its question was still open when the hub stopped: nobody can answer it any more
  const ask = path.join(state, 'threads', 'ask.json'), a = JSON.parse(fs.readFileSync(ask, 'utf8'));
  a.turns[1].items.push({ kind: 'question', id: 'q1', status: 'pending', questions: [] }); fs.writeFileSync(ask, JSON.stringify(a));
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state, HUB_NTFY_TOPIC: '', PATH: [bin, process.env.PATH].join(path.delimiter) }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  // ids(list): the threads a list shows, folders included; chip(list): its Night chip; type(q): into a search box
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    const LISTS = { side: '.side-threads', main: '#app main' }, $ = (l, s) => document.querySelector(LISTS[l] + ' ' + s), all = (l, s) => [...document.querySelectorAll(LISTS[l] + ' ' + s)];
    const ids = l => all(l, 'a[href*="/t/"]').map(a => a.getAttribute('href').split('/t/')[1].split('?')[0]), chip = l => $(l, '.list-tools .chip'), more = l => all(l, 'button').find(b => /night threads$/.test(b.textContent));
    const type = (q, s) => { q.value = s; q.dispatchEvent(new Event('input')); }, sideQ = document.querySelector('.side-q'), mainQ = () => $('main', '.toolbar input'); ${body} })()`).result;
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const get = p => fetch(`${base}api/${p}`).then(r => r.json()), post = (p, body = {}) => fetch(`${base}api/${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
  const self = (await get('devices')).find(d => d.self).id;
  const fork = (await post('threads/n3/fork')).id;
  await post('threads/n1/messages', { text: 'go on' });
  for (let i = 0; i < 50 && (await get('threads')).find(x => x.id === 'n1').status !== 'running'; i++) await new Promise(r => setTimeout(r, 100));
  const sum = Object.fromEntries((await get('threads')).map(x => [x.id, x]));
  assert.deepEqual([sum[fork].night, sum.n1.night, sum.n1.status, sum.ask.waiting], [false, true, 'running', 0], 'a fork is a daytime thread; one night thread works; a question from before the restart no longer waits');
  const day = ['ask', fork, 'day1', 'day2', 'old'].sort();

  // the search route: the cap must not fill up with night hits, and an app that doesn't send night=0 gets the old answer
  const bare = await get('threads/search?q=lighthouse'), mine = await get('threads/search?q=lighthouse&night=0');
  assert.ok(Array.isArray(bare) && bare.length === 30 && !bare.some(x => x.id === 'day1'), 'without the choice: 30 hits, the night crowding out the day');
  assert.deepEqual([mine.hits.map(x => x.id).sort(), mine.night.length], [['day1', fork].sort(), 35]);
  assert.deepEqual(await get('threads/search?q=li&night=0'), { hits: [], night: [] });

  ab('open', base); ab('set', 'viewport', '1280', '800');
  ab('eval', `localStorage.setItem('hub.sort', 'history'); location.hash = '#/threads'; 1`); ab('reload');
  await t.test('off by default, with the working one counted on the chip, in the sidebar, Threads and the machine’s own list', () => {
    const r = page(`await until(() => ids('side').length && ids('main').length); await wait(500);
      const out = ['side', 'main'].map(l => [ids(l).sort(), chip(l).getAttribute('aria-pressed'), chip(l).getAttribute('aria-label'), !!chip(l).querySelector('.spin')]);
      location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}`)}; await until(() => !mainQ() && ids('main').length); return [...out, [ids('main').sort(), chip('main').getAttribute('aria-pressed'), chip('main').getAttribute('aria-label'), !!chip('main').querySelector('.spin')]];`);
    for (const x of r) assert.deepEqual(x, [day, 'false', 'Night threads, 1 working', true]);
  });
  await t.test('By project leaves them out too, in both lists', () => {
    assert.deepEqual(page(`localStorage.setItem('hub.sort', 'project'); location.hash = '#/threads'; await until(() => mainQ() && ids('main').length); type(sideQ, ''); await wait(100);
      const out = ['side', 'main'].map(l => ids(l).sort()); localStorage.setItem('hub.sort', 'history'); location.hash = '#/projects'; await wait(400); location.hash = '#/threads'; await until(() => mainQ() && ids('main').length > 4); type(sideQ, ''); return out;`),
    [day.filter(x => x !== 'old'), day.filter(x => x !== 'old')]);
  });
  await t.test('one chip switches every list at once and keeps rows, focus and an open rename box', () => {
    assert.deepEqual(page(`const row = l => $(l, 'a[href$="/t/day1"]'), was = ['side', 'main'].map(row), out = [];
      chip('main').focus(); chip('main').click(); out.push(ids('side').length, ids('main').length, chip('side').getAttribute('aria-pressed'), document.activeElement === chip('main'));
      was[0].focus(); chip('side').click(); out.push(ids('side').length, ids('main').length, document.activeElement === was[0]);
      was[1].parentElement.querySelector('.ren').click(); const f = document.querySelector('.ren-field'); f.value = 'Half typed';
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true }); chip('main').dispatchEvent(down); chip('main').click();
      out.push(down.defaultPrevented, ids('side').length, ids('main').length, document.activeElement === f && f.value); f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return [...out, ['side', 'main'].every((l, i) => row(l) === was[i])];`),
    [40, 40, 'true', true, 5, 5, true, true, 40, 40, 'Half typed', true]);
  });
  await t.test('remembered after a reload', () => {
    ab('reload');
    assert.deepEqual(page(`await until(() => ids('side').length && ids('main').length); const out = [ids('side').length, ids('main').length, chip('main').getAttribute('aria-pressed')]; chip('side').click(); return [...out, ids('main').length];`), [40, 40, 'true', 5]);
  });
  await t.test('an open night thread shows in the sidebar while it is open', () => {
    assert.deepEqual(page(`location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}/t/n7`)}; await until(() => ids('side').includes('n7')); const n = ids('side').length;
      location.hash = '#/threads'; await until(() => mainQ() && ids('main').length); return [n, ids('side').length, ids('main').length];`), [6, 5, 5]);
  });
  await t.test('search says how many it left out, and that row brings them in and back', () => {
    // side: 35 titles say "tidy up", one of them the daytime fork; main: day2 by title, 35 night threads by what was said
    assert.deepEqual(page(`type(sideQ, 'tidy up'); const out = [ids('side').length, more('side').textContent]; more('side').click(); out.push(ids('side').length, more('side').textContent); more('side').click(); type(sideQ, 'tidy up 9'); out.push(ids('side').length, $('side', '.side-empty').textContent, more('side').textContent); type(sideQ, '');
      type(mainQ(), 'lighthouse'); await until(() => more('main')); const last = all('main', '.group').at(-1), kept = $('main', 'a[href$="/t/day2"]');
      out.push(ids('main').sort(), more('main').textContent, last.contains(more('main')) && last.children.length === 1);
      more('main').focus(); more('main').click(); await until(() => ids('main').length > 4); out.push(ids('main').length, more('main').textContent, document.activeElement === more('main'), kept === $('main', 'a[href$="/t/day2"]'));
      more('main').click(); const now = ids('main').some(x => /^n/.test(x)); await until(() => ids('main').length === 3); return [...out, now, ids('main').length];`),
    [1, '35 more in night threads', 36, 'Hide night threads', 0, 'No daytime thread matches “tidy up 9”.', '1 in night threads', ['day1', 'day2', fork].sort(), '35 more in night threads', true, 31, 'Hide night threads', true, true, false, 3]);
  });
  await t.test('on a 360px phone the chip fits and is easy to tap; an older hub’s night hits are filtered in the app', () => {
    ab('set', 'device', 'Galaxy S25'); ab('reload'); // 360px wide, a touch screen
    const r = page(`await until(() => ids('main').length); const real = window.fetch, json = x => new Response(JSON.stringify(x), { headers: { 'content-type': 'application/json' } });
      const hit = (id, night) => ({ id, turnId: 'a', snippet: 'an older lighthouse', thread: { id, title: id, night, waiting: 0, status: 'idle', updatedAt: Date.now() } });
      window.fetch = async (u, o) => { u = String(u);
        if (/api\\/devices/.test(u)) return json([...await (await real(u, o)).json(), { id: 'old-laptop', hub: true, online: true, info: {} }]);
        if (/old-laptop.*search/.test(u)) return json([hit('older-night', true), hit('older-day', false)]);
        return real(u, o); };
      location.hash = '#/projects'; await wait(500); location.hash = '#/threads'; await until(() => mainQ() && ids('main').length && all('main', '.mfilter .chip').length === 3); await wait(300);
      const c = chip('main').getBoundingClientRect(), tabs = all('main', '.list-tools [role=tab]'), out = [innerWidth, matchMedia('(pointer: coarse)').matches, c.height >= 44, c.right <= innerWidth, document.documentElement.scrollWidth <= innerWidth, tabs.every(b => b.scrollWidth <= b.clientWidth && b.offsetHeight >= 44)];
      type(mainQ(), 'lighthouse'); await until(() => more('main')); return [...out, ids('main').includes('older-day'), ids('main').includes('older-night'), more('main').textContent, more('main').offsetHeight >= 44];`);
    assert.deepEqual(r, [360, true, true, true, true, true, true, false, '36 more in night threads', true]);
  });
  await t.test('only night threads: the empty text points at the chip', () => {
    assert.deepEqual(page(`location.hash = '#/projects'; await wait(500); window.fetch = (r => async (u, o) => /all\\/threads/.test(String(u)) ? new Response(JSON.stringify((await (await r(u, o)).json()).filter(t => t.night && !t.waiting)), { headers: { 'content-type': 'application/json' } }) : r(u, o))(window.fetch);
      location.hash = '#/threads'; await until(() => /^Only/.test($('main', '.list-note')?.textContent)); return [$('main', '.list-note').textContent, !!chip('main')];`), ['Only night-shift threads so far. Turn on Night to see them.', true]);
  });
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('a project folder opened by a working thread closes when it ends; only the owner’s own tap is remembered', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 120_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-folders-')), bin = path.join(state, 'bin'), done = path.join(state, 'done'), session = `hub-folders-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  for (const d of ['threads', 'bin', '.claude-personal']) fs.mkdirSync(path.join(state, d));
  fs.writeFileSync(path.join(state, '.claude-personal', '.claude.json'), '{}');
  fs.writeFileSync(path.join(bin, 'tailscale'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  // fake claude: a turn works until the file `done` is there
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh
[ "$1" = auth ] && { echo '{"loggedIn":true}'; exit 0; }
cat > /dev/null
echo '{"type":"system","subtype":"init","session_id":"s1"}'
while [ ! -e "$HOME/done" ]; do sleep 0.1; done
echo '{"type":"result","is_error":false,"result":"ok"}'
`, { mode: 0o755 });
  for (const [i, [id, project]] of [['s1', 'me/site'], ['s2', 'me/site'], ['p1', 'me/photos'], ['p2', 'me/photos']].entries()) { const at = Date.now() - (i + 1) * 3600_000;
    fs.writeFileSync(path.join(state, 'threads', `${id}.json`), JSON.stringify({ id, title: `Thread ${id}`, status: 'idle', provider: 'personal', project: { name: project, path: state }, queue: [], sessions: {}, createdAt: at, updatedAt: at, seenAt: at,
      turns: [{ id: `u-${id}`, role: 'user', text: 'hello' }, { id: `a-${id}`, role: 'assistant', provider: 'personal', status: 'done', startedAt: at - 60_000, endedAt: at, items: [{ kind: 'text', text: 'Hi.' }] }] })); }
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state, HUB_NTFY_TOPIC: '', PATH: [bin, process.env.PATH].join(path.delimiter) }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  // folder(list, name): its <details>; open(name): [sidebar, Threads screen]; busy(id): the thread works, in both lists
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    const LISTS = { side: '.side-threads', main: '#app main' }, folder = (l, name) => [...document.querySelectorAll(LISTS[l] + ' .tfolder')].find(d => d.querySelector('.fn').textContent === name);
    const open = name => ['side', 'main'].map(l => folder(l, name)?.open), saved = name => localStorage.getItem('hub.fold.me/' + name), link = (l, id) => document.querySelector(LISTS[l] + ' a[href$="/t/' + id + '"]');
    const busy = id => ['side', 'main'].filter(l => link(l, id)).every(l => link(l, id).parentElement.closest('.is-run') || link(l, id).matches('.is-run')), ready = () => until(() => folder('side', 'site') && folder('main', 'site')); ${body} })()`).result;
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const call = (p, body) => fetch(`${base}api/${p}`, { headers: { connection: 'close', 'content-type': 'application/json' }, ...(body && { method: 'POST', body: JSON.stringify(body) }) }).then(r => r.json());
  const self = (await call('devices')).find(d => d.self).id;
  const status = async (id, want) => { for (let i = 0; (await call('threads')).find(x => x.id === id).status !== want; i++) { assert.ok(i < 80, `${id} never got to ${want}`); await new Promise(r => setTimeout(r, 100)); } };
  let n = 0; // the hub turns away the same text twice in a minute
  const work = async id => { fs.rmSync(done, { force: true }); await call(`threads/${id}/messages`, { text: `go on ${++n}` }); await status(id, 'running'); };
  const finish = async id => { fs.writeFileSync(done, ''); await status(id, 'idle'); };

  ab('open', base); ab('set', 'viewport', '1280', '800'); ab('eval', `location.hash = '#/threads'; 1`);
  assert.deepEqual(page(`await ready(); await wait(300); return [open('site'), open('photos')];`), [[false, false], [false, false]]);

  await t.test('the sidebar’s Menu, Hub and New thread stay in place, focus included, when a thread changes', () => {
    // the account meters above the list are drawn again on every change: a new one means the sidebar has repainted
    assert.deepEqual(page(`const top = s => document.querySelector('.side-top ' + s), out = [];
      for (const s of ['.logo-btn', '.brand a', '.navbtn']) {
        const el = top(s), board = top('.board'); el.focus();
        await fetch('/api/threads/s1/seen', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
        out.push([await until(() => top('.board') !== board), document.activeElement === el, top(s) === el]);
      }
      document.activeElement.blur(); return out;`), Array(3).fill([true, true, true]));
  });
  await t.test('opened by a working thread, closed when it ends, nothing saved', async () => {
    await work('s1');
    assert.deepEqual(page(`await until(() => open('site').every(Boolean)); await wait(200); return [open('site'), open('photos'), saved('site')];`), [[true, true], [false, false], null]);
    await finish('s1');
    assert.deepEqual(page(`await until(() => !open('site').some(Boolean)); await wait(200); return [open('site'), saved('site')];`), [[false, false], null]);
  });
  await t.test('opened by a tap: open after a reload, and after a thread in it has worked and ended', async () => {
    assert.equal(page(`folder('side', 'photos').querySelector('summary').click(); await wait(200); return saved('photos');`), '1');
    ab('reload');
    assert.deepEqual(page(`await ready(); await wait(300); return [open('photos'), open('site')];`), [[true, true], [false, false]]);
    await work('p1'); page(`return until(() => busy('p1'));`); await finish('p1');
    assert.deepEqual(page(`await until(() => !busy('p1')); await wait(300); return [open('photos'), saved('photos')];`), [[true, true], '1']);
  });
  await t.test('the keyboard: Enter and Space open and close it, and that is remembered too', () => {
    const press = key => { ab('press', key); return page(`await wait(200); return [folder('main', 'photos').open, saved('photos')];`); };
    page(`folder('main', 'photos').querySelector('summary').focus(); return 1;`);
    assert.deepEqual([press('Enter'), press('Space'), press('Enter'), press('Space')], [[false, '0'], [true, '1'], [false, '0'], [true, '1']]);
  });
  await t.test('stays open while a thread of it is on screen, then closes', async () => {
    page(`location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}/t/s2`)}; return until(() => folder('side', 'site').open);`);
    await work('s1'); page(`return until(() => busy('s1'));`); await finish('s1');
    assert.deepEqual(page(`const ended = await until(() => !busy('s1')); await wait(300); const during = folder('side', 'site').open; location.hash = '#/threads'; await ready(); await wait(300); return [ended, during, open('site'), saved('site')];`), [true, true, [false, false], null]);
  });
  await t.test('a finished reply says whether the owner is there: yes after a tap, no after an idle minute or a page that scrolled itself; on a phone it sets the icon’s number', async () => {
    ab('set', 'viewport', '390', '800'); // a phone: no sidebar to keep the icon's number right
    page(`location.hash = ${JSON.stringify(`#/d/${encodeURIComponent(self)}/t/s2`)}; await until(() => document.querySelector('#app .band.quiet'));
      window.told = []; window.icon = []; window.realFetch = window.fetch; window.realNow = Date.now;
      window.lists = []; window.older = false; // older: a hub from before /api/all/unread
      window.fetch = async (u, o) => { if (/threads\\/s2\\/seen$/.test(u)) told.push(JSON.parse(o.body)); if (/\\/all\\//.test(u)) lists.push(u); return older && /all\\/unread$/.test(u) ? new Response('{"error":"Not found"}', { status: 404 }) : realFetch(u, o); };
      navigator.setAppBadge = async n => { icon.push(n); }; navigator.clearAppBadge = async () => { icon.push(0); }; return 1;`);
    const reply = async () => { await work('s2'); assert.ok(page(`return until(() => document.querySelector('#app .band.running'));`)); await finish('s2'); return page(`await until(() => told.length && icon.length); await wait(100); return [told.splice(0), icon.splice(0).length > 0];`); };
    const { x, y } = page(`const r = document.querySelector('#app h1').getBoundingClientRect(); return { x: Math.round(r.x + 5), y: Math.round(r.y + 5) };`);
    ab('mouse', 'move', String(x), String(y)); ab('mouse', 'down'); ab('mouse', 'up');
    assert.deepEqual(await reply(), [[{ here: true }], true]);
    // the number: from the small address, or from the full list on an older hub; the same either way
    const number = async older => { page(`older = ${older}; lists.length = 0; return 1;`); await work('s2'); assert.ok(page(`return until(() => document.querySelector('#app .band.running'));`)); await finish('s2');
      return page(`await until(() => icon.length); await wait(100); told.length = 0; const { unreadCount } = await import('/status.js'); return [lists.splice(0), icon.splice(0).at(-1) === unreadCount(await (await realFetch('/api/all/threads')).json())];`); };
    assert.deepEqual(await number(false), [['/api/all/unread'], true]);
    assert.deepEqual(await number(true), [['/api/all/unread', '/api/all/threads'], true]);
    page(`older = false; return 1;`);
    page(`Date.now = () => realNow() + 61_000; document.documentElement.style.minHeight = '3000px'; scrollTo(0, 500); await wait(200); scrollTo(0, 0); await wait(200); return 1;`);
    assert.deepEqual(await reply(), [[{ here: false }], true]);
    ab('press', 'Shift'); assert.deepEqual(await reply(), [[{ here: true }], true], 'a key counts too');
    page(`document.hasFocus = () => false; return 1;`); assert.deepEqual(await reply(), [[{ here: false }], true], 'another window is in front');
    page(`delete document.hasFocus; Date.now = realNow; window.fetch = realFetch; document.documentElement.style.minHeight = ''; location.hash = '#/threads'; return 1;`);
    ab('set', 'viewport', '1280', '800'); page(`return ready();`);
  });
  for (const l of ['side', 'main']) await t.test(`stays open around a rename box or the keyboard's place in it (${l === 'side' ? 'sidebar' : 'Threads screen'})`, async () => {
    const other = l === 'side' ? 'main' : 'side';
    await work('s1');
    assert.equal(page(`await until(() => open('site').every(Boolean)); link('${l}', 's2').parentElement.querySelector('.ren').click(); const f = document.querySelector('.ren-field'); f.value = 'Half typed'; return document.activeElement === f;`), true);
    await finish('s1');
    // the sidebar holds every redraw back while a name is typed; the Threads screen redraws around it
    assert.deepEqual(page(`await wait(1000); const f = document.querySelector('.ren-field'), out = [folder('${l}', 'site').open, !!f && document.activeElement === f && f.value];
      f?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return out;`), [true, 'Half typed']);
    await work('s1');
    page(`await until(() => open('site').every(Boolean) && busy('s1')); link('${l}', 's2').focus(); return 1;`);
    ab('press', 'Shift'); // the keyboard is in use
    await finish('s1');
    assert.deepEqual(page(`await until(() => !folder('${other}', 'site').open); await wait(200); return [folder('${other}', 'site').open, folder('${l}', 'site').open, document.activeElement === link('${l}', 's2')];`), [false, true, true]);
    page(`document.activeElement.blur(); return 1;`);
    await work('p1'); await finish('p1'); // any change redraws the lists
    assert.deepEqual(page(`await until(() => !folder('${l}', 'site').open); return [open('site'), saved('site')];`), [[false, false], null]);
  });
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('a job link opened from a reply asks “did you apply?”, and a pasted one offers the two usual lines, on a phone and a desktop', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-joblink-')), session = `hub-joblink-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  const bin = path.join(T, 'bin'), home = path.join(T, 'home'), state = path.join(T, 'state'), A = 'https://jobs.lever.co/acme/1', B = 'https://careers.example.com/2';
  for (const d of [bin, path.join(home, '.claude-personal'), path.join(state, 'threads')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, '.claude-personal', '.claude.json'), '{}');
  // a reply that takes about 8 seconds to write, the job link on its first line
  const say = text => JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh
[ "$1" = auth ] && { echo '{"loggedIn":true}'; exit 0; }
cat > /dev/null
echo '{"type":"system","subtype":"init","session_id":"s1"}'
printf '%s\\n' '${say(`[Acme](${A})\n\n${'A line of the reply.\n\n'.repeat(60)}`)}'
for i in $(seq 40); do printf '%s\\n' '${say('One more line.\n\n')}'; sleep 0.2; done
echo '{"type":"result","is_error":false,"result":"ok"}'
`, { mode: 0o755 });
  const text = `[Acme Intern](${A}), Leeds\n\n| Company | City | Link |\n|---|---|---|\n| Globex | York | [Apply](${B}) |\n\n[Notes](https://example.com/notes) and \`${A}\`\n\n\`\`\`\n${A}\n\`\`\``;
  const sizes = [['phone', 320, 568], ['desktop', 1280, 800]];
  for (const [k] of sizes) fs.writeFileSync(path.join(state, 'threads', `${k}.json`), JSON.stringify({ id: k, title: `Jobs ${k}`, status: 'idle', provider: 'personal', queue: [], sessions: {}, createdAt: 1, updatedAt: 2, turns: [{ id: 'u', role: 'user', text: 'What is open?' },
    { id: 'a', role: 'assistant', provider: 'personal', status: 'done', endedAt: 2, items: [{ kind: 'text', text }] }] }));
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: home, HUB_DIR: T, HUB_PORT: String(port), HUB_STATE: state, HUB_NTFY_TOPIC: '', PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) }, stdio: 'ignore' });
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(T, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  // tap() taps a link and says whether the app left it alone; the page's last listener then keeps the test off the network
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    if (!window.taps) { window.taps = []; addEventListener('click', e => { if (e.target.closest?.('.prose a')) { taps.push(!e.defaultPrevented); e.preventDefault(); } }); }
    const box = () => document.querySelector('.composer textarea[aria-label="Message"]'), bar = () => document.querySelector('.jobbar'), words = () => document.querySelector('.job-words'), link = s => [...document.querySelectorAll('.turn .prose a')].find(a => a.textContent === s);
    const tap = s => { link(s).click(); return taps.at(-1); }, press = s => [...document.querySelectorAll('.jobbar button, .job-words button')].find(b => (b.textContent || b.getAttribute('aria-label')) === s && b.offsetParent).click();
    const said = () => bar().hidden ? '' : bar().querySelector('.jl').textContent, type = s => { box().value = s; box().dispatchEvent(new Event('input')); }; ${body} })()`).result;
  const self = encodeURIComponent((await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self).id);
  for (const [k, w, h] of sizes) await t.test(k, () => {
    ab('set', 'viewport', String(w), String(h)); ab('open', `${base}?${k}#/d/${self}/t/${k}`); // a full load: with only the # new, the last thread is still there for a moment
    // a normal link: nothing. A job link opens as before, and the bar is there at once with everything on the screen and big enough to tap
    assert.deepEqual(page(`await until(() => link('Notes')); const out = [tap('Notes'), said()]; type('Two questions'); out.push(tap('Acme Intern'), said());
      const r = [...bar().querySelectorAll('button'), document.querySelector('.send')].map(b => b.getBoundingClientRect());
      return [...out, r.every(x => x.left >= 0 && x.right <= innerWidth && x.bottom <= innerHeight), innerWidth >= 1000 || r.slice(0, 4).every(x => x.width >= 44 && x.height >= 44), document.documentElement.scrollWidth <= innerWidth];`),
    [true, '', true, 'Acme Intern: did you apply?', true, true, true], k);
    // two opened: the newest first, named after its row; a reload keeps both, and what was typed
    assert.equal(page(`tap('Apply'); tap('Acme Intern'); tap('Apply'); return said();`), 'Globex (York): did you apply?1 more');
    ab('reload');
    assert.deepEqual(page(`await until(() => said() && document.querySelector('.msg-user-wrap .act:last-child')); const out = [said()]; document.querySelector('.msg-user-wrap .act:last-child').click(); out.push(said()); document.querySelector('[aria-label="Cancel editing"]').click(); out.push(said());
      press('I applied'); out.push(said()); press('Later'); return [...out, said(), box().value, localStorage.getItem('hub.jobs')];`),
    ['Globex (York): did you apply?1 more', '', 'Globex (York): did you apply?1 more', 'Acme Intern: did you apply?', '', `Two questions\nI applied to Globex (York) ${B}\nLater: Acme Intern ${A}`, '[]'], k);
    // the close button adds nothing, and a day-old link is dropped
    assert.deepEqual(page(`type(''); tap('Acme Intern'); press('Don’t ask about Acme Intern'); const out = [said(), box().value]; tap('Acme Intern');
      localStorage.setItem('hub.jobs', JSON.stringify(JSON.parse(localStorage.getItem('hub.jobs')).map(j => ({ ...j, at: j.at - 25 * 3600_000 })))); type(''); return [...out, said()];`), ['', '', ''], k);
    // a pasted link alone: two chips, gone with anything else typed; they only type
    assert.deepEqual(page(`const out = [words().hidden]; type('${A}'); out.push(words().hidden); type('${A} is this open?'); out.push(words().hidden); type('https://example.com/notes'); out.push(words().hidden);
      type('${A}'); press('Did I apply to this?'); out.push(words().hidden, box().value); type(''); return [...out, document.querySelectorAll('.msg-user').length];`), [true, false, true, true, true, `${A} Did I apply to this?`, 1], k);
  });
  await t.test('while a reply is being written, the bar doesn’t move a reader who scrolled up', () => {
    ab('set', 'viewport', '320', '568');
    assert.deepEqual(page(`const { id } = await fetch('/api/threads', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"text":"start"}' }).then(r => r.json());
      location.hash = '#/d/${self}/t/' + id; await until(() => document.querySelector('.prose.live') && link('Acme')); await wait(300);
      for (let y = scrollY; y > 0; y -= 200) { scrollTo(0, y - 200); await wait(20); } await wait(200); // in steps, like a finger
      const y = scrollY, len = () => document.querySelector('.prose.live')?.textContent.length, was = len(); tap('Acme'); await wait(900);
      return [said(), scrollY === y, len() > was, document.documentElement.scrollHeight > 2 * innerHeight, document.querySelector('.stop').getBoundingClientRect().bottom <= innerHeight];`), ['Acme: did you apply?', true, true, true, true]);
  });
});

test('what the project’s list says about a job link shows after it in a reply and over a pasted one, and is looked up again after a turn', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 120_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-listed-')), session = `hub-listed-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  const bin = path.join(T, 'bin'), home = path.join(T, 'home'), state = path.join(T, 'state'), jobs = path.join(T, 'jobs'), bare = path.join(T, 'bare'), file = path.join(jobs, '.hub', 'links.txt');
  for (const d of [bin, path.join(home, '.claude-personal'), path.join(state, 'threads'), path.dirname(file), bare]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, '.claude-personal', '.claude.json'), '{}');
  const at = (co, n) => `https://jobs.${co}.example/careers/web-intern-${n}`;
  const list = extra => ['# invented', `${at('acme', 11111)}\tApplied Dec 23 · APP-1220`, `${at('globex', 22222)}\tRejected Dec 20 · APP-0911`, `${at('initech', 44444)}\tApplied`, `${at('initech', 44444)}\tRejected`,
    `${at('umbrella', 55555)}\t<img src=x onerror="window.hacked=1">`, ...extra].join('\n');
  fs.writeFileSync(file, list([]));
  // the agent of this test: it starts its reply, adds a line to the list and changes another (both longer), then ends
  const say = text => JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
  fs.writeFileSync(path.join(T, 'after.txt'), list([`${at('hooli', 33333)}\tInterview Jan 8, bring the signed form · APP-1301`]).replace('Applied Dec 23 · APP-1220', 'Interview Jan 12, second round with the team · APP-1220'));
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh
[ "$1" = auth ] && { echo '{"loggedIn":true}'; exit 0; }
cat > /dev/null
echo '{"type":"system","subtype":"init","session_id":"s1"}'
printf '%s\\n' '${say(`Marked [Hooli](${at('hooli', 33333)}) as sent.`)}'
printf '%s\\n' '${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: `Marked [Hooli](${at('hooli', 33333)}) as sent.` }] } })}'
sleep 2.5
cat '${path.join(T, 'after.txt')}' > '${file}'
echo '{"type":"result","is_error":false,"result":"ok"}'
`, { mode: 0o755 });
  const row = (n, co, city, id) => `| ${n} | ${co} | ${city} | [Apply](${at(co.toLowerCase(), id)}) |`;
  const text = `Five are worth a look. [Acme Web Intern](${at('acme', 11111)}?utm_source=list) is the closest match, and [their page](https://acme.example/about) has more.\n\n| # | Company | City | Link |\n|---|---|---|---|\n${[row(1, 'Acme', 'Leeds', 11111), row(2, 'Globex', 'York', 22222), row(3, 'Hooli', 'Porto', 33333), row(4, 'Initech', 'Ghent', 44444), row(5, 'Umbrella', 'Turin', 55555)].join('\n')}\n\n${Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of the notes.`).join('\n\n')}`;
  const sizes = [['phone', 390, 844], ['desktop', 1280, 800]];
  for (const [k] of sizes) for (const [id, name, dir] of [[k, 'jobs', jobs], [`${k}-bare`, 'bare', bare]]) fs.writeFileSync(path.join(state, 'threads', `${id}.json`), JSON.stringify({ id, title: `Internships ${id}`, project: { name, path: dir }, status: 'idle', provider: 'personal', queue: [], sessions: {}, createdAt: 1, updatedAt: 2,
    turns: [{ id: 'u', role: 'user', text: 'Which ones should I apply to?' }, { id: 'a', role: 'assistant', provider: 'personal', status: 'done', endedAt: 2, items: [{ kind: 'text', text }] }] }));
  fs.writeFileSync(path.join(state, 'projects.tsv'), `jobs\t${jobs}\t-\t-\nbare\t${bare}\t-\t-\n`);
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: home, HUB_DIR: T, HUB_PORT: String(port), HUB_STATE: state, HUB_NTFY_TOPIC: '', PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) }, stdio: 'ignore' });
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(T, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const shot = name => process.env.HUB_SHOTS && ab('screenshot', path.join(process.env.HUB_SHOTS, `${name}.png`)); // HUB_SHOTS=<folder>: keep pictures for a report
  // calls: what the app asked, counted by wrapping fetch; broken makes it fail like a hub without the route
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 200 && !f(); i++) await wait(20); return !!f(); };
    if (!window.calls) { window.calls = []; const real = fetch; window.fetch = (u, o) => { if (!/\\/links$/.test(u)) return real(u, o); calls.push(JSON.parse(o.body).urls); return window.broken ? Promise.resolve(new Response('{"error":"Not found"}', { status: 404 })) : real(u, o); };
      addEventListener('click', e => { if (e.target.closest?.('.prose a')) e.preventDefault(); }); }
    const box = () => document.querySelector('.composer textarea[aria-label="Message"]'), type = s => { box().value = s; box().dispatchEvent(new Event('input')); }, says = () => { const e = document.querySelector('.says'); return e.hidden ? '' : e.textContent; };
    const tags = () => [...document.querySelectorAll('.linktag')].map(e => e.previousElementSibling.textContent + ': ' + e.textContent), btn = s => [...document.querySelectorAll('button')].find(b => b.textContent === s && b.offsetParent); ${body} })()`).result;
  const self = encodeURIComponent((await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self).id);
  const before = ['Acme Web Intern: Applied Dec 23 · APP-1220', 'Apply: Applied Dec 23 · APP-1220', 'Apply: Rejected Dec 20 · APP-0911', 'Apply: <img src=x onerror="window.hacked=1">'];
  for (const [k, w, hgt] of sizes) await t.test(k, () => {
    fs.writeFileSync(file, list([])); fs.utimesSync(file, new Date(), new Date(Date.now() - (k === 'phone' ? 60_000 : 30_000)));
    ab('set', 'viewport', String(w), String(hgt)); ab('open', `${base}?${k}#/d/${self}/t/${k}`);
    // each link the list knows, as text; one that isn't on it, two lines that disagree and an ordinary link get nothing. The page still opens on its last line
    assert.deepEqual(page(`await until(() => tags().length); await wait(300); return [tags(), !!window.hacked, innerHeight + scrollY >= document.documentElement.scrollHeight - 2];`), [before, false, true], k);
    // the table keeps its rows and cells, every tag is inside its own cell, and the page is no wider than the screen
    assert.deepEqual(page(`const rows = [...document.querySelectorAll('.tbl tbody tr')], inside = [...document.querySelectorAll('td .linktag')].every(x => { const a = x.getBoundingClientRect(), b = x.closest('td').getBoundingClientRect(); return a.left >= b.left && a.right <= b.right && a.bottom <= b.bottom; });
      document.querySelector('.tbl').scrollIntoView({ block: 'center' }); await wait(200);
      return [rows.length, rows.every(r => r.cells.length === 4), inside, document.documentElement.scrollWidth <= innerWidth, Math.max(...rows.map(r => r.offsetHeight)) <= 96];`), [5, true, true, true, true], k);
    shot(`${k}-reply`);
    // the tags aren't part of a row's or a job's name
    assert.deepEqual(page(`btn('Pick rows').click(); await wait(100); document.querySelector('.tbl tbody tr').click(); btn('Skip').click(); btn('Pick rows').click(); const picked = box().value; type('');
      document.querySelectorAll('.tbl a')[1].click(); const asked = document.querySelector('.jobbar .jn').textContent; localStorage.removeItem('hub.jobs'); type(''); return [picked, asked, tags().length];`), ['Skip: #1 Acme (Leeds)', 'Globex (York)', 4], k);
    // pasted: the label is there within 300 ms and asked for once, however the link got into the box
    const [ms, ...rest] = page(`await wait(300); calls.length = 0; const t0 = performance.now(); type('${at('globex', 22222)}?src=mail'); while (!says() && performance.now() - t0 < 3000) await wait(5);
      const ms = performance.now() - t0, e = document.querySelector('.says').getBoundingClientRect(), b = document.querySelector('.job-words').getBoundingClientRect(); const out = [says(), e.bottom <= b.top, calls.length];
      type(''); out.push(says()); type('${at('nowhere', 66666)}'); await until(says); out.push(says());
      type('${at('initech', 44444)}'); await wait(500); out.push(says(), document.querySelector('.job-words').hidden);
      calls.length = 0; const url = '${at('acme', 11111)}'; for (let i = 24; i <= url.length; i++) { type(url.slice(0, i)); await wait(30); } await until(says); await wait(300); out.push(says(), calls.length); return [ms, ...out];`);
    assert.ok(ms < 300, `${k}: ${ms} ms`);
    assert.deepEqual(rest, ['Rejected Dec 20 · APP-0911', true, 1, '', 'Not on this project’s list', '', false, 'Applied Dec 23 · APP-1220', 1], k);
    shot(`${k}-pasted`);
    // a turn that changes the list: nothing after its link while it runs, then every label is new, without moving a reader further up.
    // On the phone the browser's own scroll anchoring is off, as in iPhone Safari
    assert.deepEqual(page(`type(''); await wait(300); calls.length = 0; ${k === 'phone' ? `document.documentElement.style.overflowAnchor = 'none';` : ''}
      type('Mark it'); document.querySelector('.send').click(); const link = () => [...document.querySelectorAll('.prose a')].find(a => a.textContent === 'Hooli'); await until(link); await wait(300);
      const p = [...document.querySelectorAll('.prose p')].find(x => x.textContent === 'Line 9 of the notes.'); p.scrollIntoView({ block: 'center' }); await wait(150);
      const y = p.getBoundingClientRect().top, tall = document.querySelector('.turn').offsetHeight, live = tags().some(x => x.startsWith('Hooli')); calls.length = 0;
      await until(() => tags().some(x => x.startsWith('Hooli'))); await wait(300);
      return [live, tags(), Math.abs(p.getBoundingClientRect().top - y) < 2, document.querySelector('.turn').offsetHeight > tall, y > 0 && y < innerHeight, calls.length];`),
    [false, ['Acme Web Intern: Interview Jan 12, second round with the team · APP-1220', 'Apply: Interview Jan 12, second round with the team · APP-1220', 'Apply: Rejected Dec 20 · APP-0911', 'Apply: Interview Jan 8, bring the signed form · APP-1301', 'Apply: <img src=x onerror="window.hacked=1">', 'Hooli: Interview Jan 8, bring the signed form · APP-1301'], true, true, true, 1], k);
    // a hub without the route: the labels go, and nothing else changes
    assert.deepEqual(page(`window.broken = true; type('${at('acme', 11111)}'); await wait(600); const out = [says(), document.querySelector('.job-words').hidden, !!document.querySelector('.toast')]; window.broken = false; type(''); return out;`), ['', false, false], k);
    // a project without the file looks as it always did
    ab('open', `${base}?${k}-bare#/d/${self}/t/${k}-bare`);
    assert.deepEqual(page(`await until(() => document.querySelector('.tbl a')); type('${at('acme', 11111)}'); await wait(700); const out = [tags(), says(), document.querySelector('.job-words').hidden]; type(''); return out;`), [[], '', false], k);
  });
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('a drafted answer in a quote has its own Copy, which takes clean text and nothing else, on a phone and a desktop', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 120_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-drafts-')), session = `hub-drafts-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  const bin = path.join(T, 'bin'), home = path.join(T, 'home'), state = path.join(T, 'state');
  for (const d of [bin, path.join(home, '.claude-personal'), path.join(state, 'threads')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, '.claude-personal', '.claude.json'), '{}');
  const one = 'I look after the **tool library** in our street: 140 tools, 60 neighbours and one very patient spreadsheet.\n\nLast spring I rewrote the booking page, and late returns fell by half. The code is [on our site](https://tools.example/code).';
  const two = 'Because your team fixes things people use every day 🔧. I would like to learn how you decide what to repair first:\n\n- what breaks most often\n- what `annoys` people most';
  const quote = s => s.split('\n').map(l => `> ${l}`.trimEnd()).join('\n');
  const text = `Two answers, ready to paste. The second is short on purpose.\n\n**1. Tell us about something you built**\n\n${quote(one)}\n\n**2. Why this team?**\n\n${quote(two)}\n\nI left the salary question empty.\n\n> A short quote.\n\n1. First\n2. Second\n3. Third\n\n\`\`\`\nnpm test\n\`\`\``;
  const clean = ['I look after the tool library in our street: 140 tools, 60 neighbours and one very patient spreadsheet.\n\nLast spring I rewrote the booking page, and late returns fell by half. The code is on our site (https://tools.example/code).',
    'Because your team fixes things people use every day 🔧. I would like to learn how you decide what to repair first:\n\n- what breaks most often\n- what annoys people most'];
  fs.writeFileSync(path.join(T, 'answers.md'), text);
  const sizes = [['desktop', 1280, 800], ['phone', 'iPhone 14']]; // desktop first: once a touch screen, it stays one
  for (const [k] of sizes) fs.writeFileSync(path.join(state, 'threads', `${k}.json`), JSON.stringify({ id: k, title: 'Application questions', status: 'idle', provider: 'personal', queue: [], sessions: {}, createdAt: 1, updatedAt: 2, turns: [{ id: 'u', role: 'user', text: 'Draft both answers' },
    { id: 'a', role: 'assistant', provider: 'personal', status: 'done', endedAt: 2, items: [{ kind: 'text', text }] }] }));
  // a reply written over about 3 seconds: a draft, then lines under it
  const say = x => JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: x } } }), lines = 'A line under the draft.\n\n'.repeat(30);
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh
[ "$1" = auth ] && { echo '{"loggedIn":true}'; exit 0; }
cat > /dev/null
echo '{"type":"system","subtype":"init","session_id":"s1"}'
printf '%s\\n' '${say(`${quote(one)}\n\n${lines}`)}'
sleep 3
printf '%s\\n' '${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: `${quote(one)}\n\n${lines}` }] } })}'
echo '{"type":"result","is_error":false,"result":"ok"}'
`, { mode: 0o755 });
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: home, HUB_DIR: T, HUB_PORT: String(port), HUB_STATE: state, HUB_NTFY_TOPIC: '', PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) }, stdio: 'ignore' });
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(T, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const shot = name => process.env.HUB_SHOTS && ab('screenshot', path.join(process.env.HUB_SHOTS, `${name}.png`)); // HUB_SHOTS=<folder>: keep pictures for a report
  // copied: what reached the clipboard; window.refuse makes it fail
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 200 && !f(); i++) await wait(20); return !!f(); };
    if (!window.copied) { window.copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async s => { if (window.refuse) throw new Error('refused'); copied.push(s); } } }); }
    const btns = () => [...document.querySelectorAll('[aria-label="Copy this answer"]')], act = s => [...document.querySelectorAll('.turn .act')].find(b => b.textContent === s), mark = b => b.querySelector('use').getAttribute('href'); ${body} })()`).result;
  const self = encodeURIComponent((await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self).id);
  // the browser says it has a mouse, as a real desktop does (without a window it says it has none); 'set device' then makes it a touch screen
  ab('--args', '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4', 'open', base);

  await t.test('the plain text: paragraphs, marks, links, lists, emoji', () => {
    const cases = [
      ['> One\n> line two\n>\n> Two **bold** _soft_ `code` ~~gone~~', 'One\nline two\n\nTwo bold soft code gone'],
      ['> # Title\n> Text\n>\n> ---\n>\n> > inner', 'Title\n\nText\n\ninner'],
      ['> See [my page](https://a.example/x) or https://a.example/y or [a.example](https://a.example/) or <me@a.example>, [write](mailto:me@a.example)', 'See my page (https://a.example/x) or https://a.example/y or a.example or me@a.example, write (me@a.example)'],
      ['> [**https://a.example/é**](https://a.example/é) [**bold**](https://a.example/)', 'https://a.example/é bold (https://a.example/)'],
      ['> Intro\n> - one\n>   more\n>   - deep **er**\n> - two\n>\n> End', 'Intro\n\n- one\n  more\n  - deep er\n- two\n\nEnd'],
      ['> - loose\n>\n> - items', '- loose\n- items'],
      ['> Hi 👩‍👩‍👧 &amp; 5 &lt; 6 \\*real\\*', 'Hi 👩‍👩‍👧 & 5 < 6 *real*'],
      ['> ```\n> a\n>   b\n> ```', 'a\n  b'],
      ['> | A | B |\n> |---|---|\n> | 1 | [x](https://a.example) |', 'A\tB\n1\tx (https://a.example)'],
    ];
    const got = page(`const [{ marked }, { quoteText }] = await Promise.all([import('/vendor/marked.js'), import('/status.js')]);
      return ${JSON.stringify(cases.map(c => c[0]))}.map(md => { const d = document.createElement('div'); d.innerHTML = marked.parse(md); return quoteText(d.firstElementChild); });`);
    assert.deepEqual(got, cases.map(c => c[1]));
    assert.deepEqual(textSize('Hi 👩‍👩‍👧, it’s é\n\n- ok'), { words: 4, chars: 18 }, 'an emoji family is one character, a list dash is no word');
  });
  await t.test('from 80 characters on, and only for a quote that stands alone', () => {
    const long = 'x'.repeat(90);
    fs.writeFileSync(path.join(T, 'rules.md'), `> ${'a'.repeat(79)}\n\n---\n\n> **${'b'.repeat(79)}**🔧\n\n- item\n\n  > ${long}\n\n> outer\n>\n> > ${long}\n`);
    ab('open', `${base}?rules#/d/${self}/file?path=${encodeURIComponent(path.join(T, 'rules.md'))}`);
    assert.deepEqual(page(`await until(() => btns().length); return [document.querySelectorAll('blockquote').length, btns().map(b => [b.parentElement.dataset.size, b.closest('blockquote').parentElement.className])];`),
      [5, [['1 word · 80 characters', 'prose'], ['2 words · 97 characters', 'prose']]]);
  });
  for (const [k, w, hgt] of sizes) await t.test(k, () => {
    if (hgt) ab('set', 'viewport', String(w), String(hgt)); else ab('set', 'device', w);
    ab('open', `${base}?${k}#/d/${self}/t/${k}`);
    // two buttons for two drafts; the short quote has none. Each row is under its text, big enough to tap, and says how long the copied text is
    const size = clean.map(s => { const { words, chars } = textSize(s); return `${words} words · ${chars} characters`; });
    assert.deepEqual(page(`await until(() => btns().length); await wait(300); const bars = btns().map(b => b.parentElement);
      return [bars.map(b => b.dataset.size), btns().every(b => b.offsetWidth >= 40 && b.offsetHeight >= 40), bars.every(b => b.getBoundingClientRect().top >= b.previousElementSibling.getBoundingClientRect().bottom),
        document.documentElement.scrollWidth <= innerWidth, innerWidth, btns().map(b => getComputedStyle(b).opacity).join()];`), [size, true, true, true, k === 'phone' ? 390 : 1280, k === 'phone' ? '1,1' : '0,0'], k);
    page(`document.querySelector('.msg-user-wrap').scrollIntoView(); scrollBy(0, -120); await wait(300);`);
    if (k === 'desktop') { ab('hover', '.prose > blockquote p'); assert.deepEqual(page(`await wait(300); return btns().map(b => getComputedStyle(b).opacity);`), ['1', '0'], 'shown while the mouse is over its quote'); }
    shot(`drafts-${k}`);
    // each copies only its own, the mark is a check for a moment, and a refused copy says so
    assert.deepEqual(page(`copied.length = 0; const [a, b] = btns(); a.click(); await wait(50); const out = [mark(a), mark(b)]; b.click(); await wait(1700); out.push(mark(a), mark(b), [...copied]);
      window.refuse = true; a.click(); await until(() => document.querySelector('.toast')); window.refuse = false; return [...out, document.querySelector('.toast').textContent, mark(a), copied.length];`),
    ['#i-check', '#i-copy', '#i-copy', '#i-copy', clean, 'Couldn’t copy', '#i-copy', 2], k);
    // the other two Copy buttons and Pick rows are as before
    assert.deepEqual(page(`copied.length = 0; act('Copy').click(); document.querySelector('[aria-label="Copy code"]').click(); await wait(50); act('Pick rows').click(); await wait(100); const rows = document.querySelectorAll('.pickable').length; act('Pick rows').click(); return [copied.map(s => s.trim()), rows];`), [[text, 'npm test'], 3], k);
    // in an open file: selecting across the row to comment on it doesn't pick up the count
    ab('open', `${base}?${k}-file#/d/${self}/file?path=${encodeURIComponent(path.join(T, 'answers.md'))}`);
    assert.deepEqual(page(`await until(() => btns().length === 2); const q = document.querySelector('.prose > blockquote'), s = getSelection(); s.setBaseAndExtent(q.firstElementChild, 0, q.nextElementSibling, 1); await until(() => document.querySelector('.cmt-fab')?.hidden === false);
      const said = s.toString(), fab = document.querySelector('.cmt-fab'); fab.click(); await wait(200); return [/tool library/.test(said) && /Why this team/.test(said), /characters/.test(said), !!document.querySelector('.cmt-acts')];`), [true, false, true], k);
  });
  await t.test('while the reply is being written the row is there but not shown, and nothing moves when it ends', () => {
    ab('set', 'device', 'iPhone 14'); ab('open', `${base}?live`);
    assert.deepEqual(page(`document.documentElement.style.overflowAnchor = 'none'; // as in iPhone Safari
      const { id } = await fetch('/api/threads', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"text":"start"}' }).then(r => r.json());
      location.hash = '#/d/${self}/t/' + id; await until(() => document.querySelector('.prose.live .quote-bar')); await wait(500);
      const p = () => document.querySelectorAll('.prose > p')[6], shown = () => getComputedStyle(btns()[0]).visibility; for (let y = scrollY; y > 0; y -= 200) { scrollTo(0, y - 200); await wait(20); } p().scrollIntoView({ block: 'center' }); await wait(200);
      const at = p().getBoundingClientRect().top, y = scrollY, out = [shown(), !!document.querySelector('.prose.live')]; await until(() => document.querySelector('.turn.ended')); await wait(300);
      return [...out, shown(), y > 0, scrollY === y, Math.abs(p().getBoundingClientRect().top - at) < 1];`), ['hidden', true, 'visible', true, true, true]);
  });
  await t.test('a copy is counted, a refused one isn’t', () => {
    ab('open', `${base}?count#/d/${self}/t/phone`); page(`localStorage.setItem('hub.countTest', '1');`); ab('reload');
    assert.equal(page(`const posts = [], real = window.fetch; window.fetch = (u, o) => { if (u === '/api/used' && o?.method === 'POST') posts.push(JSON.parse(o.body)); return real(u, o); };
      await until(() => btns().length); await wait(500); btns()[0].click(); await wait(50); window.refuse = true; btns()[1].click(); await wait(50);
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); return posts[0]?.['copy-draft'];`), 1);
  });
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('Learning: one tap starts one session, a failed start or card load says so, the keyboard works, an answer can be taken back, and the home folder can’t be picked', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 120_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-learning-')), session = `hub-learning-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  const home = path.join(T, 'home'), topic = path.join(home, 'music'), state = path.join(T, 'state');
  fs.mkdirSync(path.join(topic, '.hub'), { recursive: true }); fs.mkdirSync(state);
  fs.writeFileSync(path.join(topic, '.hub', 'learning.txt'), '🎵 Music\n');
  fs.writeFileSync(path.join(topic, 'cards.md'), '- One? :: 1\n- Two? :: 2\n- Three? :: 3\n');
  fs.writeFileSync(path.join(state, 'projects.tsv'), `music\t${topic}\t-\n`);
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: home, USERPROFILE: home, HUB_DIR: T, HUB_PORT: String(port), HUB_STATE: state, HUB_NTFY_TOPIC: '', PATH: [path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 });
    const out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  // window.fake: { 'POST learn': () => answer or an Error }; everything else reaches the hub. No agent ever starts
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    window.posts ??= []; window.fake ??= {}; window.realFetch ??= window.fetch;
    window.fetch = async (u, o) => { const k = (o?.method ?? 'GET') + ' ' + String(u).replace(/^.*\\/(?=(threads|learn|cards|review)(\\?|$))/, '').replace(/\\?.*/, ''), f = window.fake[k]; if (o?.method === 'POST') window.posts.push(k);
      if (!f) return window.realFetch(u, o).finally(() => { if (k === 'POST review') window.replies = (window.replies ?? 0) + 1; }); await wait(150); const v = f(); return new Response(JSON.stringify(v instanceof Error ? { error: v.message } : v), { status: v instanceof Error ? 400 : 200, headers: { 'content-type': 'application/json' } }); };
    const text = () => document.querySelector('#app main')?.innerText ?? '', btn = x => [...document.querySelectorAll('#app :is(button, a)')].find(b => b.textContent.trim() === x && b.offsetParent), key = (k, el = document.body, o = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }));
    ${body} })()`).result;
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(T, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const self = encodeURIComponent((await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self).id);
  ab('open', `${base}#/learn`); ab('set', 'viewport', '390', '844');

  await t.test('two quick taps on a topic send one message, and an emoji first letter is whole', () => {
    assert.deepEqual(page(`await until(() => document.querySelector('.learn-row')); const row = document.querySelector('.learn-row'), letter = row.querySelector('.learn-ic').textContent;
      fake['POST threads'] = () => new Error('test: refused'); posts.length = 0; row.click(); row.click(); await wait(500); const twice = posts.filter(p => p === 'POST threads').length;
      row.click(); await wait(400); return [letter, twice, posts.filter(p => p === 'POST threads').length];`), ['🎵', 1, 2]);
  });
  await t.test('a new topic whose first message fails gives the form back', () => {
    assert.deepEqual(page(`fake['POST learn'] = () => ({ name: 'learning/chess', path: '/x' }); const f = document.querySelector('.learn-new'), b = f.querySelector('button');
      f.querySelector('input').value = 'Chess'; b.click(); await wait(50); const busy = [b.disabled, b.textContent]; await until(() => !b.disabled); return [...busy, b.disabled, b.textContent, document.querySelector('.toast')?.textContent];`), [true, 'Setting up…', false, 'Start', 'test: refused']);
  });
  await t.test('cards that can’t be loaded say so, not “Nothing to review”', () => {
    assert.deepEqual(page(`fake['GET cards'] = () => new Error('test: no cards'); location.hash = '#/learn/review'; await until(() => /test: no cards|Nothing to review/.test(text())); delete fake['GET cards']; return [/test: no cards/.test(text()), /Nothing to review/.test(text())];`), [true, false]);
  });
  await t.test('review by keyboard: Enter on Back is Back’s own, Ctrl+2 answers nothing, Space and 2 do', () => {
    assert.deepEqual(page(`location.hash = '#/learn'; await wait(500); location.hash = '#/learn/review'; await until(() => btn('Show answer')); const n = () => text().match(/(\\d) of 3/)?.[1];
      const back = document.querySelector('#app a[href="#/learn"]'), free = key('Enter', back), hidden = !!btn('Show answer');
      key(' '); const shown = !!btn('Got it'); key('2', document.body, { ctrlKey: true }); const still = n(); key('2'); const at = n(); await until(() => window.replies); return [free, hidden, shown, still, at];`), [true, true, true, '1', '2']);
  });
  const file = path.join(topic, '.hub', 'review.json'), old = { box: 2, due: '2026-01-05' }, sched = Object.fromEntries(learnCards(fs.readFileSync(path.join(topic, 'cards.md'), 'utf8')).map(c => [c.id, old]));
  const saved = () => Object.values(JSON.parse(fs.readFileSync(file, 'utf8'))).map(x => x.box).sort();
  const fresh = body => { // the three cards due again, each two boxes up, on a new round
    fs.writeFileSync(file, JSON.stringify(sched));
    return page(`location.hash = '#/learn'; await wait(500); location.hash = '#/learn/review'; await until(() => btn('Show answer'));
      const n = () => text().match(/(\\d) of 3/)?.[1], q = () => document.querySelector('.learn-card .q')?.textContent, toasted = () => document.querySelector('.toast')?.textContent ?? '', undo = () => document.querySelector('.toast button').click(), sent = async k => { await until(() => replies >= k); await wait(50); }; // k answers from the hub itself, so nothing is still on its way
      window.replies = 0; ${body}`);
  };
  await t.test('a wrong tap: Undo in the notice brings the card back with its answer, and its old schedule', () => {
    assert.deepEqual(fresh(`const first = q(); btn('Show answer').click(); btn('Missed it').click(); const out = [toasted(), n(), q() !== first]; undo(); out.push(n(), q() === first, !!btn('Got it'), toasted()); await sent(2); return [...out, document.documentElement.scrollWidth];`),
      ['Missed itUndo', '2', true, '1', true, true, '', 390]);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), sched);
  });
  await t.test('U takes back one answer after another, also from the last screen, and the count follows', () => {
    assert.deepEqual(fresh(`const got = k => { key(' '); key(k); }, knew = () => text().match(/You knew \\d of \\d/)?.[0]; got('2'); got('2'); got('2'); const out = [knew()]; key('u'); out.push(n(), !!btn('Got it')); key('1'); out.push(knew());
      key('u'); key('U'); out.push(n()); key('u', document.body, { ctrlKey: true }); out.push(n()); key('2'); got('2'); out.push(knew()); await sent(9); return out;`), ['You knew 3 of 3', '3', true, 'You knew 2 of 3', '2', '2', 'You knew 3 of 3']);
    assert.deepEqual(saved(), [3, 3, 3], 'each card counts once');
  });
  await t.test('an answer that isn’t saved: the card comes back at the end, and the card on screen isn’t touched', () => {
    assert.deepEqual(fresh(`const first = q(); fake['POST review'] = () => new Error('test: no signal'); key(' '); key('2'); key(' '); const card = document.querySelector('.learn-card'), out = [n()]; await until(() => /no signal/.test(toasted())); delete fake['POST review'];
      out.push(toasted(), n(), document.querySelector('.learn-card') === card, !!btn('Got it')); key('2'); key(' '); key('2'); out.push(n(), q() === first, !!btn('Show answer')); key(' '); key('1'); out.push(text().match(/You knew \\d of \\d/)?.[0]); await sent(3); return out;`),
      ['2', 'Not saved, so that card comes back: test: no signal', '1', true, true, '3', true, true, 'You knew 2 of 3']);
    assert.deepEqual(saved(), [0, 3, 3]);
  });
  await t.test('an Undo that isn’t saved says so, and the next answer replaces the old one instead of adding to it', () => {
    assert.deepEqual(fresh(`key(' '); key('2'); await sent(1); fake['POST review'] = () => new Error('test: no signal'); undo(); await until(() => /no signal/.test(toasted())); delete fake['POST review']; const out = [toasted(), n()]; key('2'); await sent(3); return [...out, n()];`),
      ['Undo not saved: test: no signal', '1', '2']);
    assert.deepEqual(saved(), [2, 2, 3]);
  });
  await t.test('Undo after leaving the screen still works, and says so', () => {
    assert.deepEqual(fresh(`key(' '); key('2'); location.hash = '#/learn'; await until(() => document.querySelector('.learn-row')); undo(); await until(() => /Taken back/.test(toasted())); return toasted();`), 'Taken back. That card is due again.');
    assert.deepEqual(saved(), [2, 2, 2]);
  });
  await t.test('“Learn here” is off in the home folder and on in a folder inside it', () => {
    assert.deepEqual(page(`location.hash = '#/d/${self}/new-project?learn=1'; await until(() => btn('Learn here')); await until(() => document.querySelector('.here .p')?.textContent); const out = [btn('Learn here').disabled, document.querySelector('.here .p').textContent];
      [...document.querySelectorAll('.row')].find(r => /^music/.test(r.innerText)).click(); await until(() => /music$/.test(document.querySelector('.here .p').textContent)); return [...out, btn('Learn here').disabled, document.documentElement.scrollWidth];`), [true, 'Pick a folder inside your home folder', false, 390]);
  });
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('Go through these: job links of a reply and of an open document one by one, on a phone and a desktop, light and dark', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 150_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-gothrough-')), session = `hub-gothrough-${process.pid}`, base = `http://127.0.0.1:${port}/`;
  const bin = path.join(T, 'bin'), home = path.join(T, 'home'), state = path.join(T, 'state'), jobs = path.join(T, 'jobs'), bare = path.join(T, 'bare');
  for (const d of [bin, path.join(home, '.claude-personal'), path.join(state, 'threads'), path.join(jobs, '.hub'), bare]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, '.claude-personal', '.claude.json'), '{}');
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh
[ "$1" = auth ] && { echo '{"loggedIn":true}'; exit 0; }
cat > /dev/null
echo '{"type":"system","subtype":"init","session_id":"s1"}'
echo '{"type":"assistant","message":{"content":[{"type":"text","text":"Noted."}]}}'
echo '{"type":"result","is_error":false,"result":"ok"}'
`, { mode: 0o755 });
  const at = (co, n) => `https://jobs.${co}.example/careers/intern-${n}`, U = { acme: at('acme', 11111), globex: at('globex', 22222), hooli: at('hooli', 33333), initech: at('initech', 44444), umbrella: at('umbrella', 55555) };
  fs.writeFileSync(path.join(jobs, '.hub', 'links.txt'), `${U.globex}\tApplied Dec 23 · APP-1220\n${U.hooli}\tInterview Jan 8\n`);
  const row = (n, co, role, u) => `| ${n} | ${co} | ${role} | [Apply](${u}) |`, five = [row(1, 'Acme Rail', 'Web Intern', U.acme), row(2, 'Globex', 'Data Intern', U.globex), row(3, 'Hooli', 'QA Intern', U.hooli), row(4, 'Initech', 'Platform Intern', U.initech), row(5, 'Umbrella Foods', 'Tools Intern', U.umbrella)];
  const table = rows => `| # | Company | Role | Link |\n|---|---|---|---|\n${rows.join('\n')}\n`, bullets = Object.values(U).slice(0, 3).map((u, i) => `- [Role ${i + 1}](${u})`).join('\n');
  const looks = [['phone', 390, 844], ['desktop', 1280, 800]].flatMap(([k, w, h]) => ['light', 'dark'].map(theme => [`${k}-${theme}`, w, h, theme]));
  const thread = (id, text, dir = jobs) => fs.writeFileSync(path.join(state, 'threads', `${id}.json`), JSON.stringify({ id, title: 'Internships to apply to', project: { name: path.basename(dir), path: dir }, status: 'idle', provider: 'personal', queue: [], sessions: {}, createdAt: 1, updatedAt: 2,
    turns: [{ id: 'u', role: 'user', text: 'What should I apply to today?' }, { id: 'a', role: 'assistant', provider: 'personal', status: 'done', endedAt: 2, items: [{ kind: 'text', text }] }] }));
  for (const [k] of looks) { thread(k, `Five to do today:\n\n${table(five)}`); fs.writeFileSync(path.join(jobs, `${k}.md`), `# Today\n\n${table(five)}`); }
  thread('bare', table(five), bare); thread('two', table(five.slice(0, 2).concat('| 3 | Hooli | QA Intern | [Notes](https://example.com/notes) |'))); thread('bullets', bullets);
  fs.writeFileSync(path.join(state, 'projects.tsv'), `jobs\t${jobs}\t-\t-\nbare\t${bare}\t-\t-\n`);
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: home, HUB_DIR: T, HUB_PORT: String(port), HUB_STATE: state, HUB_NTFY_TOPIC: '', PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) }, stdio: 'ignore' });
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(T, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const shot = name => process.env.HUB_SHOTS && ab('screenshot', path.join(process.env.HUB_SHOTS, `${name}.png`)); // HUB_SHOTS=<folder>: keep pictures for a report
  // press(Open) says whether the app left the link alone; the page's last listener then keeps the test off the network
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    if (!window.opened) { window.opened = []; addEventListener('click', e => { const a = e.target.closest?.('a[target="_blank"]'); if (a) { opened.push([a.href, a.target, !e.defaultPrevented]); e.preventDefault(); } }); }
    const box = () => document.querySelector('.composer textarea[aria-label="Message"], form.new textarea'), go = () => [...document.querySelectorAll('.go')].find(b => b.offsetParent), bar = () => document.querySelector('.gobar'), up = () => bar().offsetParent != null;
    const press = s => [...bar().querySelectorAll('button, a')].find(b => (b.textContent || b.getAttribute('aria-label')) === s).click(), said = () => up() ? bar().querySelector('.jl').textContent : '';
    const tray = () => { const x = document.querySelector('.cmt-head'); return x.offsetParent ? [...x.children].map(c => c.textContent) : []; }, tags = () => [...document.querySelectorAll('tbody tr')].map(r => r.querySelector('.mark-tag')?.textContent ?? '');
    const btn = s => [...document.querySelectorAll('button')].find(b => b.textContent === s && b.offsetParent), pressed = () => bar().querySelector('[aria-pressed="true"]')?.textContent ?? ''; ${body} })()`).result;
  const self = encodeURIComponent((await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self).id);
  const users = async id => (await fetch(`${base}api/threads/${id}`, { headers: { connection: 'close' } }).then(r => r.json())).turns.filter(x => x.role === 'user').length;
  const lines = `Done: #1 Acme Rail (Web Intern) ${U.acme}\nDone: #4 Initech (Platform Intern) ${U.initech}\nClosed: #3 Hooli (QA Intern) ${U.hooli}`;
  ab('open', `${base}#/threads`);
  for (const [k, w, h, theme] of looks) for (const where of ['reply', 'document']) await t.test(`${k}, ${where}`, async () => {
    ab('set', 'viewport', String(w), String(h)); page(`localStorage.setItem('hub.theme', '${theme}'); return 1;`);
    ab('open', `${base}?${k}-${where}#/d/${self}/${where === 'reply' ? `t/${k}` : `file?path=${encodeURIComponent(path.join(jobs, `${k}.md`))}`}`);
    // the row the list calls Applied is left out, the one with an Interview label isn't
    assert.deepEqual(page(`const ok = await until(() => go()?.textContent === 'Go through these (4)'); if (!ok) return go()?.textContent ?? 'no button'; await wait(300); const r = go().getBoundingClientRect(); return [getComputedStyle(go().parentElement).opacity, r.right <= innerWidth, tray()];`), ['1', true, []], k);
    shot(`go-${k}-${where}-before`);
    // one bar in place of the others, all of it on screen and big enough to tap; Open is an ordinary link; each answer is the next row at once
    assert.deepEqual(page(`go().click(); const out = [said(), !!go(), [...document.querySelectorAll('.jobbar, .pickbar, .file-acts, .next-steps')].filter(x => x.offsetParent && x !== bar()).length];
      const b = [...bar().querySelectorAll('button, a')].map(x => x.getBoundingClientRect()); out.push(b.length, b.every(x => x.left >= 0 && x.right <= innerWidth && x.bottom <= innerHeight), innerWidth >= 1000 || b.every(x => x.width >= 44 && x.height >= 44), document.documentElement.scrollWidth <= innerWidth);
      press('Open'); out.push(opened.at(-1), said()); press('I applied'); out.push(said()); return out;`),
    ['1 of 4 Acme Rail (Web Intern)', false, 0, 7, true, true, true, [U.acme, '_blank', true], '1 of 4 Acme Rail (Web Intern)', '2 of 4 Hooli (QA Intern)'], k);
    // back one shows the answer given; the same answer again keeps it and moves on
    assert.deepEqual(page(`press('Skip'); press('Back one'); const out = [said(), pressed()]; press('Closed'); out.push(said(), pressed()); press('Back one'); press('Closed'); return [...out, said(), tags()];`),
      ['2 of 4 Hooli (QA Intern)', 'Skip', '3 of 4 Initech (Platform Intern)', '', '3 of 4 Initech (Platform Intern)', ['Done', '', 'Closed', '', '']], k);
    page(`document.activeElement.blur(); ${where === 'reply' ? `document.querySelector('.tbl').scrollIntoView({ block: 'center' });` : ''} await wait(200); return 1;`);
    shot(`go-${k}-${where}`);
    // closed halfway: the answers are still there, and it carries on with the rest
    ab('reload');
    assert.deepEqual(page(`await until(() => go()?.textContent === 'Go through these (2)'); const out = [go()?.textContent, tray(), tags()]; go().click(); press('I applied'); out.push(said()); press('Stop'); return [...out, tray(), go()?.textContent];`),
      ['Go through these (2)', ['1 done, 1 closed', 'Send 2 marks'], ['Done', '', 'Closed', '', ''], '2 of 2 Umbrella Foods (Tools Intern)', ['2 applied, 1 closed, 1 left', 'Send 3 marks'], 'Go through these (1)'], k);
    // Pick rows changes a tag, and the count follows
    assert.deepEqual(page(`btn('Pick rows').click(); await wait(100); document.querySelectorAll('.pickable')[4].click(); [...document.querySelectorAll('.pickbar .chip')].find(c => c.textContent === 'Later' && c.offsetParent).click(); const out = [tags(), tray(), !!go()];
      document.querySelectorAll('.pickable')[4].click(); [...document.querySelectorAll('.pickbar .chip')].find(c => c.textContent === 'Later' && c.offsetParent).click(); btn('Pick rows').click(); await wait(100); return [...out, tags(), tray()[1], go()?.textContent, ${where === 'reply' ? 'box().value' : `''`}];`),
      [['Done', '', 'Closed', 'Done', 'Later'], ['2 applied, 1 closed, 1 later', 'Send 4 marks'], false, ['Done', '', 'Closed', 'Done', ''], 'Send 3 marks', 'Go through these (1)', ''], k);
    shot(`go-${k}-${where}-end`);
    // one message, typed and not sent
    const [typed, there] = page(`btn('Send 3 marks').click(); await until(() => box()?.value); return [box().value, location.hash];`);
    assert.equal(typed, `Rows I marked in ${where === 'reply' ? 'your reply' : `\`${path.join(jobs, `${k}.md`)}\``}:\n${lines}`, k);
    if (where === 'document') assert.match(there, /\?new=jobs$/); else assert.deepEqual([await users(k), page(`return [tray(), tags().join('')];`)], [1, [[], '']], k);
  });
  await t.test('the last row ends it; nothing is asked twice, and tags left behind by a new reply stay in the tray', async () => {
    ab('set', 'viewport', '390', '844'); ab('open', `${base}?bare#/d/${self}/t/bare`);
    assert.deepEqual(page(`await until(() => go()); await wait(500); const n = go().textContent; document.querySelectorAll('.tbl a')[0].click(); const asked = !document.querySelector('.jobbar').hidden; go().click();
      for (const x of ['I applied', 'I applied', 'Skip', 'Later']) press(x); const last = said(); press('Closed'); return [n, asked, last, said(), tray(), !!go(), document.activeElement.textContent, document.querySelector('.jobbar').hidden];`),
    ['Go through these (5)', true, '5 of 5 Umbrella Foods (Tools Intern)', '', ['2 applied, 1 closed, 1 skipped, 1 later', 'Send 5 marks'], false, 'Send 5 marks', true]);
    assert.deepEqual(page(`box().value = 'thanks'; box().dispatchEvent(new Event('input')); document.querySelector('.send').click(); await until(() => document.querySelectorAll('.turn.ended').length === 2 && document.querySelectorAll('.cmt-list li').length);
      const li = [...document.querySelectorAll('.cmt-list li')].map(x => x.innerText.replace(/\\n+/g, ' / ')); btn('Send 5 marks').click(); return [li.length, li[0], box().value.split('\\n')[1]];`),
    [5, 'Not in the last reply / Done: #1 Acme Rail (Web Intern)', `Done: #1 Acme Rail (Web Intern) ${U.acme}`]);
    assert.equal(await users('bare'), 2);
  });
  await t.test('a row that leaves the document while he is going through it is dropped', () => {
    const f = path.join(bare, 'q.md'); fs.writeFileSync(f, table(five));
    ab('open', `${base}?gone#/d/${self}/file?path=${encodeURIComponent(f)}`);
    assert.equal(page(`await until(() => go()); await wait(400); go().click(); press('I applied'); return said();`), '2 of 5 Globex (Data Intern)');
    fs.writeFileSync(f, table(five.toSpliced(1, 1))); ab('reload');
    assert.deepEqual(page(`await until(() => go()); await wait(400); go().click(); return [said(), tray()];`), ['1 of 3 Hooli (QA Intern)', []]);
  });
  await t.test('a label that arrives after he started takes its row out, and he stays on the row he was on', () => {
    ab('open', `${base}?late#/files`);
    assert.deepEqual(page(`const real = fetch; let answer; window.fetch = (u, o) => /\\/links$/.test(u) ? new Promise(ok => { answer = () => ok(real(u, o)); }) : real(u, o);
      localStorage.clear(); location.hash = ${JSON.stringify(`#/d/${self}/file?path=${encodeURIComponent(path.join(jobs, 'phone-light.md'))}`)}; await until(() => go() && answer);
      go().click(); press('Skip'); press('Skip'); const out = [said()]; answer(); await until(() => document.querySelector('.linktag')); out.push(said()); press('Back one'); return [...out, said()];`),
    ['3 of 5 Hooli (QA Intern)', '3 of 5 Hooli (QA Intern)', '2 of 5 Globex (Data Intern)']); // Globex was answered already: it stays
    assert.deepEqual(page(`press('Stop'); return [tray(), go().textContent];`), [['2 skipped, 3 left', 'Send 2 marks'], 'Go through these (3)']);
    ab('open', `${base}?late2#/files`);
    assert.deepEqual(page(`const real = fetch; let answer; window.fetch = (u, o) => /\\/links$/.test(u) ? new Promise(ok => { answer = () => ok(real(u, o)); }) : real(u, o);
      localStorage.clear(); location.hash = ${JSON.stringify(`#/d/${self}/file?path=${encodeURIComponent(path.join(jobs, 'phone-light.md'))}`)}; await until(() => go() && answer);
      go().click(); press('Later'); const out = [said()]; answer(); await until(() => document.querySelector('.linktag')); return [...out, said()];`),
    ['2 of 5 Globex (Data Intern)', '2 of 4 Hooli (QA Intern)']);
  });
  await t.test('a small phone and themes with wide letters: every button is on screen and 44 px', () => {
    ab('set', 'viewport', '320', '568'); ab('open', `${base}?small#/d/${self}/t/bare`); page(`localStorage.clear(); return 1;`); ab('reload');
    assert.deepEqual(page(`await until(() => document.querySelector('.turn')); const root = document.documentElement, bad = []; location.hash = ${JSON.stringify(`#/d/${self}/file?path=${encodeURIComponent(path.join(jobs, 'phone-dark.md'))}`)}; await until(() => go()); await wait(300); go().click();
      for (const x of ['light', 'doodle', 'dorfic', 'sumi', 'metro']) { root.dataset.theme = x; await wait(150);
        const b = [...bar().querySelectorAll('button, a')].map(x => x.getBoundingClientRect()); if (!b.every(r => r.left >= 0 && r.right <= 320 && r.bottom <= 568 && r.width >= 44 && r.height >= 43.9) || root.scrollWidth > 320 || bar().offsetHeight > 150) bad.push([x, bar().offsetHeight]); }
      return bad;`), []);
    shot('go-small');
  });
  await t.test('two job links are no list; a bulleted list is one', () => {
    ab('open', `${base}?two#/d/${self}/t/two`); assert.deepEqual(page(`await until(() => btn('Pick rows')); await wait(500); return !!go();`), false);
    ab('open', `${base}?bullets#/d/${self}/t/bullets`); assert.deepEqual(page(`await until(() => go()?.textContent === 'Go through these (2)'); const n = go().textContent; go().click(); return [n, said()];`), ['Go through these (2)', '1 of 2 Role 1']);
  });
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('the app reopens on the last section: never on a thread, a file, a form, a review or a machine that is gone', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-last-')), session = `hub-last-${process.pid}`, base = `http://127.0.0.1:${port}/`, at = Date.now();
  fs.mkdirSync(path.join(state, 'threads')); fs.mkdirSync(path.join(state, 'night', '2026-12-20'), { recursive: true });
  fs.writeFileSync(path.join(state, 'threads', 'p0.json'), JSON.stringify({ id: 'p0', title: 'A thread', status: 'idle', provider: 'personal', project: { name: 'me/jobs', path: '/tmp/p0' }, queue: [], sessions: {}, createdAt: at, updatedAt: at,
    turns: [{ id: 'u', role: 'user', text: 'hi' }, { id: 'a', role: 'assistant', provider: 'personal', status: 'done', endedAt: at, items: [] }] }));
  fs.writeFileSync(path.join(state, 'night', '2026-12-20', 'run.json'), JSON.stringify({ key: '2026-12-20', branch: 'night/2026-12-20', status: 'reported', startAt: 1, wakeAt: 2, endedAt: 2, tz: 'UTC', trees: {}, forYou: [], steps: [{ id: 'a', title: 'Old step', status: 'done', summary: 'Done.' }] }));
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    const title = () => document.querySelector('#app h1')?.textContent, last = () => localStorage.getItem('hub.last'); ${body} })()`).result;
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const d = `#/d/${encodeURIComponent((await fetch(`${base}api/devices`).then(r => r.json())).find(x => x.self).id)}`;
  const visit = hash => page(`location.hash = ${JSON.stringify(hash)}; await wait(400); return last();`);
  // the Home Screen icon: the plain address, in a page that starts over
  const reopen = () => { ab('open', 'about:blank'); ab('open', base); return page(`await until(() => window.hubStarted); return [location.hash, title()];`); };
  ab('open', base); ab('set', 'viewport', '390', '844');

  await t.test('every section comes back, with its machine and night report', () => {
    for (const [hash, name, back = hash] of [['#/threads', 'Threads'], ['#/projects', 'Projects'], ['#/settings', 'Settings'], ['#/learn', 'Learning'], [`${d}?tab=accounts`, 'Accounts'], [`${d}?tab=projects`, 'Projects'],
      [d, 'Projects', `${d}?tab=projects`], [`${d}/night`, 'Night'], [`${d}/night?key=2026-12-20`, /^(Night shift|\w+day, \w+ \d+)$/]]) { // that title turns into the night's day once the report is there
      assert.equal(visit(hash), back); const [at, said] = reopen(); assert.equal(at, back); name instanceof RegExp ? assert.match(said, name) : assert.equal(said, name);
    }
    assert.equal(page(`return await until(() => /Old step/.test(document.querySelector('#app main').innerText));`), true, 'the earlier report itself');
    assert.equal(visit(`${d}/files`), `${d}/files`);
    const [hash, name] = reopen(); assert.ok(hash.startsWith(`${d}/files`)); assert.equal(name, 'Files');
    assert.equal(visit('#/'), '#/'); assert.deepEqual(reopen(), ['', 'Machines']);
  });
  await t.test('a thread, a file, a form, a review and Memory leave the section before them; a reload keeps the open page', () => {
    visit('#/threads');
    for (const hash of [`${d}/t/p0`, `${d}/file?path=${encodeURIComponent(path.join(state, 'threads', 'p0.json'))}`, `${d}?new`, `${d}?new=jobs`, `${d}/new-project`, '#/learn/review', '#/memory']) assert.equal(visit(hash), '#/threads', hash);
    visit(`${d}/t/p0`); ab('reload');
    assert.deepEqual(page(`await until(() => document.querySelector('.turn')); return [location.hash, last()];`), [`${d}/t/p0`, '#/threads']);
    assert.deepEqual(reopen(), ['#/threads', 'Threads']);
  });
  await t.test('an address in the link wins over the last section', () => {
    ab('open', 'about:blank'); ab('open', `${base}#/projects`);
    assert.deepEqual(page(`await until(() => window.hubStarted); return [location.hash, title()];`), ['#/projects', 'Projects']);
  });
  await t.test('a saved address that may not be reopened, or is damaged, gives Machines', () => {
    for (const bad of [`${d}/t/p0`, `${d}/file?path=/etc/hosts`, `${d}?new=jobs`, `${d}/new-project`, '#/learn/review', '#/nowhere', '#/d/%', 'junk']) {
      page(`localStorage.setItem('hub.last', ${JSON.stringify(bad)});`); assert.deepEqual(reopen(), ['', 'Machines'], bad);
    }
  });
  await t.test('a machine that is gone gives Machines, and is forgotten', () => {
    for (const gone of ['#/d/sold-laptop/night', '#/d/sold-laptop?tab=accounts']) {
      page(`localStorage.setItem('hub.last', ${JSON.stringify(gone)});`); reopen();
      assert.deepEqual(page(`await until(() => title() === 'Machines'); return [location.hash, title(), last()];`), ['#/', 'Machines', '#/']);
    }
  });
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});

test('a running thread grows on screen with nothing twice: the copy comes late, the connection drops, the reader has scrolled up, and a hub on older code', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 120_000 }, async t => {
  const free = () => new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const port = await free(), state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-grow-')), bin = path.join(state, 'bin'), session = `hub-grow-${process.pid}`, at = Date.now();
  for (const d of ['threads', 'bin', '.claude-personal']) fs.mkdirSync(path.join(state, d));
  fs.writeFileSync(path.join(state, '.claude-personal', '.claude.json'), '{}');
  fs.writeFileSync(path.join(bin, 'tailscale'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  // fake claude: word after word (w0 w1 w2 …), a finished paragraph every 20, until the file `done` is there; then the lines the test adds to `more`, until `end`
  fs.writeFileSync(path.join(state, 'fake.mjs'), `import fs from 'node:fs';
const args = process.argv.slice(2), say = o => console.log(JSON.stringify(o));
if (args[0] === 'auth') { say({ loggedIn: true }); process.exit(); }
if (!args.includes('--mcp-config')) { console.log('ok'); process.exit(); }
say({ type: 'system', subtype: 'init', session_id: 's1' });
let text = '';
for (let i = 0; !fs.existsSync('${state}/done') || i % 20; i++) {
  text += 'w' + i + ' '; say({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'w' + i + ' ' } } });
  if (i % 20 === 19) { say({ type: 'assistant', message: { content: [{ type: 'text', text }] } }); text = ''; }
  await new Promise(r => setTimeout(r, 25));
}
for (let n = 0, l; l !== 'end';) { l = fs.readFileSync('${state}/more', 'utf8').split('\\n').slice(0, -1)[n]; if (l && l !== 'end') { console.log(l); n++; } else await new Promise(r => setTimeout(r, 25)); }
say({ type: 'result', is_error: false, result: 'ok' });
`);
  fs.writeFileSync(path.join(state, 'more'), '');
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${state}/fake.mjs" "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(state, 'threads', 'run.json'), JSON.stringify({ id: 'run', title: 'Growing', status: 'idle', provider: 'personal', auto: true, project: null, queue: [], sessions: {}, createdAt: at, updatedAt: at, seenAt: at,
    turns: [{ id: 'u0', role: 'user', text: 'Before', at }, { id: 'a0', role: 'assistant', provider: 'personal', status: 'done', startedAt: at, endedAt: at, items: [{ kind: 'text', text: 'An older paragraph.\n\n'.repeat(60) }] }] }));
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state, HUB_NTFY_TOPIC: '', PATH: [bin, process.env.PATH].join(path.delimiter) }, stdio: 'ignore' });
  // between the browser and the hub: `late` holds back the fetched copy, `older` plays a hub that knows neither ?snap=0, ?newturn=1 nor /status
  let late = 0, older = false; const asked = [], streams = new Set();
  const between = http.createServer((q, r) => {
    const copy = /\/threads\/run$/.test(q.url) && q.method === 'GET'; asked.push(q.url);
    if (older && /\/status$/.test(q.url)) { r.writeHead(404, { 'content-type': 'application/json' }); return r.end('{"error":"Not found"}'); }
    const up = http.request({ host: '127.0.0.1', port, method: q.method, path: older ? q.url.replace(/[?&]snap=0&newturn=1/, '') : q.url, headers: q.headers }, async u => {
      const parts = copy && late ? await u.toArray() : null; // the copy as it was then, handed over later
      if (parts) await new Promise(ok => setTimeout(ok, late));
      r.writeHead(u.statusCode, u.headers); r.flushHeaders();
      if (parts) return r.end(Buffer.concat(parts));
      u.on('error', () => r.destroy()); u.pipe(r);
    });
    if (/\/run\/events/.test(q.url)) { streams.add(r); r.on('close', () => streams.delete(r)); }
    up.on('error', () => r.destroy()); r.on('close', () => up.destroy()); q.pipe(up);
  });
  await new Promise(ok => between.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${between.address().port}/`;
  // the browser calls must not freeze this process: the traffic goes through it
  const ab = (...args) => new Promise((ok, no) => { const c = spawn('agent-browser', ['--session', session, '--json', ...args]); let o = ''; c.stdout.on('data', d => { o += d; });
    c.on('close', () => { let out; try { out = JSON.parse(o.trim().split('\n').at(-1)); } catch {} out?.success ? ok(out.data) : no(new Error(`agent-browser ${args[0]} failed: ${out?.error ?? o}`)); }); });
  // words(): the numbers on screen in the running reply; good(l): 0, 1, 2 … each exactly once
  const page = async body => (await ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async (f, n = 80) => { for (let i = 0; i < n && !f(); i++) await wait(100); return !!f(); };
    const words = () => { const x = [...document.querySelectorAll('.thread [data-id]')].at(-1); return [...[...(x?.querySelectorAll('.prose') ?? [])].map(p => p.textContent).join(' ').matchAll(/\\bw(\\d+)\\b/g)].map(m => +m[1]); }, good = l => l.length > 0 && l.every((n, i) => n === i);
    const atEnd = () => innerHeight + scrollY >= document.documentElement.scrollHeight - 140;
    // every word order seen on each frame for ms
    const watch = async ms => { let bad = null; const end = performance.now() + ms; while (performance.now() < end) { const l = words(); if (l.length && !good(l)) bad ??= l.join(' '); await new Promise(requestAnimationFrame); } return bad; }; ${body} })()`)).result;
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); between.closeAllConnections(); between.close(); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(`http://127.0.0.1:${port}/`).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const call = (p, body) => fetch(`http://127.0.0.1:${port}/api/${p}`, { headers: { 'content-type': 'application/json' }, ...(body && { method: 'POST', body: JSON.stringify(body) }) }).then(r => r.json());
  const self = (await call('devices')).find(d => d.self).id, hash = `#/d/${encodeURIComponent(self)}/t/run`;
  await call('threads/run/messages', { text: 'Go on' });
  await ab('open', base); await ab('set', 'viewport', '390', '844');

  late = 700; asked.length = 0;
  let r = await page(`location.hash = ${JSON.stringify(hash)}; const bad = await watch(2500), a = words().length; await wait(700); return { bad, end: atEnd(), grew: words().length > a + 5, ok: good(words()) };`);
  assert.deepEqual(r, { bad: null, end: true, grew: true, ok: true }, 'opened midway, the copy 0.7 s late');
  assert.equal(asked.filter(u => /threads\/run$/.test(u)).length, 1, 'fetched once');

  // small wheel steps up while words arrive: nothing pulls the reader back, the arrow comes, and the end is followed again once they are there
  await ab('mouse', 'move', '200', '400');
  for (let i = 0; i < 6; i++) await ab('mouse', 'wheel', '-40');
  assert.deepEqual(await page(`await wait(600); const y = scrollY; await wait(600); return [document.documentElement.scrollHeight - innerHeight - y >= 240, scrollY === y, document.querySelector('.jump').hidden];`), [true, true, false], 'scrolled up while it is being written');
  assert.deepEqual(await page(`document.querySelector('.jump').click(); await wait(1500); const a = words().length; await wait(700); return [words().length > a, document.documentElement.scrollHeight - innerHeight - scrollY < 40, document.querySelector('.jump').hidden];`), [true, true, true], 'back at the end');

  // scrolled up, then the connection drops: the reply catches up and the reader stays on their line, on every frame. The browser's own scroll correction is off, as in iPhone Safari
  r = page(`document.documentElement.style.overflowAnchor = 'none'; scrollBy(0, -400); await wait(200); const lines = () => [...document.querySelectorAll('.thread .prose p')], i = lines().findIndex(p => p.getBoundingClientRect().top > 150), top = () => lines()[i].getBoundingClientRect().top, y = top(), a = words().length;
    let off = 0; const end = performance.now() + 6000; (function each() { off = Math.max(off, Math.abs(top() - y)); if (performance.now() < end) requestAnimationFrame(each); })();
    const bad = await watch(6000); return { bad, y: off < 2, grew: words().length > a + 60, ok: good(words()) };`);
  await new Promise(ok => setTimeout(ok, 900)); for (const x of streams) x.destroy();
  assert.deepEqual(await r, { bad: null, y: true, grew: true, ok: true }, 'after a dropped connection');
  assert.equal(asked.filter(u => /threads\/run$/.test(u)).length, 2, 'fetched again');

  older = true; asked.length = 0;
  r = await page(`location.hash = '#/threads'; await wait(300); location.hash = ${JSON.stringify(hash)}; const bad = await watch(2000), a = words().length; await wait(700); return { bad, end: atEnd(), grew: words().length > a + 5, ok: good(words()) };`);
  assert.deepEqual(r, { bad: null, end: true, grew: true, ok: true }, 'a hub on older code');
  assert.deepEqual(asked.filter(u => /threads\/run$/.test(u)), [], 'an older hub is not asked for a copy');

  // steps join the open group: the older ones stay the very same elements, with what the reader opened and selected, and their place
  older = false; fs.writeFileSync(path.join(state, 'done'), '');
  const more = l => fs.appendFileSync(path.join(state, 'more'), `${l}\n`), claude = (type, ...content) => more(JSON.stringify({ type, message: { content } }));
  const use = (id, name, input) => claude('assistant', { type: 'tool_use', id, name, input }), result = (id, content, is_error = false) => claude('user', { type: 'tool_result', tool_use_id: id, content, is_error });
  const reopen = `location.hash = '#/threads'; await wait(300); location.hash = ${JSON.stringify(hash)}; await until(() => words().length);`, STEPS = `
    const all = s => [...document.querySelectorAll('.thread [data-id]:last-child ' + s)], step = id => all('[data-k="s:' + id + '"]')[0], sum = () => all('.steps > summary .sum').at(-1)?.textContent, spins = () => all('.step .spin').map(x => x.closest('.step').dataset.k);
    const html = () => { const c = document.querySelector('.thread [data-id]:last-child').cloneNode(true); for (const y of [c, ...c.querySelectorAll('*')]) { y.classList.remove('enter'); if (!y.classList.length) y.removeAttribute('class'); y.removeAttribute('open'); } return c.outerHTML; };`;
  use('a', 'Read', { file_path: '/tmp/a.txt' }); result('a', 'A'); use('b', 'Bash', { command: 'echo one' }); result('b', 'one');
  assert.deepEqual(await page(`${STEPS} ${reopen} await until(() => step('b')?.querySelector('.o')); document.documentElement.style.overflowAnchor = 'none';
    window.kept = [step('a'), step('b'), all('.steps')[0], all('.prose')[0]]; step('b').open = true; await wait(100); scrollBy(0, -200); await wait(200); getSelection().selectAllChildren(step('b').querySelector('.term')); window.said = String(getSelection()); window.y0 = step('b').getBoundingClientRect().top; return [sum(), spins(), said];`), ['2 steps · Read, Run', [], 'echo one\none']);
  const same = `kept.every(x => x.isConnected) && step('b').open && String(getSelection()) === said && Math.abs(step('b').getBoundingClientRect().top - y0) < 2`;
  use('c', 'Bash', { command: 'sleep 9' });
  assert.deepEqual(await page(`${STEPS} await until(() => step('c')); step('c').open = true; return [${same}, sum(), spins()];`), [true, '3 steps · Read, Run', ['s:c']], 'a new step');
  use('d', 'Grep', { pattern: 'x' });
  assert.deepEqual(await page(`${STEPS} await until(() => step('d')); kept.push(step('d')); return [${same}, sum(), spins()];`), [true, '4 steps · Read, Run, Search', ['s:d']], 'a second one at the same time');
  result('c', 'broke', true);
  assert.deepEqual(await page(`${STEPS} await until(() => step('c').matches('.failed')); return [${same}, step('c').open, step('c').querySelector('.o').textContent, all('.steps > summary .flag')[0].textContent, spins(), all('.step').map(x => x.dataset.k).join()];`), [true, true, '\nbroke', '1 failed', ['s:d'], 's:a,s:b,s:c,s:d'], 'the first one ends');
  assert.deepEqual(await page(`${STEPS} const grown = html(); ${reopen} await until(() => step('d')); return [grown === html(), kept.some(x => x.isConnected)];`), [true, false], 'as drawn afresh');
  // what isn't a step of that group draws the turn again: the plan, a paragraph and the group after it
  const n = (await call('threads/run')).turns.at(-1).items.filter(i => i.kind === 'text').length * 20;
  result('d', 'x'); use('e', 'TodoWrite', { todos: [{ content: 'One', status: 'in_progress' }] }); claude('assistant', { type: 'text', text: Array.from({ length: 20 }, (_, i) => `w${n + i}`).join(' ') }); use('f', 'Bash', { command: 'echo two' });
  assert.deepEqual(await page(`${STEPS} await until(() => step('f')); await wait(200); const grown = html(), out = [all('.todo li').length, all('.steps').length, all('.steps')[1].previousElementSibling.matches('.prose'), sum(), spins(), good(words())]; ${reopen} await until(() => step('f')); return [...out, grown === html()];`), [1, 2, true, '1 step · Run', ['s:f'], true, true], 'the plan, a text and a new group');
  result('f', 'two'); more('end');
  for (let i = 0; (await call('threads/run')).status === 'running'; i++) { assert.ok(i < 80, 'never ended'); await new Promise(ok => setTimeout(ok, 100)); }
  const total = (await call('threads/run')).turns.at(-1).items.filter(i => i.kind === 'text').length * 20;
  assert.deepEqual(await page(`await until(() => words().length >= ${total}); return [good(words()), words().length];`), [true, total], 'the whole reply, once');
  // the same with nothing new: not even drawn again
  asked.length = 0; await page(`window.kept = [...document.querySelectorAll('.thread [data-id]')];`);
  for (const x of streams) x.destroy();
  for (let i = 0; !asked.some(u => /threads\/run$/.test(u)); i++) { assert.ok(i < 80, 'never came back'); await new Promise(ok => setTimeout(ok, 100)); }
  assert.deepEqual(await page(`await wait(500); return [kept.length, kept.every(x => x.isConnected), document.querySelector('.connection').hidden];`), [4, true, true], 'what is on screen stays');
});

test('a new turn adds itself to the open pages and leaves the rest alone: two devices, a queue, Edit and Retry, a missed event, a lost connection, a hub on older code', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 180_000 }, async t => {
  const free = () => new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const port = await free(), T = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-newturn-')), bin = path.join(T, 'bin'), home = path.join(T, 'home'), state = path.join(T, 'state'), session = `hub-newturn-${process.pid}`;
  for (const d of [bin, path.join(home, '.claude-personal'), path.join(state, 'threads')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, '.claude-personal', '.claude.json'), '{}');
  // fake claude: "slow" in the message: a line every 50 ms until the file `go` is there; otherwise one short reply
  fs.writeFileSync(path.join(T, 'fake.mjs'), `import fs from 'node:fs';
const args = process.argv.slice(2), say = o => console.log(JSON.stringify(o));
if (args[0] === 'auth') { say({ loggedIn: true }); process.exit(); }
if (!args.includes('--mcp-config')) { console.log('ok'); process.exit(); }
let asked = ''; for await (const c of process.stdin) asked += c;
say({ type: 'system', subtype: 'init', session_id: 's1' });
let text = '';
if (/slow \\d+$/.test(asked.trim())) for (let i = 0; !fs.existsSync('${T}/go'); i++) { text += 'Line ' + i + '.\\n\\n'; say({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Line ' + i + '.\\n\\n' } } }); await new Promise(r => setTimeout(r, 50)); }
say({ type: 'assistant', message: { content: [{ type: 'text', text: text || 'A short answer.' }] } });
say({ type: 'result', is_error: false, result: 'ok' });
`);
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${T}/fake.mjs" "$@"\n`, { mode: 0o755 });
  // a long invented thread (about 400 KB). Its last message is a long paste, its last reply has steps to fold and a table of job links
  const at = Date.now() - 1e6, job = n => `| ${n} | Acme ${n} | [Apply](https://jobs.example.com/careers/web-intern-${n}) |`;
  const turns = Array.from({ length: 30 }, (_, i) => [{ id: `u${i}`, role: 'user', text: `Question ${i}`, at }, { id: `a${i}`, role: 'assistant', provider: 'personal', status: 'done', startedAt: at, endedAt: at, items: [
    { kind: 'text', text: Array.from({ length: 6 }, (_, k) => `Paragraph ${k} of answer ${i}.`).join('\n\n') }, { kind: 'tool', id: `t${i}`, name: 'Bash', detail: `echo ${'x'.repeat(13_000)}` }, { kind: 'text', text: `End of answer ${i}.` }] }]).flat();
  turns.at(-2).text = `\`\`\`\n${Array.from({ length: 30 }, (_, i) => `const v${i} = ${i};`).join('\n')}\n\`\`\``;
  turns.at(-1).items.push({ kind: 'text', text: `| # | Company | Link |\n|---|---|---|\n${[1, 2, 3].map(job).join('\n')}` });
  fs.writeFileSync(path.join(state, 'threads', 'long.json'), JSON.stringify({ id: 'long', title: 'Long', status: 'idle', provider: 'personal', auto: true, project: null, queue: [], sessions: {}, createdAt: at, updatedAt: at, seenAt: Date.now(), turns }));
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: home, HUB_DIR: T, HUB_PORT: String(port), HUB_STATE: state, HUB_NTFY_TOPIC: '', PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) }, stdio: 'ignore' });
  // one way in per device, so each one's traffic is counted: bytes in the thread's stream, and copies of the thread fetched.
  // down: its stream can't connect; miss: the next new turn's event gets lost; late: it comes 500 ms late, in one go with what followed; older: a hub that doesn't know the new parameters
  const way = async () => {
    const w = { bytes: 0, copies: 0, down: false, miss: false, late: false, older: false, streams: new Set() };
    const s = w.server = http.createServer((q, r) => {
      const stream = /\/threads\/long\/events/.test(q.url);
      if (/\/threads\/long$/.test(q.url) && q.method === 'GET') w.copies++;
      if (stream && w.down) return r.destroy();
      const up = http.request({ host: '127.0.0.1', port, method: q.method, path: w.older ? q.url.replace('?snap=0&newturn=1', '') : q.url, headers: q.headers }, u => {
        r.writeHead(u.statusCode, u.headers); r.flushHeaders(); u.on('error', () => r.destroy());
        if (!stream) return u.pipe(r);
        w.streams.add(r); r.on('close', () => w.streams.delete(r));
        let held = null;
        u.on('data', c => { if (w.late && c.includes('"type":"newTurn"')) { w.late = false; held = []; setTimeout(() => { r.write(Buffer.concat(held)); held = null; }, 500); }
          if (held) { w.bytes += c.length; return void held.push(c); }
          if (w.miss && c.includes('"type":"newTurn"')) return void (w.miss = false); w.bytes += c.length; r.write(c); }); u.on('end', () => r.end());
      });
      up.on('error', () => r.destroy()); r.on('close', () => up.destroy()); q.pipe(up);
    });
    await new Promise(ok => s.listen(0, '127.0.0.1', ok));
    return w;
  };
  const phone = await way(), desk = await way(), both = [phone, desk];
  const ab = (w, ...args) => new Promise((ok, no) => { const c = spawn('agent-browser', ['--session', `${session}-${both.indexOf(w)}`, '--json', ...args]); let o = ''; c.stdout.on('data', d => { o += d; });
    c.on('close', () => { let out; try { out = JSON.parse(o.trim().split('\n').at(-1)); } catch {} out?.success ? ok(out.data) : no(new Error(`agent-browser ${args[0]} failed: ${out?.error ?? o}`)); }); });
  t.after(async () => { for (const i of [0, 1]) spawnSync('agent-browser', ['--session', `${session}-${i}`, 'close'], { stdio: 'ignore', timeout: 15_000 }); for (const w of both) { w.server.closeAllConnections(); w.server.close(); } await stopAndRemove(T, hub); });
  for (let i = 0; !(await fetch(`http://127.0.0.1:${port}/`).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const call = (p, body) => fetch(`http://127.0.0.1:${port}/api/${p}`, { headers: { 'content-type': 'application/json' }, ...(body && { method: 'POST', body: JSON.stringify(body) }) }).then(r => r.json());
  const self = encodeURIComponent((await call('devices')).find(d => d.self).id);
  const page = async (w, body) => (await ab(w, 'eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 100 && !f(); i++) await wait(50); return !!f(); };
    const all = s => [...document.querySelectorAll('.thread .turns ' + s)], ids = () => all('[data-id]').map(x => x.dataset.id), atEnd = () => innerHeight + scrollY >= document.documentElement.scrollHeight - 140, word = () => document.querySelector('.band b')?.textContent;
    const box = () => document.querySelector('.composer textarea[aria-label="Message"]'), send = s => { box().value = s; box().dispatchEvent(new Event('input')); document.querySelector('.send').click(); }, btns = s => all('button').filter(b => b.textContent === s), chips = () => !document.querySelector('.next-steps:not(.job-words)').hidden;
    const up = async () => { for (let i = 0; i < 4; i++) { scrollBy(0, -350); await wait(40); } }; ${body} })()`)).result;
  const idle = async n => { for (let i = 0; ; i++) { const th = await call('threads/long'); if (th.status === 'idle' && !th.queue.length && (!n || th.turns.length === n)) return th; assert.ok(i < 150, 'never ended'); await new Promise(r => setTimeout(r, 100)); } };
  // both pages show the hub's turns, in order, each once (as far back as they are drawn), in the state the hub has
  const right = async why => {
    const th = await idle(), want = th.turns.map(x => x.id);
    for (const [i, w] of both.entries()) {
      const got = await page(w, `await until(() => ids().at(-1) === '${want.at(-1)}' && word() === 'Done' && all('.ended').length === ids().length / 2); return [ids(), word(), btns('Retry').length, all('.acts.always').length, all('.live').length];`);
      assert.deepEqual(got, [want.slice(-got[0].length), 'Done', 1, 1, 0], `${why}, page ${i}`);
    }
    return th;
  };
  const zero = () => { for (const w of both) w.bytes = w.copies = 0; };

  for (const [w, ...size] of [[phone, 'device', 'iPhone 14'], [desk, 'viewport', '1280', '800']]) {
    await ab(w, 'set', ...size); await ab(w, 'open', `http://127.0.0.1:${w.server.address().port}/#/d/${self}/t/long`);
    assert.deepEqual(await page(w, `await until(() => btns('Retry').length && atEnd()); await wait(300); return [ids().length, btns('Pick rows').length, chips(), all('.msg-user').at(-1).textContent.split('\\n').length > 12, !!all('.act.go').find(b => !b.hidden)];`), [12, 1, true, true, true]);
  }
  zero();

  await t.test('sent from the phone: a few KB to each page; the desktop, scrolled up, keeps its place, its open fold, its selection and the very same rows', async () => {
    // the browser's own scroll correction is off, as in iPhone Safari
    await page(desk, `document.documentElement.style.overflowAnchor = 'none'; all('details').at(-3).open = true; await wait(100); await up(); window.kept = all('.turn').slice(-3); window.line = all('.prose p').find(p => p.getBoundingClientRect().top > 150); getSelection().selectAllChildren(line); window.y0 = line.getBoundingClientRect().top; window.said = String(getSelection());`);
    phone.late = true; // the hub's answer is there first, so the page is back at the end when the turn arrives, and the long paste folds
    assert.deepEqual(await page(phone, `await up(); const away = !atEnd(); send('Go slow 1'); await until(() => word() === 'Working' && all('.live').length); await wait(300);
      return [away, atEnd(), all('.msg-user').at(-1).textContent, all('.msg-user').at(-1).getBoundingClientRect().bottom < document.querySelector('.composer').getBoundingClientRect().top, all('.msg-user').at(-2).textContent.split('\\n').length, btns('Retry').length, btns('Pick rows').length, all('.act.go').length, all('.acts.always').length, chips()];`),
    [true, true, 'Go slow 1', true, 8, 0, 0, 0, 1, false]);
    assert.deepEqual(await page(desk, `await until(() => word() === 'Working'); await wait(500); return [ids().length, all('.msg-user').at(-1).textContent, line.isConnected && Math.abs(line.getBoundingClientRect().top - y0) < 2, String(getSelection()) === said && said.length > 0, kept.every(x => x.isConnected), kept[0].querySelector('details').open, btns('Retry').length, all('.acts.always').length];`),
      [14, 'Go slow 1', true, true, true, true, 0, 1]);
    if (process.env.HUB_SHOTS) for (const [i, w] of both.entries()) await ab(w, 'screenshot', path.join(process.env.HUB_SHOTS, `newturn-${i}.png`));
    for (const w of both) assert.ok(w.bytes > 500 && w.bytes < 12_000 && !w.copies, `${w.bytes} bytes, ${w.copies} copies`);
  });
  await t.test('a queued message starts by itself, on both pages, with nothing fetched', async () => {
    await page(phone, `send('And then this'); await until(() => document.querySelector('.queue .q'));`);
    fs.writeFileSync(path.join(T, 'go'), '');
    const th = await right('queued'); assert.deepEqual([th.turns.length, th.turns.at(-2).text], [64, 'And then this']);
    assert.deepEqual(both.map(w => w.copies), [0, 0]);
    assert.deepEqual(await page(desk, `return [line.isConnected && Math.abs(line.getBoundingClientRect().top - y0) < 2, document.querySelector('.queue').hidden, chips()];`), [true, true, true]);
  });
  await t.test('what it adds is drawn as a fresh opening draws it, with a long paste that is no longer the newest folded', async () => {
    const html = `all('[data-id]').slice(-8).map(x => { const c = x.cloneNode(true); for (const y of [c, ...c.querySelectorAll('*')]) { y.classList.remove('enter'); y.removeAttribute('open'); } return c.outerHTML; })`;
    await page(phone, `send(${JSON.stringify(Array.from({ length: 20 }, (_, i) => `const w${i} = { a: ${i} };`).join('\n'))}); await until(() => word() === 'Working');`); await idle(66); await right('a paste');
    await page(phone, `send('After the paste');`); await idle(68); await right('after the paste');
    const added = await page(phone, `await wait(300); return ${html};`); zero();
    const fresh = await page(phone, `location.hash = '#/threads'; await wait(300); location.hash = '#/d/${self}/t/long'; await until(() => btns('Retry').length); await wait(300); return ${html};`);
    assert.ok(added.some(x => x.includes('Show all 20 lines'))); assert.deepEqual(added, fresh); assert.equal(phone.copies, 1);
  });
  await t.test('Retry and Edit drop turns: each page fetches the thread again, once', async () => {
    zero(); let was = (await idle()).turns.at(-1).id;
    await page(phone, `btns('Retry')[0].click(); await until(() => !ids().includes('${was}'));`);
    let th = await right('Retry'); assert.deepEqual([th.turns.length, both.map(w => w.copies)], [68, [1, 1]]);
    zero(); was = th.turns.at(-4).id;
    await page(phone, `const b = all('.msg-user-wrap').at(-2).querySelector('.msg-user'); b.click(); b.parentElement.querySelector('.acts .act:last-child').click(); send('Edited'); await until(() => !ids().includes('${was}')); return 1;`);
    th = await right('Edit'); assert.deepEqual([th.turns.length, th.turns.at(-2).text, both.map(w => w.copies)], [66, 'Edited', [1, 1]]);
  });
  await t.test('a missed event, and a connection lost just before the turn started', async () => {
    zero(); desk.miss = true;
    await call('threads/long/messages', { text: 'Not seen there' }); await idle(68); assert.equal(desk.miss, false, 'one event was lost');
    await call('threads/long/messages', { text: 'Seen' }); await idle(70); await right('missed one');
    assert.deepEqual(both.map(w => w.copies), [0, 1], 'only the page that missed one fetches');
    desk.down = true; for (const x of desk.streams) x.destroy();
    await call('threads/long/messages', { text: 'While it was away' }); await idle(72);
    desk.down = false; await right('lost connection');
  });
  await t.test('someone reading the last reply on the phone keeps their line, whether the message above it, which loses its buttons, is on screen or not', async () => {
    fs.rmSync(path.join(T, 'go')); await call('threads/long/messages', { text: 'Go slow 2' }); await new Promise(r => setTimeout(r, 2500)); fs.writeFileSync(path.join(T, 'go'), ''); await right('a long reply');
    const place = `[line.isConnected && Math.abs(line.getBoundingClientRect().top - y0) < 2, atEnd(), getComputedStyle(all('.msg-user-wrap').at(-2).querySelector('.acts')).display]`;
    await page(phone, `document.documentElement.style.overflowAnchor = 'none'; const l = all('.turn:last-child .prose p'); window.line = l[Math.floor(l.length / 2)]; for (let i = 0; i < 40 && line.getBoundingClientRect().top < 300; i++) { scrollBy(0, -100); await wait(20); } await wait(100); window.y0 = line.getBoundingClientRect().top;`);
    zero(); await call('threads/long/messages', { text: 'From elsewhere' }); await right('from elsewhere');
    assert.deepEqual(await page(phone, `return ${place};`), [true, false, 'none'], 'the message is further up');
    // the message itself is on screen: its buttons stay, as if tapped open, so nothing under it jumps
    await page(phone, `for (let i = 0; i < 100 && !atEnd(); i++) { scrollBy(0, 200); await wait(20); } for (let i = 0; i < 4; i++) { scrollBy(0, -50); await wait(40); } window.line = all('.turn:last-child .prose p').at(-1); window.y0 = line.getBoundingClientRect().top;`);
    await call('threads/long/messages', { text: 'And again' }); await right('and again');
    assert.deepEqual(await page(phone, `return ${place};`), [true, false, 'flex'], 'the message is on screen');
    assert.deepEqual(both.map(w => w.copies), [0, 0]);
  });
  await t.test('leaving before the hub has answered doesn’t scroll the next screen', async () => {
    assert.deepEqual(await page(phone, `const real = window.fetch; let answered = false; window.fetch = async (u, o) => { const r = await real(u, o); if (/messages$/.test(u)) { await wait(800); setTimeout(() => { answered = true; }, 100); } return r; };
      send('Sent and gone'); await wait(100); location.hash = '#/threads'; await wait(400); document.documentElement.style.minHeight = '3000px'; scrollTo(0, 0); await until(() => answered); await wait(100); window.fetch = real; const y = scrollY; document.documentElement.style.minHeight = '';
      location.hash = '#/d/${self}/t/long'; await until(() => btns('Retry').length); return [answered, y];`), [true, 0]);
    await right('sent and gone');
  });
  await t.test('the page getting shorter right before a new turn is not the reader scrolling up', async () => {
    // spacer stands for a row under the text that closes; the turn comes before the browser has reported that move
    const gap = `document.documentElement.scrollHeight - innerHeight - scrollY`;
    assert.ok(await page(phone, `const real = window.on = Object.getOwnPropertyDescriptor(EventSource.prototype, 'onmessage'), spacer = document.createElement('div'); spacer.style.height = '300px';
      Object.defineProperty(EventSource.prototype, 'onmessage', { configurable: true, set(f) { let held = null; real.set.call(this, e => {
        if (held) return void held.push(e); if (!e.data.includes('"type":"newTurn"')) return f(e);
        held = [e]; requestAnimationFrame(() => { spacer.remove(); window.short = ${gap}; setTimeout(() => { held.forEach(f); held = null; }); }); }); } });
      location.hash = '#/threads'; await wait(300); location.hash = '#/d/${self}/t/long'; await until(() => btns('Retry').length); document.querySelector('.thread .turns').after(spacer); scrollTo(0, 1e6); await wait(200); return ${gap} < 5;`));
    await call('threads/long/messages', { text: 'After the row closed' }); await right('a shorter page');
    assert.deepEqual(await page(phone, `await wait(200); Object.defineProperty(EventSource.prototype, 'onmessage', window.on); return [window.short < 5, ${gap} < 5];`), [true, true]);
  });
  await t.test('a hub on older code sends the whole thread, and the page shows it', async () => {
    desk.older = true; zero(); await page(desk, `location.hash = '#/threads'; await wait(300); location.hash = '#/d/${self}/t/long'; await until(() => btns('Retry').length);`);
    await call('threads/long/messages', { text: 'From an older hub' }); await idle(84); await right('older hub');
    assert.ok(desk.copies === 0 && desk.bytes > 800_000, `${desk.bytes} bytes, ${desk.copies} copies`);
  });
  for (const w of both) assert.deepEqual((await ab(w, 'errors')).errors.map(e => e.text.split('\n')[0]), []);
});

test('iPhone app: no blank tray before the first finished reply, and the bottom bar never depends on what iOS says is the bottom', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 90_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-iosbar-')), session = `hub-iosbar-${process.pid}`, base = `http://127.0.0.1:${port}/`, at = Date.now();
  fs.mkdirSync(path.join(state, 'threads'));
  fs.writeFileSync(path.join(state, 'threads', 'p0.json'), JSON.stringify({ id: 'p0', title: 'Long one', status: 'idle', provider: 'personal', project: { name: 'x', path: '/tmp/x' }, queue: [], sessions: {}, createdAt: at, updatedAt: at,
    turns: [{ id: 'u', role: 'user', text: Array.from({ length: 120 }, (_, i) => `line ${i}`).join('\n') }] })); // no finished reply yet, as while the first one runs
  // the Home Screen app's own numbers, set by the test: ios.h what iOS says the screen's height is (really 844 all along), ios.top how far it slid the page up
  fs.writeFileSync(path.join(state, 'ios.js'), `Object.defineProperty(navigator, 'standalone', { value: true });
    Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)' });
    window.ios = { h: +(sessionStorage.getItem('test.h') ?? 844), top: 0 };
    Object.defineProperty(window, 'innerHeight', { get: () => ios.h });
    const vv = new EventTarget(); Object.defineProperties(vv, { scale: { value: 1 }, height: { get: () => ios.h }, pageTop: { get: () => ios.top } });
    Object.defineProperty(window, 'visualViewport', { value: vv });`);
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HOME: state, HUB_DIR: state, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }), out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  const page = body => ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 80 && !f(); i++) await wait(100); return !!f(); };
    const form = () => document.querySelector('.composer').getBoundingClientRect(), low = () => Math.round(form().bottom), scroller = document.querySelector('.page'), says = (h, top = 0) => { ios.h = h; ios.top = top; visualViewport.dispatchEvent(new Event('resize')); dispatchEvent(new Event('resize')); }, box = () => document.querySelector('.composer textarea[aria-label="Message"]'); await until(() => !/\\/t\\//.test(location.hash) || document.querySelector('.msg-user')); ${body} })()`).result;
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const self = (await fetch(`${base}api/devices`, { headers: { connection: 'close' } }).then(r => r.json())).find(d => d.self).id;
  ab('open', `${base}#/d/${encodeURIComponent(self)}/t/p0`, '--init-script', path.join(state, 'ios.js')); ab('set', 'viewport', '390', '844');

  await t.test('no blank tray; marks kept from an earlier reply still show with their words', () => {
    assert.equal(page(`return document.querySelector('.composer .cmt-tray').offsetHeight;`), 0);
    page(`localStorage.setItem('hub.draft.${self}/p0/marks', '{"Acme":"Done"}');`); ab('reload');
    assert.deepEqual(page(`const tray = document.querySelector('.composer .cmt-tray'); return [tray.offsetHeight > 0, !!tray.querySelector('.btn').textContent.trim()];`), [true, true]);
    page(`localStorage.removeItem('hub.draft.${self}/p0/marks');`); ab('reload');
  });
  await t.test('the bar sits on the keyboard while typing, and at the bottom of the screen after it, whatever iOS still says', () => {
    const last = `Math.round(document.querySelector('.msg-user').getBoundingClientRect().bottom) <= form().top`;
    assert.deepEqual(page(`await wait(500); const out = [low(), ${last}]; box().focus(); says(523); await wait(300); out.push(low(), ${last}); says(523, 200); await wait(100); out.push(low()); return out;`), [844, true, 523, true, 723]);
    assert.deepEqual(page(`box().blur(); await wait(700); const out = [low(), ${last}]; sessionStorage.setItem('test.h', '523'); return out;`), [844, true], 'iOS never took its numbers back');
    ab('reload');
    assert.deepEqual(page(`await wait(500); const out = [low()]; dispatchEvent(new Event('pageshow')); says(523); await wait(500); return [...out, low(), scrollY];`), [844, 844, 0], 'a reload meanwhile');
    assert.equal(page(`box().focus(); await wait(100); Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete document.visibilityState; await wait(500); return document.activeElement === box();`), false, 'left with the keyboard up');
    page(`sessionStorage.removeItem('test.h'); says(844);`);
  });
  await t.test('the conversation scrolls inside its box: the header stays, Jump to latest works, nothing scrolls the page itself', () => {
    assert.deepEqual(page(`scroller.scrollTo(0, 300); await wait(300); const jump = document.querySelector('.jump'), bar = document.querySelector('.bar'), out = [Math.round(bar.getBoundingClientRect().top), bar.classList.contains('scrolled'), jump.hidden, jump.getBoundingClientRect().bottom < form().top, low()];
      jump.click(); await until(() => jump.hidden); await wait(600); return [...out, jump.hidden, scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2, document.documentElement.scrollHeight, scrollY];`), [0, true, false, true, 844, true, true, 844, 0]);
  });
  await t.test('every section: its own scroll, back at the top, as wide as the phone', () => {
    for (const at of ['#/', '#/threads', '#/projects', '#/learn', '#/settings', `#/d/${self}`, `#/d/${self}/night`, `#/d/${self}/files`])
      assert.deepEqual(page(`scroller.scrollTo(0, 200); location.hash = ${JSON.stringify(at)}; await wait(700); const r = document.querySelector('.page > main').getBoundingClientRect(); return [scroller.scrollTop, r.top, r.height >= 844, scroller.scrollWidth, document.documentElement.scrollHeight];`), [0, 0, true, 390, 844], at);
  });
  assert.deepEqual(ab('errors').errors.map(e => e.text.split('\n')[0]), []);
});
