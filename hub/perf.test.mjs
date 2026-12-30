// node --test hub/perf.test.mjs : no theme stutters. For every theme at phone size, with the CPU slowed 4x like a mid-range phone
// and motion forced to full, it opens and closes the Sections menu (the bubbles) and records the longest gap between frames.
// Needs agent-browser (skipped, with a note, where it isn't installed). npm test runs it on its own, after the other files, so they
// don't share the CPU with it. Opening a thread and coming back was measured too, but nearly doubled the run; the menu alone is ~46 s for 16 themes.
// Headless Chrome draws without a GPU, so this sees main-thread stalls (script, style, layout), not a phone GPU choking on blur.
// So it also checks the cause of iPhone lag directly (DESIGN.md, Motion, now enforced here): in each theme's first pass it drags a
// bubble ~120 px and lets go, and fails when JS set a scale, filter, backdrop-filter or box-shadow on one element more than 3 times.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { stopAndRemove } from './testhub.mjs';

const status = fs.readFileSync(path.join(import.meta.dirname, 'public/status.js'), 'utf8');
const themes = [...status.match(/const THEMES = \{([\s\S]*?)\};/)[1].matchAll(/(?:^|,)\s*'?([\w-]+)'?:\s*\[/g)].map(m => m[1]); // as smoke.test.mjs reads them
const hasBrowser = spawnSync('agent-browser', ['--version'], { stdio: 'ignore' }).status === 0;

// One measured run per theme; only one over the budget is measured twice more, and the median of the three counts. What that trades
// away: a theme that stutters only sometimes can pass on one lucky run, where the median of three always used to decide.
// The longest frame gap a theme may have, at 4x CPU slowdown. Measured 2026-12-19 on dell-wsl, longest gap in ms:
// dark 17, light 17, aero 17, dorfic 33, dorfic-dark 17, sumi 17, sumi-dark 17, orrery 17, riso 17, borealis 17, borealis-day 17 (2026-12-21), banknote 17, banknote-dark 33 (2026-12-22), kintsugi 17, kintsugi-dark 17 (2026-12-23) (one frame is 17).
// 1.5x the worst (33) is 50: three frames in a row may go missing, four fail.
const BUDGET_MS = 50;
// How many times JS may set a scale, filter, backdrop-filter or box-shadow on one element in one open-drag-close (a one-off is fine).
const SCALE_LIMIT = 3;
// Time limit: grows with the themes. Measured 2026-12-22 on dell-wsl: ~3 s a theme, ~5.5 s when it has to be measured three times.
// Room for a machine twice as slow where every theme needs that. A hung browser ends sooner: each call has its own 60 s limit.
const LIMIT_MS = 60_000 + 11_000 * themes.length;
after(() => { if (hasBrowser) console.log(`perf: ${themes.length} themes in ${Math.round(performance.now() / 1000)} s`); });

test('every theme opens and closes the menu without a long stutter, on a 4x slower CPU',
  { skip: !hasBrowser && 'agent-browser is not installed, so the stutter check is skipped (npm i -g agent-browser && agent-browser install)', timeout: LIMIT_MS }, async t => {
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
  t.after(async () => { ws?.close(); spawnSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore', timeout: 15_000 }); await stopAndRemove(state, hub); });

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

  // drag: also watch every inline style change (DESIGN.md, Motion) and drag a bubble ~120 px and let go mid-way. A scale, filter,
  // backdrop-filter or box-shadow set from JS on the same element more than SCALE_LIMIT times is a per-frame change: iPhone Safari
  // redraws that layer every frame (lag, blurry icons) while Chrome here hides it. Moving (translate) never counts.
  const run = (drag = false) => ab('eval', `(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms)), frame = () => new Promise(requestAnimationFrame), drag = ${drag};
    const until = async (f, what) => { const s = performance.now(); while (!f()) { if (performance.now() - s > 8000) throw new Error('timed out waiting for ' + what); await sleep(16); } };
    const gaps = [], tasks = []; let prev = 0, on = true, dragged = 0;
    const tick = now => { if (prev) gaps.push(now - prev); prev = now; if (on) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    const po = new PerformanceObserver(l => tasks.push(...l.getEntries().map(e => e.duration))); po.observe({ type: 'longtask' });
    const changes = new Map(), probe = document.createElement('div').style, off = x => Math.abs(parseFloat(x) / (String(x).endsWith('%') ? 100 : 1) - 1) > 0.001;
    const read = v => { probe.cssText = v || ''; let fns = []; return {
      scale: (probe.scale.split(/\\s+/).some(x => x !== 'none' && x && off(x)) || (fns = [...probe.transform.matchAll(/(scale\\w*|matrix(?:3d)?)\\(([^)]*)\\)/g)]).some(([, f, a]) => {
        const n = a.split(',').map(x => x.trim()); // a matrix's scale is the length of its axes; translate and rotate alone leave it at 1
        return f === 'matrix' ? off(Math.hypot(n[0], n[1])) || off(Math.hypot(n[2], n[3]))
          : f === 'matrix3d' ? off(Math.hypot(n[0], n[1], n[2])) || off(Math.hypot(n[4], n[5], n[6])) : n.some(off); })) && probe.scale + ' ' + fns.map(m => m[0]).join(' '), // the scale alone ('' when it's 1), so a move doesn't count
      filter: probe.filter, 'backdrop-filter': probe.backdropFilter || probe.webkitBackdropFilter, 'box-shadow': probe.boxShadow }; };
    const mo = drag && new MutationObserver(recs => {
      const by = new Map(); for (const r of recs) (by.get(r.target) ?? by.set(r.target, []).get(r.target)).push(r.oldValue);
      for (const [el, vals] of by) { vals.push(el.getAttribute('style')); // each record's old value, then where it ended up
        for (let i = 1; i < vals.length; i++) { if (vals[i] === vals[i - 1]) continue;
          const a = read(vals[i - 1]), b = read(vals[i]), c = changes.get(el) ?? changes.set(el, {}).get(el);
          for (const k in b) if (a[k] !== b[k] && (k !== 'scale' || b[k])) c[k] = (c[k] ?? 0) + 1; } }
    });
    mo && mo.observe(document, { subtree: true, attributes: true, attributeFilter: ['style'], attributeOldValue: true });
    [...document.querySelectorAll('.logo-btn')].find(b => b.offsetParent).click();
    await until(() => document.querySelector('.orbit.on'), 'the menu to open');
    if (drag) { // a real drag through the app's own handlers: down, ~120 px toward the middle over a few frames, let go
      await sleep(300);
      const a = document.querySelectorAll('.orbit-node')[2], r = a.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      const dx = (x < innerWidth / 2 ? 1 : -1) * 120, ev = (type, i) => a.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x + dx * i, clientY: y }));
      ev('pointerdown', 0);
      for (let i = 1; i <= 8; i++) { await frame(); ev('pointermove', i / 8); }
      await frame(); dragged = Math.round(Math.abs(a.getBoundingClientRect().left - r.left)); // proof the drag took
      ev('pointerup', 1); await sleep(500); // it springs back home
    } else await sleep(800); // the bubbles spring out and settle
    document.querySelector('.orbit-core').click(); await until(() => !document.querySelector('.orbit'), 'the menu to close'); await sleep(100);
    on = false; po.disconnect(); mo && mo.disconnect();
    const max = a => Math.round(Math.max(0, ...a)), name = el => el.tagName.toLowerCase() + [...el.classList].map(c => '.' + c).join('') + (el.textContent.trim() ? ' "' + el.textContent.trim().slice(0, 24) + '"' : '');
    const scaled = [...changes].flatMap(([el, c]) => Object.entries(c).filter(([, n]) => n > ${SCALE_LIMIT}).map(([k, n]) => ({ el: name(el), prop: k, n })));
    return { gap: max(gaps), dropped: gaps.filter(g => g > 50).length, longTasks: tasks.length, longest: max(tasks), scaled, dragged };
  })()`).result;

  const med = a => [...a].sort((x, y) => x - y)[a.length >> 1];
  const rows = [], failures = [];
  ab('eval', `localStorage.setItem('hub.motion', 'full'); document.documentElement.dataset.motion = 'full'; 1`); // the animations really play
  for (const theme of themes) {
    await new Promise(r => setImmediate(r)); t.signal.throwIfAborted(); // the browser calls block, so the time limit can only act here
    ab('eval', `localStorage.setItem('hub.theme', ${JSON.stringify(theme)}); hubLoad(${JSON.stringify(theme)}).then(ok => { if (!ok) throw new Error('its file did not load'); hubTheme(${JSON.stringify(theme)}); })`);
    const w = run(true); // warm-up (the first paint of this theme's layers), with the drag and the style watch
    if (w.dragged < 80) failures.push(`${theme}: dragging a bubble 120 px moved it only ${w.dragged} px, so the style watch saw no real drag`);
    for (const c of w.scaled)
      failures.push(`${theme}: <${c.el}> had its ${c.prop} changed from JavaScript ${c.n} times (more than ${SCALE_LIMIT}) while the menu opened, a bubble was dragged and the menu closed`);
    const runs = [run()], r = { theme };
    if (runs[0].gap > BUDGET_MS) runs.push(run(), run());
    for (const k of ['gap', 'dropped', 'longTasks', 'longest']) r[k] = med(runs.map(x => x[k]));
    r.dragged = w.dragged; r.runs = runs.length; rows.push(r);
    t.diagnostic(`perf ${JSON.stringify(r)}`);
    if (r.gap > BUDGET_MS) failures.push(`${theme}: a ${r.gap} ms frame gap opening and closing the menu, over the ${BUDGET_MS} ms budget`);
  }
  const errs = ab('errors').errors.map(e => e.text.split('\n')[0]);
  assert.equal(errs.length, 0, `page errors during the stutter check: ${errs.join(' | ')}`);
  assert.equal(failures.length, 0, `A theme stutters${throttled ? ' (CPU slowed 4x)' : ''}:\n${failures.join('\n')}` +
    (failures.some(f => f.includes('from JavaScript')) ? `\nGrow, shrink, blur and shadow with a CSS transition or animation; JavaScript only moves things (translate). See DESIGN.md, Motion.` : ''));
});
