// node --test hub/smoke.test.mjs : the app still starts. Cheap file checks always run; the browser pass opens a throwaway hub
// in every theme at phone and desktop size and needs agent-browser (skipped, with a note, where it isn't installed)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import vm from 'node:vm';
import { spawn, spawnSync } from 'node:child_process';

const PUBLIC = path.join(import.meta.dirname, 'public');
const read = f => fs.readFileSync(path.join(PUBLIC, f), 'utf8');
const html = read('index.html');

test('every file index.html links to exists', () => {
  const refs = [...html.matchAll(/\b(?:src|href)="([^"#:]+)"/g)].map(m => m[1]);
  assert.ok(refs.includes('app.js') && refs.includes('app.css'), 'index.html should load app.js and app.css');
  for (const r of refs) assert.ok(fs.existsSync(path.join(PUBLIC, r)), `index.html links to ${r}, which isn't in hub/public`);
});

const themes = [...read('app.js').match(/const THEMES = \{([\s\S]*?)\};/)[1].matchAll(/(?:^|,)\s*'?([\w-]+)'?:\s*\[/g)].map(m => m[1]);

test('every theme was added fully: a THEMES row in app.js, a TOPS entry in index.html, its own block in app.css', () => {
  const tops = new Function(`${html.match(/const TOPS = \{[^\n]*\};/)[0]} return TOPS;`)(), css = read('app.css');
  assert.ok(themes.length >= 2 && themes.includes('dark'), `couldn't read the theme keys from THEMES in app.js (got ${themes})`);
  for (const k of themes.filter(k => k !== 'dark')) { // dark is the plain :root, with no data-theme and the default top colour
    assert.ok(tops[k], `theme ${k} has no TOPS entry in index.html (its top-edge colour)`);
    const [t, shade] = k.split('-'), sel = `:root[data-theme="${t}"]${shade ? `[data-shade="${shade}"]` : ''} {`; // a "-dark" key is a shade, as hubTheme sets it
    assert.ok(css.includes(sel), `theme ${k} has no ${sel} block in app.css (its tokens)`);
  }
});

// modules: index.html's <script type="module"> and everything they import; every other public/*.js is a classic script (sw.js)
const modules = new Map(); // file -> [[names, from]]
(function walk(f) {
  if (modules.has(f)) return;
  const src = read(f), imports = [...src.matchAll(/^import\s+(.+?)\s+from\s+'(\.[^']+)'/gm)].map(m => [m[1], path.posix.join(path.posix.dirname(f), m[2])]);
  modules.set(f, imports);
  for (const [, dep] of imports) if (fs.existsSync(path.join(PUBLIC, dep))) walk(dep);
})(html.match(/<script type="module" src="([^"]+)"/)[1]);

test('classic scripts parse: index.html inline scripts and public/*.js that aren\'t modules', () => {
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m, i) => [`index.html inline script ${i + 1}`, m[1]]);
  const classic = fs.readdirSync(PUBLIC).filter(f => f.endsWith('.js') && !modules.has(f)).map(f => [f, read(f)]);
  for (const [name, src] of [...inline, ...classic]) assert.doesNotThrow(() => new vm.Script(src, { filename: name }), `${name} has a syntax error`); // compiles, never runs
});

test('modules parse, and every name they import exists', async () => {
  for (const [f, imports] of modules) {
    const r = spawnSync(process.execPath, ['--check', path.join(PUBLIC, f)], { encoding: 'utf8' }); // hub/package.json is type: module
    assert.equal(r.status, 0, `${f} has a syntax error:\n${r.stderr}`);
    for (const [names, dep] of imports) {
      assert.ok(fs.existsSync(path.join(PUBLIC, dep)), `${f} imports ${dep}, which isn't there`);
      const mod = await import(path.join(PUBLIC, dep)); // dependencies only: app.js itself needs a page, the browser pass runs it
      const want = names.startsWith('{') ? names.slice(1, -1).split(',').map(n => n.trim().split(/\s+as\s+/)[0]).filter(Boolean) : ['default'];
      for (const n of want) assert.ok(n in mod, `${f} imports ${n} from ${dep}, which doesn't export it`);
    }
  }
});

// ---------- browser pass ----------
const SIZES = [[390, 844], [1280, 800]];
const hasBrowser = spawnSync('agent-browser', ['--version'], { stdio: 'ignore' }).status === 0;

test('the app starts in every theme at phone and desktop size, with no page errors and nothing wider than the screen',
  { skip: !hasBrowser && 'agent-browser is not installed, so the browser pass is skipped (npm i -g agent-browser && agent-browser install)', timeout: 120_000 }, async t => {
  assert.ok(themes.length >= 2 && themes.includes('dark'), `couldn't read the theme keys from THEMES in app.js (got ${themes})`);
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-smoke-')); // never ~/.claude/hub
  const day = n => new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-CA'); // Coming up shows on the Threads screen in every theme
  fs.writeFileSync(path.join(state, 'upcoming.json'), JSON.stringify([[-2, 'Reply to the bounced IKEA email about the delivery date for the wardrobe order'], [1, 'Finish the Amazon application'], [11, 'Take the Snowflake coding test'], [20, 'Renew the domain']]
    .map(([n, action], i) => ({ id: `t${i}`, action, due: day(n), repo: null, project: null, from: 'smoke', night: day(0), done: false, remindedAt: [] }))));
  let log = '';
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HUB_PORT: String(port), HUB_STATE: state }, stdio: ['ignore', 'pipe', 'pipe'] });
  hub.stdout.on('data', d => log += d); hub.stderr.on('data', d => log += d);
  const session = `hub-smoke-${process.pid}`;
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 30_000 });
    const out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out || (!Array.isArray(out) && !out.success)) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out;
  };
  t.after(() => { spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); hub.kill(); fs.rmSync(state, { recursive: true, force: true }); });

  const base = `http://127.0.0.1:${port}/`;
  for (let i = 0; ; i++) { // wait for the hub to answer
    if (await fetch(base).then(r => r.ok, () => false)) break;
    if (i > 100 || hub.exitCode !== null) assert.fail(`the throwaway hub didn't start on port ${port}:\n${log}`);
    await new Promise(r => setTimeout(r, 100));
  }
  const self = (await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self)?.id;
  const screens = ['#/', '#/threads', '#/projects', `#/d/${encodeURIComponent(self)}/night`, `#/d/${encodeURIComponent(self)}/files`, '#/settings', '#/memory'];
  // page errors since the last look (and forget them, so each check only sees its own)
  const errors = () => ab('batch', 'errors', 'errors --clear')[0].result.errors.map(e => e.text.split('\n')[0]);
  // wait for the screen to draw (rendered children in #app, or the boot-failure screen), then measure
  const look = (hash, ms) => ab('eval', `(async () => {
    ${hash ? `location.hash = ${JSON.stringify(hash)};` : ''}
    const app = () => document.getElementById('app'), t0 = Date.now();
    while (Date.now() - t0 < ${ms} && !document.getElementById('boot-fail') && !(window.hubStarted && app()?.children.length)) await new Promise(r => setTimeout(r, 50));
    await new Promise(r => setTimeout(r, 300)); // data that arrives just after the first paint
    return { started: !!window.hubStarted, failed: document.getElementById('boot-fail')?.innerText.replace(/\\s+/g, ' ').slice(0, 200) ?? null,
      kids: app()?.children.length ?? 0, wide: document.documentElement.scrollWidth, screen: innerWidth };
  })()`).data.result;

  const failures = [];
  ab('open', base);
  sizes: for (const [w, h] of SIZES) {
    ab('set', 'viewport', String(w), String(h));
    for (const theme of themes) {
      ab('eval', `localStorage.setItem('hub.theme', ${JSON.stringify(theme)}); location.hash = '#/'; 1`);
      errors();
      ab('reload');
      for (const [i, hash] of screens.entries()) {
        const where = `${theme} theme at ${w}x${h} on ${hash}`, r = look(i ? hash : null, i ? 3000 : 5000), errs = errors(), bad = [];
        if (errs.length) bad.push(`page errors: ${errs.join(' | ')}`);
        if (r.failed) bad.push(`the boot-failure screen is showing: "${r.failed}"`);
        else if (!r.started) bad.push('app.js never finished starting (window.hubStarted unset)');
        else if (!r.kids) bad.push('the screen is empty (#app has no children)');
        if (r.wide > r.screen) bad.push(`the page is ${r.wide}px wide on a ${r.screen}px screen`);
        if (hash === '#/settings' && r.started) { // one swatch per theme in the Theme list, each read from app.css (empty --sw-bg means its tokens weren't found)
          const s = ab('eval', `[...document.querySelectorAll('[aria-label="Theme"] .row > .swatch:not(.pair)')].map(e => e.style.getPropertyValue('--sw-bg'))`).data.result;
          if (s.length !== themes.length) bad.push(`Settings shows ${s.length} theme swatches for ${themes.length} themes`);
          else if (s.some(v => !v)) bad.push(`a theme swatch has no colours (${s.map((v, i) => `${themes[i]}: ${v || 'none'}`).join(', ')})`);
        }
        if (bad.length) failures.push(`${where}: ${bad.join('; ')}`);
        if (!r.started) { // it can't start here, so the other screens would only repeat this
          if (theme === themes[0] && w === SIZES[0][0]) { failures.push('(stopped early: the app doesn\'t start at all)'); break sizes; }
          break;
        }
      }
    }
  }

  // the 5-6 s polls don't rebuild an unchanged list: that threw away keyboard focus (and a tap in progress) every few seconds
  for (const hash of ['#/threads', '#/']) {
    look(hash, 3000);
    const kept = ab('eval', `(async () => {
      const el = document.querySelector('#app main .group:not(.foryou) :is(a, button), #app main .empty button');
      if (!el) return 'nothing to focus';
      el.focus(); await new Promise(r => setTimeout(r, 6500)); // past one poll on both screens
      return document.activeElement === el && document.contains(el) ? 'kept' : 'lost';
    })()`).data.result;
    if (kept !== 'kept') failures.push(`${hash}: keyboard focus on a row was ${kept === 'lost' ? 'lost when the screen polled' : kept}`);
  }

  // a thread that's gone says so, not "Retrying…" forever (an HTTP error ends an EventSource for good; the screen retries itself)
  look(`#/d/${encodeURIComponent(self)}/t/no-such-thread`, 3000);
  const gone = ab('eval', `(async () => { const b = () => document.querySelector('.band')?.innerText ?? '';
    for (let i = 0; i < 40 && !/archived/.test(b()); i++) await new Promise(r => setTimeout(r, 100)); return b(); })()`).data.result;
  if (!/archived or deleted/.test(gone)) failures.push(`a missing thread shows "${gone}" instead of saying it was archived or deleted`);
  const goneUi = ab('eval', `({ composer: !!document.querySelector('form.composer')?.checkVisibility(), back: document.querySelector('.band a')?.getAttribute('href') ?? null })`).data.result;
  if (goneUi.composer) failures.push('a missing thread still shows the message box');
  if (goneUi.back !== '#/threads') failures.push(`a missing thread has no "Back to threads" link in the band (got ${goneUi.back})`);

  // Match this device: the theme follows the system's light/dark mode at first paint and live, theme-color included
  ab('set', 'viewport', '390', '844');
  const shown = () => ab('eval', `({ key: themeKey(), meta: document.querySelector('meta[name="theme-color"]').content,
    top: (TOPS[themeKey()] ?? ['#0b0b0c'])[0], icon: document.querySelector('link[rel="icon"]').href, kids: document.getElementById('app')?.children.length ?? 0 })`).data.result;
  const expect = (where, want) => {
    const r = shown(), errs = errors();
    if (r.key !== want) failures.push(`Match this device ${where}: showing ${r.key}, wanted ${want}`);
    if (r.meta !== r.top) failures.push(`Match this device ${where}: theme-color is ${r.meta}, the page top is ${r.top}`);
    if (!r.kids) failures.push(`Match this device ${where}: the screen is empty`);
    if (errs.length) failures.push(`Match this device ${where}: page errors: ${errs.join(' | ')}`);
    return r;
  };
  for (const [scheme, stored, want] of [['light', null, 'light'], ['dark', null, 'dark'], ['light', ['sumi', 'sumi-dark'], 'sumi'], ['dark', ['sumi', 'sumi-dark'], 'sumi-dark']]) {
    ab('set', 'media', scheme);
    ab('eval', `['hub.theme', 'hub.themeLight', 'hub.themeDark'].forEach(k => localStorage.removeItem(k));
      ${stored ? `localStorage.setItem('hub.theme', 'auto'); localStorage.setItem('hub.themeLight', '${stored[0]}'); localStorage.setItem('hub.themeDark', '${stored[1]}');` : ''}
      location.hash = '#/settings'; 1`);
    ab('reload'); look(null, 5000);
    const where = `in ${scheme} mode${stored ? ` with ${stored}` : ' on a new device'}`, before = expect(where, want);
    if (!stored) continue;
    const other = scheme === 'light' ? 'dark' : 'light'; // flip the system without reloading
    ab('set', 'media', other); ab('wait', '300');
    const after = expect(`${where}, switched live to ${other} mode`, stored[other === 'light' ? 0 : 1]);
    if (after.icon === before.icon) failures.push(`Match this device ${where}: the tab icon didn't change on the live switch`);
  }
  assert.equal(failures.length, 0, `The app is broken:\n${failures.join('\n')}`);
});
