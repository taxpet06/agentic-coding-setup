// node --test hub/perf.test.mjs : no theme stutters. For every theme at phone size, with the CPU slowed 4x like a mid-range phone
// and motion forced to full, it opens and closes the Sections menu (the bubbles) and records the longest gap between frames.
// Needs agent-browser (skipped, with a note, where it isn't installed). npm test runs it on its own, after the other files, so they
// don't share the CPU with it. Opening a thread and coming back was measured too, but took the run to 89 s; the menu alone is ~50 s.
// Headless Chrome draws without a GPU, so this sees main-thread stalls (script, style, layout), not a phone GPU choking on blur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';

const app = fs.readFileSync(path.join(import.meta.dirname, 'public/app.js'), 'utf8');
const themes = [...app.match(/const THEMES = \{([\s\S]*?)\};/)[1].matchAll(/(?:^|,)\s*'?([\w-]+)'?:\s*\[/g)].map(m => m[1]); // as smoke.test.mjs reads them
const hasBrowser = spawnSync('agent-browser', ['--version'], { stdio: 'ignore' }).status === 0;

// The longest frame gap a theme may have (median of 3 runs), at 4x CPU slowdown. Measured 2026-12-19 on dell-wsl, longest gap in ms:
// dark 17, light 17, aero 17, dorfic 33, dorfic-dark 17, sumi 17, sumi-dark 17, orrery 17, riso 17, borealis 17, borealis-day 17 (2026-12-21) (one frame is 17).
// 1.5x the worst (33) is 50: three frames in a row may go missing, four fail.
const BUDGET_MS = 50;

test('every theme opens and closes the menu without a long stutter, on a 4x slower CPU',
  { skip: !hasBrowser && 'agent-browser is not installed, so the stutter check is skipped (npm i -g agent-browser && agent-browser install)', timeout: 120_000 }, async t => {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-perf-')); // never ~/.claude/hub
  const hub = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env: { ...process.env, HUB_PORT: String(port), HUB_STATE: state }, stdio: 'ignore' });
  const session = `hub-perf-${process.pid}`;
  const ab = (...args) => {
    const r = spawnSync('agent-browser', ['--session', session, '--json', ...args], { encoding: 'utf8', timeout: 60_000 });
    const out = JSON.parse(r.stdout.trim().split('\n').at(-1) || 'null');
    if (!out?.success) throw new Error(`agent-browser ${args[0]} failed: ${out?.error ?? r.stderr}`);
    return out.data;
  };
  let ws;
  t.after(() => { ws?.close(); spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); hub.kill(); fs.rmSync(state, { recursive: true, force: true }); });

  const base = `http://127.0.0.1:${port}/`;
  for (let i = 0; !(await fetch(base).then(r => r.ok, () => false)); i++) {
    if (i > 100 || hub.exitCode !== null) assert.fail(`the throwaway hub didn't start on port ${port}`);
    await new Promise(r => setTimeout(r, 100));
  }
  ab('set', 'viewport', '390', '844');
  ab('open', base);
  ab('eval', `(async () => { while (!window.hubStarted) await new Promise(r => setTimeout(r, 50)); })()`);

  // 4x CPU slowdown over the browser's DevTools socket; it holds only while the socket stays open, so it stays open to the end
  let throttled = false;
  try {
    ws = new WebSocket(ab('get', 'cdp-url').cdpUrl);
    let id = 0; const wait = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); wait.get(m.id)?.(m); wait.delete(m.id); };
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
    const cdp = (method, params = {}, sessionId) => new Promise(ok => { wait.set(++id, ok); ws.send(JSON.stringify({ id, method, params, sessionId })); });
    const page = (await cdp('Target.getTargets')).result.targetInfos.find(x => x.type === 'page' && x.url.startsWith(base));
    const { sessionId } = (await cdp('Target.attachToTarget', { targetId: page.targetId, flatten: true })).result;
    throttled = !(await cdp('Emulation.setCPUThrottlingRate', { rate: 4 }, sessionId)).error;
  } catch {}
  if (!throttled) t.diagnostic('could not slow the CPU through DevTools, so this ran at full speed');

  const run = () => ab('eval', `(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const until = async (f, what) => { const s = performance.now(); while (!f()) { if (performance.now() - s > 8000) throw new Error('timed out waiting for ' + what); await sleep(16); } };
    const gaps = [], tasks = []; let prev = 0, on = true;
    const tick = now => { if (prev) gaps.push(now - prev); prev = now; if (on) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    const po = new PerformanceObserver(l => tasks.push(...l.getEntries().map(e => e.duration))); po.observe({ type: 'longtask' });
    [...document.querySelectorAll('.logo-btn')].find(b => b.offsetParent).click();
    await until(() => document.querySelector('.orbit.on'), 'the menu to open'); await sleep(800); // the bubbles spring out and settle
    document.querySelector('.orbit-core').click(); await until(() => !document.querySelector('.orbit'), 'the menu to close'); await sleep(100);
    on = false; po.disconnect();
    const max = a => Math.round(Math.max(0, ...a));
    return { gap: max(gaps), dropped: gaps.filter(g => g > 50).length, longTasks: tasks.length, longest: max(tasks) };
  })()`).result;

  const med = a => [...a].sort((x, y) => x - y)[a.length >> 1];
  const rows = [], failures = [];
  ab('eval', `localStorage.setItem('hub.motion', 'full'); document.documentElement.dataset.motion = 'full'; 1`); // the animations really play
  for (const theme of themes) {
    ab('eval', `localStorage.setItem('hub.theme', ${JSON.stringify(theme)}); hubTheme(${JSON.stringify(theme)}); 1`);
    run(); // warm-up: the first paint of this theme's layers
    const runs = [run(), run(), run()], r = { theme };
    for (const k of Object.keys(runs[0])) r[k] = med(runs.map(x => x[k]));
    rows.push(r);
    t.diagnostic(`perf ${JSON.stringify(r)}`);
    if (r.gap > BUDGET_MS) failures.push(`${theme}: a ${r.gap} ms frame gap opening and closing the menu, over the ${BUDGET_MS} ms budget`);
  }
  const errs = ab('errors').errors.map(e => e.text.split('\n')[0]);
  assert.equal(errs.length, 0, `page errors during the stutter check: ${errs.join(' | ')}`);
  assert.equal(failures.length, 0, `A theme stutters${throttled ? ' (CPU slowed 4x)' : ''}:\n${failures.join('\n')}`);
});
