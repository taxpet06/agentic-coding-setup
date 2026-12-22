// node --test hub/screens.test.mjs : small things that broke on a real screen, each checked in a real browser on a throwaway hub.
// Its own file so it runs beside smoke.test.mjs, not after it. Needs agent-browser (skipped where it isn't installed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';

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
  t.after(() => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); hub.kill(); fs.rmSync(state, { recursive: true, force: true }); });
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) { assert.ok(i < 100, 'the throwaway hub did not start'); await new Promise(r => setTimeout(r, 100)); }
  const self = (await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self).id;
  ab('open', base); ab('set', 'viewport', '1280', '800');

  await t.test('the desktop sidebar has nothing wider than itself', () => {
    assert.equal(page(`await until(() => document.querySelector('.side-q')?.offsetWidth); return side.scrollWidth - side.clientWidth;`), 0);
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
