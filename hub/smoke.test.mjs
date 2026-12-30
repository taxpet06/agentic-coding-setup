// node --test hub/smoke.test.mjs : the app still starts. Cheap file checks always run; the browser pass opens a throwaway hub
// in every theme at phone and desktop size and needs agent-browser (skipped, with a note, where it isn't installed)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import vm from 'node:vm';
import { spawn, spawnSync, execFile } from 'node:child_process';
import { stopAndRemove } from './testhub.mjs';

const PUBLIC = path.join(import.meta.dirname, 'public');
const read = f => fs.readFileSync(path.join(PUBLIC, f), 'utf8');
const html = read('index.html');

test('every file index.html links to exists', () => {
  const refs = [...html.matchAll(/\b(?:src|href)="([^"#:$]+)"/g)].map(m => m[1]);
  assert.ok(refs.includes('app.js') && refs.includes('app.css'), 'index.html should load app.js and app.css');
  for (const r of refs) assert.ok(fs.existsSync(path.join(PUBLIC, r)), `index.html links to ${r}, which isn't in hub/public`);
});

const themes = [...read('status.js').match(/const THEMES = \{([\s\S]*?)\};/)[1].matchAll(/(?:^|,)\s*'?([\w-]+)'?:\s*\[/g)].map(m => m[1]);

test('every theme was added fully: a THEMES row in status.js, a TOPS entry in index.html, its picture’s colours in app.css, its own file, and that file in sw.js', () => {
  const tops = new Function(`${html.match(/const TOPS = \{[^\n]*\};/)[0]} return TOPS;`)(), css = read('app.css');
  const files = Object.fromEntries(fs.readdirSync(path.join(PUBLIC, 'themes')).map(f => [f.replace('.css', ''), read(`themes/${f}`)]));
  assert.ok(themes.length >= 2 && themes.includes('dark'), `couldn't read the theme keys from THEMES in status.js (got ${themes})`);
  for (const k of themes.filter(k => k !== 'dark')) { // dark is the plain :root, with no data-theme and the default top colour
    assert.ok(tops[k], `theme ${k} has no TOPS entry in index.html (its top-edge colour)`);
    const [t, shade] = k.split('-'), sel = `:root[data-theme="${t}"]${shade ? `[data-shade="${shade}"]` : ''} {`; // a "-dark" key is a shade, as hubTheme sets it
    const at = css.indexOf(sel), few = css.slice(at, css.indexOf('}', at));
    assert.ok(at >= 0 && ['--bg:', '--panel:', '--accent:'].every(v => few.includes(v)), `theme ${k} has no ${sel} line in app.css with --bg, --panel, --accent and --logo-* (its picture in Settings)`);
    if (k !== 'light') assert.ok(files[t]?.includes(sel), `theme ${k} has no ${sel} block in themes/${t}.css (the rest of its tokens)`);
  }
  assert.deepEqual(read('sw.js').match(/^const FILES = (\[.*\]);/m)[1].match(/themes\/[\w-]+(?=\.css)/g).sort(), Object.keys(files).map(t => `themes/${t}`).sort(), 'FILES in sw.js lists exactly the files in public/themes');
  // one theme a file, and none of the picture's colours twice: a second copy in the theme's file would win over the one Settings shows
  for (const [t, src] of Object.entries(files)) {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.deepEqual([...new Set(code.match(/data-theme="[^"]*"/g))], [`data-theme="${t}"`], `themes/${t}.css is about its own theme only`);
    assert.doesNotMatch(code, new RegExp(`(^|\\{ )${`:root[data-theme="${t}"]`.replace(/[[\]]/g, '\\$&')}(\\[data-shade="\\w+"\\])? \\{[^}]*--(bg|panel|accent|logo-[a-z]+):`, 'm'), `themes/${t}.css sets --bg, --panel, --accent or a --logo-*: they belong in app.css only`);
  }
  const names = Object.values({ app: css, ...files }).flatMap(s => [...s.matchAll(/@keyframes ([\w-]+)/g)].map(m => m[1]));
  assert.equal(new Set(names).size, names.length, 'no two @keyframes share a name: files of themes shown earlier stay loaded, so the wrong one could play');
  for (const [f, s] of Object.entries({ 'app.css': css, ...files })) assert.doesNotMatch(s, /^(<{7}|={7}|>{7})/m, `${f} has a leftover merge line: the browser throws away the rule after it (Borealis lost its colours this way)`);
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
  const inline = [...html.matchAll(/<script(?: data-href="[^"]*")?>([\s\S]*?)<\/script>/g)].map((m, i) => [`index.html inline script ${i + 1}`, m[1]]);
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
const SESSIONS = 4; // browsers opened at the same time, sharing out the themes
// Time limit: grows with the themes, so a new one never makes a healthy run time out. Measured 2026-12-22 on dell-wsl (14 cores, beside
// the other test files): the once-only checks and start-up ~25 s, each theme ~1.7 s. Room for a machine twice as slow, or one whose
// few cores make the sessions take turns (~4.5 s a theme). A hung browser ends sooner: each call has its own 30 s limit.
const LIMIT_MS = 90_000 + 6_000 * themes.length;
let checked = 0; // theme x size x screen combinations looked at
after(() => { if (hasBrowser) console.log(`smoke: ${themes.length} themes, ${checked} screens in ${Math.round(performance.now() / 1000)} s`); });

test('the app starts in every theme at phone and desktop size, with no page errors and nothing wider than the screen',
  { skip: !hasBrowser && 'agent-browser is not installed, so the browser pass is skipped (npm i -g agent-browser && agent-browser install)', timeout: LIMIT_MS }, async t => {
  assert.ok(themes.length >= 2 && themes.includes('dark'), `couldn't read the theme keys from THEMES in status.js (got ${themes})`);
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-smoke-')); // never ~/.claude/hub
  const day = n => new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-CA'); // Coming up shows on the Threads screen in every theme
  fs.writeFileSync(path.join(state, 'upcoming.json'), JSON.stringify([[-2, 'Reply to the bounced IKEA email about the delivery date for the wardrobe order'], [1, 'Finish the Amazon application'], [11, 'Take the Snowflake coding test'], [20, 'Renew the domain'],
    ...['Acme’s software internship in Leeds, which needs a cover letter', 'Globex', 'Initech', 'Hooli'].map((x, i) => [12 + i, `Apply to ${x}`])]
    .map(([n, action], i) => ({ id: `t${i}`, action, due: day(n), repo: null, project: null, from: 'smoke', night: day(0), done: false, remindedAt: [], ...(i === 3 && { settledBy: 'Check every project', settledAt: Date.now(), settledWhy: 'The registrar’s page in the garden project says it renews by itself' }) }))));
  let log = '';
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HUB_PORT: String(port), HUB_STATE: state }, stdio: ['ignore', 'pipe', 'pipe'] });
  hub.stdout.on('data', d => log += d); hub.stderr.on('data', d => log += d);
  // one browser session: its own browser, localStorage and error list. Async, so sessions run side by side; t.signal ends them all when the time limit hits
  const sessions = Array.from({ length: SESSIONS }, (_, i) => `hub-smoke-${process.pid}-${i}`);
  const browser = session => (...args) => new Promise((ok, no) => {
    execFile('agent-browser', ['--session', session, '--json', ...args], { timeout: 30_000, signal: t.signal }, (e, stdout, stderr) => {
      let out = null; try { out = JSON.parse(stdout.trim().split('\n').at(-1) || 'null'); } catch {}
      if (!out || (!Array.isArray(out) && !out.success)) return no(new Error(`agent-browser ${args[0]} failed: ${out?.error ?? (e?.killed ? 'no answer in 30 s' : stderr || e?.message)}`));
      ok(out);
    });
  });
  // a frozen browser's helper is still busy with the stuck call when the first close gives up (~30 s), so close once more then
  const close = (s, again) => new Promise(ok => execFile('agent-browser', ['--session', s, 'close'], { timeout: 60_000 }, e => ok(e && again ? close(s) : null)));
  t.after(async () => {
    await Promise.all(sessions.map(s => close(s, true)));
    await stopAndRemove(state, hub);
  });

  const base = `http://127.0.0.1:${port}/`;
  for (let i = 0; ; i++) { // wait for the hub to answer
    if (await fetch(base).then(r => r.ok, () => false)) break;
    if (i > 100 || hub.exitCode !== null) assert.fail(`the throwaway hub didn't start on port ${port}:\n${log}`);
    await new Promise(r => setTimeout(r, 100));
  }
  const self = (await fetch(`${base}api/devices`).then(r => r.json())).find(d => d.self)?.id;
  const screens = ['#/', '#/threads', '#/projects', '#/learn', `#/d/${encodeURIComponent(self)}/night`, `#/d/${encodeURIComponent(self)}/files`, '#/settings', '#/memory'];
  // page errors since the last look (and forget them, so each check only sees its own)
  const errors = async ab => (await ab('batch', 'errors', 'errors --clear'))[0].result.errors.map(e => e.text.split('\n')[0]);
  // wait for the screen to draw (rendered children in #app, or the boot-failure screen), then measure. A new hash first has to replace what
  // #app shows: screens swap inside a cross-fade, which a busy machine starts late, and measuring early would check the previous screen again
  const look = async (ab, hash, ms) => (await ab('eval', `(async () => {
    const app = () => document.getElementById('app'), t0 = Date.now(), to = ${JSON.stringify(hash)}, old = to && location.hash !== to ? app()?.firstElementChild : null;
    const stuck = () => !!old && app()?.firstElementChild === old;
    if (to) location.hash = to;
    while (Date.now() - t0 < ${ms} && !document.getElementById('boot-fail') && (stuck() || !(window.hubStarted && app()?.children.length))) await new Promise(r => setTimeout(r, 50));
    await new Promise(r => setTimeout(r, 300)); // data that arrives just after the first paint
    return { started: !!window.hubStarted, stuck: stuck(), failed: document.getElementById('boot-fail')?.innerText.replace(/\\s+/g, ' ').slice(0, 200) ?? null,
      kids: app()?.children.length ?? 0, wide: document.documentElement.scrollWidth, screen: innerWidth };
  })()`)).data.result;

  const failures = [];
  const jobs = SIZES.flatMap(([w, h]) => themes.map(theme => ({ theme, w, h })));
  const work = async (ab, at) => { // each session takes the next theme and size until none are left; at.where is for a call that fails
    await ab('open', base);
    for (let job; (job = jobs.shift());) {
      const { theme, w, h } = job, first = theme === themes[0] && w === SIZES[0][0];
      at.where = `${theme} theme at ${w}x${h}, starting: `;
      await ab('set', 'viewport', String(w), String(h));
      await ab('eval', `localStorage.setItem('hub.theme', ${JSON.stringify(theme)}); location.hash = '#/'; 1`);
      await errors(ab);
      await ab('reload');
      for (const [i, hash] of screens.entries()) {
        const where = `${theme} theme at ${w}x${h} on ${hash}`; at.where = `${where}: `;
        const r = await look(ab, i ? hash : null, i ? 3000 : 5000), errs = await errors(ab), bad = [];
        checked++;
        if (errs.length) bad.push(`page errors: ${errs.join(' | ')}`);
        if (r.failed) bad.push(`the boot-failure screen is showing: "${r.failed}"`);
        else if (!r.started) bad.push('app.js never finished starting (window.hubStarted unset)');
        else if (r.stuck) bad.push('the screen never opened (#app still shows the one before it)');
        else if (!r.kids) bad.push('the screen is empty (#app has no children)');
        if (r.wide > r.screen) bad.push(`the page is ${r.wide}px wide on a ${r.screen}px screen`);
        if (hash === '#/settings' && r.started) { // one swatch per theme in the Theme list, each read from app.css (empty --sw-bg means its tokens weren't found)
          const s = (await ab('eval', `[...document.querySelectorAll('[aria-label="Theme"] .row > .swatch:not(.pair)')].map(e => e.style.getPropertyValue('--sw-bg'))`)).data.result;
          if (s.length !== themes.length) bad.push(`Settings shows ${s.length} theme swatches for ${themes.length} themes`);
          else if (s.some(v => !v)) bad.push(`a theme swatch has no colours (${s.map((v, i) => `${themes[i]}: ${v || 'none'}`).join(', ')})`);
        }
        if (bad.length) failures.push(`${where}: ${bad.join('; ')}`);
        if (!r.started) { // it can't start here, so the other screens would only repeat this
          if (first) { failures.push('(stopped early: the app doesn\'t start at all)'); jobs.length = 0; }
          break;
        }
      }
    }
  };
  const tabs = sessions.map(browser);
  // a session that breaks empties the list, so the others stop after the theme they're on; all have stopped before the error is thrown
  const ended = await Promise.allSettled(tabs.map(ab => { const at = { where: '' }; return work(ab, at).catch(e => { jobs.length = 0; throw new Error(at.where + e.message); }); }));
  for (const e of ended) if (e.status === 'rejected') throw new Error(`${e.reason.message}${failures.length ? `\nFound before that:\n${failures.join('\n')}` : ''}`);
  if (!failures.length) assert.equal(checked, themes.length * SIZES.length * screens.length, 'some theme, size and screen combinations were never checked');

  // everything below is checked once, in the first session
  const ab = tabs[0];
  await ab('set', 'viewport', '1280', '800');

  // the 5-6 s polls don't rebuild an unchanged list: that threw away keyboard focus (and a tap in progress) every few seconds
  for (const hash of ['#/threads', '#/']) {
    await look(ab, hash, 3000);
    const kept = (await ab('eval', `(async () => {
      const el = document.querySelector('#app main .group:not(.foryou) :is(a, button), #app main .empty button');
      if (!el) return 'nothing to focus';
      el.focus(); await new Promise(r => setTimeout(r, 6500)); // past one poll on both screens
      return document.activeElement === el && document.contains(el) ? 'kept' : 'lost';
    })()`)).data.result;
    if (kept !== 'kept') failures.push(`${hash}: keyboard focus on a row was ${kept === 'lost' ? 'lost when the screen polled' : kept}`);
  }

  // a thread that's gone says so, not "Retrying…" forever (an HTTP error ends an EventSource for good; the screen retries itself)
  await look(ab, `#/d/${encodeURIComponent(self)}/t/no-such-thread`, 3000);
  const gone = (await ab('eval', `(async () => { const b = () => document.querySelector('.band')?.innerText ?? '';
    for (let i = 0; i < 40 && !/archived/.test(b()); i++) await new Promise(r => setTimeout(r, 100)); return b(); })()`)).data.result;
  if (!/archived or deleted/.test(gone)) failures.push(`a missing thread shows "${gone}" instead of saying it was archived or deleted`);
  const goneUi = (await ab('eval', `({ composer: !!document.querySelector('form.composer')?.checkVisibility(), back: document.querySelector('.band a')?.getAttribute('href') ?? null })`)).data.result;
  if (goneUi.composer) failures.push('a missing thread still shows the message box');
  if (goneUi.back !== '#/threads') failures.push(`a missing thread has no "Back to threads" link in the band (got ${goneUi.back})`);

  // Match this device: the theme follows the system's light/dark mode at first paint and live, theme-color included
  await ab('set', 'viewport', '390', '844');
  const shown = async () => (await ab('eval', `({ key: themeKey(), meta: document.querySelector('meta[name="theme-color"]').content,
    top: (TOPS[themeKey()] ?? ['#0b0b0c'])[0], icon: document.querySelector('link[rel="icon"]').href, kids: document.getElementById('app')?.children.length ?? 0 })`)).data.result;
  const expect = async (where, want) => {
    const r = await shown(), errs = await errors(ab);
    if (r.key !== want) failures.push(`Match this device ${where}: showing ${r.key}, wanted ${want}`);
    if (r.meta !== r.top) failures.push(`Match this device ${where}: theme-color is ${r.meta}, the page top is ${r.top}`);
    if (!r.kids) failures.push(`Match this device ${where}: the screen is empty`);
    if (errs.length) failures.push(`Match this device ${where}: page errors: ${errs.join(' | ')}`);
    return r;
  };
  for (const [scheme, stored, want] of [['light', null, 'light'], ['dark', null, 'dark'], ['light', ['sumi', 'sumi-dark'], 'sumi'], ['dark', ['sumi', 'sumi-dark'], 'sumi-dark']]) {
    await ab('set', 'media', scheme);
    await ab('eval', `['hub.theme', 'hub.themeLight', 'hub.themeDark'].forEach(k => localStorage.removeItem(k));
      ${stored ? `localStorage.setItem('hub.theme', 'auto'); localStorage.setItem('hub.themeLight', '${stored[0]}'); localStorage.setItem('hub.themeDark', '${stored[1]}');` : ''}
      location.hash = '#/settings'; 1`);
    await ab('reload'); await look(ab, null, 5000);
    const where = `in ${scheme} mode${stored ? ` with ${stored}` : ' on a new device'}`, before = await expect(where, want);
    if (!stored) continue;
    const other = scheme === 'light' ? 'dark' : 'light'; // flip the system without reloading
    await ab('set', 'media', other); await ab('wait', '300');
    const after = await expect(`${where}, switched live to ${other} mode`, stored[other === 'light' ? 0 : 1]);
    if (after.icon === before.icon) failures.push(`Match this device ${where}: the tab icon didn't change on the live switch`);
  }
  assert.equal(failures.length, 0, `The app is broken:\n${failures.join('\n')}`);
});
