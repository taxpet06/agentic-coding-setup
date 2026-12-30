// node --test hub/open.test.mjs : opening the app when the network hangs, breaks off or answers 503 (public/sw.js), in a real browser.
// A private copy of the hub behind a small proxy that can accept a request and never answer. Needs agent-browser (skipped where it isn't installed).
// Runs after the main batch in npm test, so its browser doesn’t slow the ones that race a clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn, execFile, spawnSync } from 'node:child_process';
import { stopAndRemove } from './testhub.mjs';

const hasBrowser = spawnSync('agent-browser', ['--version'], { stdio: 'ignore' }).status === 0;

test('the app opens from its saved copy when the network doesn’t answer', { skip: !hasBrowser && 'agent-browser is not installed', timeout: 120_000 }, async t => {
  const hubPort = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-open-')), dir = path.join(tmp, 'hub'), home = path.join(tmp, 'home'), session = `hub-open-${process.pid}`;
  // its own copy, so a test can change the app's files the way a git pull does
  fs.mkdirSync(home); fs.mkdirSync(dir);
  for (const f of fs.readdirSync(import.meta.dirname)) if (f === 'public' || /\.(m?js|json)$/.test(f)) fs.cpSync(path.join(import.meta.dirname, f), path.join(dir, f), { recursive: true });
  fs.symlinkSync(path.join(import.meta.dirname, 'node_modules'), path.join(dir, 'node_modules'));
  const orig = Object.fromEntries(['index.html', 'app.css', 'app.js', 'status.js'].map(f => [f, fs.readFileSync(path.join(import.meta.dirname, 'public', f), 'utf8')]));
  const stamp = n => { // the same number in four files: a page that shows two numbers is a mix of versions
    const add = { 'index.html': `\n<meta name="stamp" content="${n}">`, 'app.css': `\n:root { --stamp: ${n}; }`, 'app.js': `\nwindow.stampApp = ${n}; sessionStorage.loads = (+sessionStorage.loads || 0) + 1;`, 'status.js': `\nglobalThis.stampStatus = ${n};` };
    for (const f in orig) fs.writeFileSync(path.join(dir, 'public', f), orig[f] + add[f]);
  };
  stamp(1);
  const hub = spawn(process.execPath, [path.join(dir, 'server.mjs')], { env: { ...process.env, HOME: home, HUB_PORT: String(hubPort), HUB_STATE: path.join(tmp, 'state') }, stdio: 'ignore' });

  let hangs = () => false, down = false;
  const held = new Set(), sent = []; // sent: '<status> <address>' of every answer the hub gave
  const proxy = http.createServer((req, res) => {
    if (down) { res.writeHead(503); return res.end('restarting'); }
    if (hangs(req.url)) { held.add(res); return; }
    const up = http.request({ port: hubPort, host: '127.0.0.1', path: req.url, method: req.method, headers: req.headers }, r => { sent.push(`${r.statusCode} ${req.url}`); res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => res.destroy()); res.on('close', () => up.destroy()); req.pipe(up);
  });
  const setNetwork = (f = () => false) => { hangs = f; down = false; for (const r of held) r.destroy(); held.clear(); };
  await new Promise(ok => proxy.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${proxy.address().port}/`;

  const ab = (...args) => new Promise((ok, no) => execFile('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 }, (err, stdout, stderr) => { // not sync: the proxy lives in this process
    let out; try { out = JSON.parse(stdout.trim().split('\n').at(-1)); } catch {}
    out?.success ? ok(out.data) : no(new Error(`agent-browser ${args[0]} failed: ${out?.error ?? stderr ?? err}`));
  }));
  const page = async body => (await ab('eval', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms));
    const until = async f => { for (let i = 0; i < 100 && !await f(); i++) await wait(100); return !!await f(); };
    const check = () => document.dispatchEvent(new Event('visibilitychange')); ${body} })()`)).result;
  const STAMPS = `[document.querySelector('meta[name=stamp]')?.content, getComputedStyle(document.documentElement).getPropertyValue('--stamp').trim(), window.stampApp, window.stampStatus].join()`;
  const all = n => [n, n, n, n].join();
  // opens the app from scratch; the time runs until its first screen is drawn
  const open = async (hash = '') => {
    await ab('open', 'about:blank');
    const t0 = performance.now();
    await ab('open', base + hash);
    const got = await page(`await until(() => window.hubStarted || document.getElementById('boot-fail')); await wait(50); return ${STAMPS};`);
    return { got, ms: Math.round(performance.now() - t0) };
  };
  t.after(async () => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); setNetwork(); proxy.closeAllConnections(); proxy.close(); await stopAndRemove(tmp, hub); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }

  await t.test('first ever visit, nothing saved', async () => {
    assert.equal((await open()).got, all(1));
    assert.equal(await page(`return until(async () => navigator.serviceWorker.controller && (await caches.keys()).length);`), true);
  });
  await t.test('normal network: a changed file is there on the next load', async () => {
    stamp(2); sent.length = 0;
    const r = await open(); t.diagnostic(`normal network: ${r.ms} ms`);
    assert.equal(r.got, all(2));
    const themes = fs.readdirSync(path.join(dir, 'public/themes'));
    assert.deepEqual(sent.filter(x => x.includes('/themes/')).sort(), themes.map(f => `304 /themes/${f}`).sort(), 'the update asked about every theme’s file and downloaded none, as none changed');
    assert.ok(sent.includes('200 /app.css'), 'the changed file was downloaded');
  });
  await t.test('hanging network: opens from the saved copy within about 3 seconds', async () => {
    setNetwork(() => true);
    const r = await open(); t.diagnostic(`hanging network: ${r.ms} ms`);
    assert.equal(r.got, all(2)); assert.ok(r.ms < 4000, `took ${r.ms} ms`);
  });
  // picks a theme in Settings; the answer: the theme showing, the one saved, a colour from the theme's own file at the moment it switched, the toast
  const PICK = `const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const pick = async name => { location.hash = '#/settings'; const row = () => [...document.querySelectorAll('[aria-label="Theme"] .name')].find(n => n.firstChild.textContent === name)?.closest('button');
      await until(row); const was = themeKey(); let then = null; const mo = new MutationObserver(() => then ??= css('--text')); mo.observe(document.documentElement, { attributeFilter: ['data-theme'] });
      document.querySelector('.toast')?.remove(); row().click(); await until(() => themeKey() !== was || document.querySelector('.toast')); mo.disconnect();
      return [themeKey(), localStorage.getItem('hub.theme'), then, document.querySelector('.toast')?.textContent ?? null]; };`;
  const textOf = theme => fs.readFileSync(path.join(import.meta.dirname, `public/themes/${theme}.css`), 'utf8').match(/--text: ([^;]+);/)[1];
  await t.test('…a theme picked offline comes from the same saved copy, its file in before the switch, and starts with it next time', async () => {
    assert.deepEqual(await page(`${PICK} return pick('Riso');`), ['riso', 'riso', textOf('riso'), null]);
    assert.deepEqual(await page(`${PICK} return pick('Koi');`), ['koi', 'koi', textOf('koi'), null]);
    assert.equal((await open()).got, all(2));
    assert.deepEqual(await page(`${PICK} const at = f => performance.getEntriesByType('resource').find(r => r.name.includes(f)), code = await (await caches.match('/@now')).text();
      return [themeKey(), css('--text'), [...document.querySelectorAll('link[rel=stylesheet]')].map(l => l.getAttribute('href').replace(code, 'CODE')), performance.getEntriesByName('first-contentful-paint')[0].startTime >= at('/themes/koi.css').responseEnd];`),
    ['koi', textOf('koi'), ['/@CODE/app.css', '/@CODE/themes/koi.css'], true]);
  });
  await t.test('…a theme whose file can’t load: the one showing stays and a toast says so; at the start it is the default look', async () => {
    await page(`for (const k of await caches.keys()) for (const f of ['koi', 'metro']) await (await caches.open(k)).delete('/themes/' + f + '.css');`);
    const said = name => `${name} couldn’t load, so the theme stays as it is. Check your connection and try again.`;
    assert.deepEqual(await page(`${PICK} return pick('Metro');`), ['koi', 'koi', null, said('Metro')]);
    assert.equal((await open()).got, all(2));
    assert.deepEqual(await page(`${PICK} await until(() => document.querySelector('.toast')); return [themeKey(), css('--text'), localStorage.getItem('hub.theme'), document.querySelector('.toast')?.textContent];`), ['dark', '#f2f2f3', 'koi', said('Koi')]);
    await page(`localStorage.setItem('hub.theme', 'no-longer-made');`);
    assert.equal((await open()).got, all(2));
    assert.deepEqual(await page(`return [themeKey(), document.querySelectorAll('link[rel=stylesheet]').length, document.querySelector('.toast')];`), ['dark', 1, null]);
    await page(`localStorage.removeItem('hub.theme');`);
  });
  await t.test('…and on the last section, without waiting for an answer about its machine', async () => {
    const last = async hash => { await page(`localStorage.setItem('hub.last', '${hash}');`); const r = await open(); return [r.ms < 4000, r.got, ...await page(`return [location.hash, document.querySelector('#app h1').textContent];`)]; };
    assert.deepEqual(await last('#/threads'), [true, all(2), '#/threads', 'Threads']);
    assert.deepEqual(await last('#/d/a-machine/night'), [true, all(2), '#/d/a-machine/night', 'Night']);
  });
  await t.test('…says what it waits for, keeps a sent message in the outbox, and clears the line when data arrives', async () => {
    assert.deepEqual(await page(`const real = AbortSignal.timeout; AbortSignal.timeout = () => real.call(AbortSignal, 300);
      location.hash = '#/d/a-machine/t/a-thread'; await until(() => document.querySelector('.composer textarea[aria-label="Message"]'));
      const box = document.querySelector('.composer textarea[aria-label="Message"]'); box.value = 'a test message'; box.dispatchEvent(new Event('input')); box.form.requestSubmit();
      const kept = await until(() => document.querySelector('#app .out-line')); await until(() => /^Waiting for a-machine…$/.test(document.querySelector('.band .what').textContent));
      const out = [kept, Object.keys(localStorage).filter(k => k.startsWith('hub.outbox.')).length, box.value, document.querySelector('.band .what').textContent];
      Object.keys(localStorage).filter(k => k.startsWith('hub.outbox.')).forEach(k => localStorage.removeItem(k)); AbortSignal.timeout = real; return out;`), [true, 1, '', 'Waiting for a-machine…']);
    assert.equal(await page(`location.hash = '#/threads'; await until(() => /^Waiting for .+…$/.test(document.querySelector('#app .list-note')?.textContent)); return document.querySelectorAll('#app .skel').length + '/' + document.querySelectorAll('#app .list-note').length;`), '0/1');
    setNetwork();
    assert.equal(await page(`return until(() => !/Waiting for/.test(document.querySelector('#app main').innerText));`), true);
  });
  await t.test('a load cut off halfway never mixes versions, and doesn’t reload in a loop', async () => {
    stamp(3);
    setNetwork(u => /app\.js|status\.js/.test(u)); // the hub says there is new code and sends half of it
    assert.equal((await open()).got, all(2));
    assert.deepEqual(await page(`const n = sessionStorage.loads; for (let i = 0; i < 6; i++) { check(); await wait(250); } return [sessionStorage.loads === n, ${STAMPS}];`), [true, all(2)]);
    setNetwork(() => true);
    assert.equal((await open()).got, all(2));
  });
  await t.test('once the network answers, the open app moves onto the new code: once, and not under someone typing', async () => {
    await page(`window.old = true; const f = document.createElement('textarea'); f.id = 'typing'; document.body.append(f); f.focus(); sessionStorage.loads = 0;`);
    setNetwork();
    assert.deepEqual(await page(`check(); const saved = await until(async () => (await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).match('/app.js'))?.text()))).some(s => s?.includes('stampApp = 3')));
      for (let i = 0; i < 4; i++) { check(); await wait(200); } return [saved, !!window.old, ${STAMPS}];`), [true, true, all(2)]);
    await page(`document.getElementById('typing').blur(); setTimeout(check, 50);`);
    for (let i = 0; i < 40 && (await page(`return ${STAMPS};`).catch(() => '')) !== all(3); i++) await new Promise(r => setTimeout(r, 100));
    assert.deepEqual(await page(`for (let i = 0; i < 6; i++) { check(); await wait(250); } return [!!window.old, sessionStorage.loads, ${STAMPS}];`), [false, '1', all(3)]);
  });
  await t.test('503 while the hub restarts: the saved copy, at once', async () => {
    down = true;
    const r = await open(); t.diagnostic(`503: ${r.ms} ms`);
    assert.equal(r.got, all(3)); assert.ok(r.ms < 2000, `took ${r.ms} ms`);
  });
  await t.test('a damaged saved copy says so, and Reset app clears everything', async () => {
    await page(`await caches.open('junk'); for (const k of await caches.keys()) await (await caches.open(k)).delete('/app.js');`);
    setNetwork(() => true); await open();
    assert.equal(await page(`return document.querySelector('#boot-fail h1')?.textContent;`), 'Hub couldn\'t start');
    setNetwork();
    await page(`setTimeout(() => [...document.querySelectorAll('#boot-fail button')].find(b => b.textContent === 'Reset app').click(), 50);`);
    for (let i = 0; i < 40 && !(await page(`return !!window.hubStarted;`).catch(() => false)); i++) await new Promise(r => setTimeout(r, 100));
    assert.deepEqual(await page(`return [(await caches.keys()).includes('junk'), ${STAMPS}];`), [false, all(3)]);
  });
  await t.test('a change in one theme’s file alone counts as new code, so open apps reload', async () => {
    const code = () => fetch(base + 'api/version').then(r => r.json()).then(v => v.code), was = await code();
    fs.appendFileSync(path.join(dir, 'public/themes/riso.css'), '\n');
    assert.notEqual(await code(), was);
  });
});
