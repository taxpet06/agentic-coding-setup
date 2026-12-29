import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { stopAndRemove } from './testhub.mjs';

test('machine status stream immediately reports a snapshot, forks, and archives', { timeout: 20_000 }, async t => {
  const state = await mkdtemp(path.join(tmpdir(), 'hub-status-test-'));
  const slot = net.createServer();
  slot.listen(0, '127.0.0.1');
  await once(slot, 'listening');
  const port = slot.address().port;
  await new Promise(resolve => slot.close(resolve));
  await mkdir(path.join(state, 'threads'));
  await writeFile(path.join(state, 'threads', 'fixture.json'), JSON.stringify({
    id: 'fixture', title: 'Status fixture', status: 'idle', provider: 'codex', turns: [],
    queue: [], sessions: {claude:null,codex:null}, createdAt: Date.now(), updatedAt: Date.now(),
  }));
  const stop = new AbortController();
  const child = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], {
    env: {...process.env, HUB_STATE: state, HUB_PORT: String(port)}, stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.resume();
  t.after(async () => {
    stop.abort();
    await stopAndRemove(state, child);
  });
  await new Promise((resolve, reject) => {
    child.stdout.on('data', data => { if (String(data).includes(`127.0.0.1:${port}`)) resolve(); });
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Test server exited: ${code}`)));
  });
  const base = `http://127.0.0.1:${port}/api/`;
  const response = await fetch(base + 'events', {signal:stop.signal});
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const reading = response => {
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let buffer = '';
    return async function next() {
      for (;;) {
        const boundary = buffer.indexOf('\n\n');
        if (boundary >= 0) {
          const message = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
          if (message.startsWith('data: ')) return JSON.parse(message.slice(6));
        } else {
          const chunk = await reader.read();
          assert.equal(chunk.done, false, 'status stream stays open');
          buffer += decoder.decode(chunk.value, {stream:true});
        }
      }
    }
  };
  const next = reading(response);
  // the app's stream: everything on connect, then only what changed; merged, it must equal the full list an older app gets
  const { mergeStatus } = await import('./public/status.js');
  const nextDelta = reading(await fetch(base + 'events?delta=1', {signal:stop.signal}));
  let merged = mergeStatus(undefined, await nextDelta());
  const bare = list => list.map(({ serverNow, ...t }) => t);
  async function same(full, changed, removed = []) {
    const ev = await nextDelta();
    assert.equal(ev.threads, undefined, 'no full list after the first');
    assert.deepEqual([ev.changed.map(t => t.id), ev.removed], [changed, removed]);
    merged = mergeStatus(merged, ev);
    assert.deepEqual(bare(merged), bare(full.threads));
    assert.ok(merged.every(t => t.serverNow >= ev.info.now - 1000), 'unchanged threads take the event clock');
  }
  const initial = await next();
  assert.deepEqual(initial.threads.map(t => t.id), ['fixture']);
  assert.equal(initial.info.running, 0);
  const forkResponse = await fetch(base + 'threads/fixture/fork', {method:'POST'});
  assert.equal(forkResponse.status, 201);
  const fork = await forkResponse.json();
  const created = await next();
  assert.equal(created.threads.length, 2, 'new thread appears without polling');
  assert.ok(created.threads.some(t => t.id === fork.id));
  await same(created, [fork.id]);
  const archived = await fetch(base + `threads/${fork.id}`, {method:'DELETE'});
  assert.equal(archived.status, 200);
  const left = await next();
  assert.deepEqual(left.threads.map(t => t.id), ['fixture'], 'archived thread disappears without polling');
  await same(left, [], [fork.id]);

  // summaries keep every field the app sorts and badges by
  const [sum] = await (await fetch(base + 'threads')).json();
  for (const k of ['id', 'title', 'status', 'provider', 'updatedAt', 'createdAt', 'queued', 'waiting']) assert.ok(k in sum, `summary has ${k}`);
  // rename: trimmed, not counted as activity, refused when empty, shown everywhere at once
  const json = body => ({ method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const renamed = await (await fetch(base + 'threads/fixture', json({ title: '  New   name ' }))).json();
  assert.equal(renamed.title, 'New name');
  assert.equal(renamed.updatedAt, sum.updatedAt, 'a rename is not activity');
  const named = await next();
  assert.equal(named.threads[0].title, 'New name');
  await same(named, ['fixture']);
  await fetch(base + 'threads/fixture/seen', { method: 'POST' });
  await same(await next(), ['fixture']);
  assert.equal((await fetch(base + 'threads/fixture', json({ title: '   ' }))).status, 400);
  const all = await (await fetch(base + 'all/threads')).json();
  assert.equal(all[0].title, 'New name'); assert.ok(all[0].device, 'every thread says which machine it is on');
});

test('a hub waiting for a taken port binds once it frees up and says so once, not once per failed try', { timeout: 30_000 }, async t => {
  const state = await mkdtemp(path.join(tmpdir(), 'hub-port-test-'));
  const blocker = net.createServer();
  blocker.listen(0, '127.0.0.1');
  await once(blocker, 'listening');
  const port = blocker.address().port;
  const child = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], {
    env: {...process.env, HUB_STATE: state, HUB_PORT: String(port)}, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  t.after(async () => {
    blocker.close();
    await stopAndRemove(state, child);
  });
  const until = async (f, ms) => { for (const end = Date.now() + ms; !f(); await new Promise(r => setTimeout(r, 100))) if (Date.now() > end) assert.fail(`timed out; hub said:\n${out}`); };
  await until(() => out.includes(`listen 127.0.0.1:${port} failed: EADDRINUSE`), 15_000);
  await new Promise(r => setTimeout(r, 2500)); // a few more failed tries
  await new Promise(r => blocker.close(r));
  const up = `hub agent on http://127.0.0.1:${port}`;
  await until(() => out.includes(up), 5000);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/version`)).status, 200);
  await new Promise(r => setTimeout(r, 1500));
  assert.equal(out.split(up).length - 1, 1, out);
  assert.doesNotMatch(out, /MaxListenersExceeded/);
});

test('a private copy of the hub (HUB_STATE set) never starts a night shift on schedule, and says why once', { timeout: 45_000 }, async t => {
  const state = await mkdtemp(path.join(tmpdir(), 'hub-night-copy-test-'));
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const clock = ms => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz }).format(ms);
  const now = Date.now();
  await writeFile(path.join(state, 'night.json'), JSON.stringify({ tasks: [], recurring: [],
    settings: { enabled: true, sleep: clock(now - 60_000), wake: clock(now + 3_600_000), tz, tzAuto: false, cap: 50, skip: [] } }));
  const child = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], {
    env: {...process.env, HUB_STATE: state, HUB_PORT: '0'}, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  t.after(async () => {
    await stopAndRemove(state, child);
  });
  const said = /night shift: not starting \S+ on schedule: this hub's state is .*private copy/;
  for (const end = Date.now() + 30_000; !said.test(out); await new Promise(r => setTimeout(r, 250))) if (Date.now() > end) assert.fail(`no reason logged; hub said:\n${out}`);
  const runs = await readdir(path.join(state, 'night'), { recursive: true }).catch(() => []);
  assert.deepEqual(runs.filter(f => f.endsWith('run.json')), [], 'no night run was created');
  assert.equal(out.match(/night shift: not starting/g).length, 1, 'said once');
  assert.doesNotMatch(out, /night shift \S+ started|stay awake/);
});

test('Report a problem with this screen types every fact under an empty first line, and at most 5 short errors', async () => {
  const { reportText } = await import('./public/status.js');
  const base = { hash: '#/d/dell-wsl/t/abc', theme: 'sumi-dark', dark: true, auto: true, w: 390, h: 844, dpr: 3, wide: false, standalone: true, ua: 'Helium/1', version: '4fe92af', machine: 'dell-wsl' };
  const t = reportText(base);
  assert.ok(t.startsWith('\n---\nScreen: #/d/dell-wsl/t/abc\n'));
  for (const line of ['Theme: sumi-dark (dark, following the device)', 'Window: 390x844, device pixel ratio 3, phone layout', 'Installed app: yes', 'Browser: Helium/1', 'App version: 4fe92af', 'Machine serving the app: dell-wsl', 'Recent errors: none'])
    assert.ok(t.includes(`\n${line}\n`), line);
  assert.match(t, /Reproduce it first: .*attach_file\.\n---$/);
  assert.match(reportText({ ...base, dark: false, auto: false, wide: true, standalone: false }), /Theme: sumi-dark \(light\)\nWindow: .* desktop layout\nInstalled app: no/);
  const errs = reportText({ ...base, errors: ['e1', 'e2', 'e3', 'e4', 'e5', 'e6\nsecond line', 'x'.repeat(500)] }).split('Recent errors:\n')[1].split('\nReproduce')[0].split('\n');
  assert.deepEqual(errs.slice(0, 4), ['- e3', '- e4', '- e5', '- e6 second line']);
  assert.equal(errs.length, 5);
  assert.equal(errs[4].length, 202);
  assert.ok(errs[4].endsWith('…'));
});

test('Merge now is on only when everything about the night is safe, and says why when not', async () => {
  const { mergeReady, mergeResult } = await import('./public/status.js');
  const clean = { state: 'clean', files: [], uncommitted: [], commits: 28 }, tests = { pass: 146, fail: 0, names: [] };
  const run = (hub = {}, x = {}) => ({ status: 'reported', steps: [{ id: 'a', commit: { commits: 2 } }, { id: 'b', commit: { commits: 0 } }], mergeCheck: { '/h': { ...clean, tests, ...hub }, '/x/recipes': { ...clean, commits: 3 } }, ...x });
  assert.deepEqual(mergeReady(run(), [], '/h'), { ok: true, repos: [{ repo: '/h', commits: 28, tests: 146 }, { repo: '/x/recipes', commits: 3, tests: null }] });
  assert.equal(mergeReady(run(), ['b', 'gone'], '/h').ok, true, 'a step without commits leaves nothing out');
  const why = (...a) => { const p = mergeReady(run(...a), [], '/h'); assert.equal(p.ok, false); return p.why; };
  assert.equal(mergeReady(run(), ['a'], '/h').why, '1 step is switched off');
  assert.equal(why({}, { status: 'running' }), 'the night hasn’t ended');
  assert.equal(why({}, { mergeRun: { at: 1, endedAt: null, repos: {} } }), 'it is already merging');
  assert.equal(why({}, { steps: [{ id: 'a', commit: { commits: 1, error: 'x' } }] }), 'a step’s changes couldn’t all be saved');
  assert.equal(why({}, { steps: [{ id: 'a', commit: { commits: 1, integrity: [{}] } }] }), 'a step may have weakened the tests');
  assert.equal(why({ uncommitted: ['x'] }), '1 file was never committed'); assert.equal(why({ state: 'none', uncommitted: ['x', 'y'] }), '2 files were never committed');
  assert.equal(why({ state: 'conflict' }), 'h clashes with main'); assert.equal(why({ state: 'unknown' }), 'h couldn’t be checked');
  assert.deepEqual([undefined, { running: 1 }, { error: 'x' }, { pass: 1, fail: 2 }, { pass: 1, fail: 0, old: true }, { pass: 0, fail: 0 }].map(tests => why({ tests })),
    ['the tests weren’t run', 'the tests haven’t finished', 'the tests didn’t finish', '2 tests fail', 'something changed since the tests ran', 'no test passed']);
  assert.equal(why({}, { mergeCheck: {} }), null); assert.equal(mergeReady(null, [], '/h').ok, false);

  assert.deepEqual(mergeResult({ state: 'done', commits: 28, pushed: true }), { text: 'Merged 28 commits and pushed', warn: false });
  assert.deepEqual(mergeResult({ state: 'done', commits: 1, pushed: false, why: 'GitHub refused the push.' }), { text: 'Merged 1 commit, but not pushed. GitHub refused the push.', warn: true });
  assert.deepEqual(mergeResult({ state: 'failed', commits: 1, why: 'Main changed' }), { text: 'Not merged. Main changed.', warn: true });
  assert.equal(mergeResult({ state: 'done', commits: 2, pushed: null }).warn, false); assert.equal(mergeResult({ state: 'merging', commits: 2 }).text, 'Merging 2 commits…');
  assert.match(mergeResult({ state: 'done', commits: 2, pushed: true, kept: 'x' }).text, /and pushed\. The night’s copy stayed: x\./);

  const { mergeBusy, onMain, graphOnly } = await import('./lib.mjs');
  assert.equal(mergeBusy({ turns: 0, pushing: 0 }), null);
  for (const k of ['turns', 'pushing', 'installing', 'setup', 'testing', 'night']) assert.equal(typeof mergeBusy({ [k]: 1 }), 'string', k);
  assert.deepEqual([onMain('main', ''), onMain('master', ''), onMain('dev', ''), onMain('', ''), onMain('dev', 'origin/dev'), onMain('main', 'origin/dev')], [true, true, false, false, true, false]);
  assert.deepEqual([graphOnly(['graphify-out/a']), graphOnly(['graphify-out/a', 'x']), graphOnly(['x/graphify-out/a'])], [true, false, false]);
});

test('yesNo: Yes and No only where a plain yes or no settles the line', async () => {
  const { yesNo } = await import('./public/status.js');
  for (const s of [ // as real nights worded them
    'Decide whether to delete three old Expo skills that Expo itself has dropped: expo-skill-eval, expo-skill-feedback and expo-tailwind-setup',
    'Decide whether to have an agent install the three security updates and fix the failing browser tests',
    'Decide if you want the `papaparse` and `next` updates and the failing browser tests fixed',
    'Decide if you want the hub\'s push step fixed so this doesn\'t happen again after a night merge',
    'Decide whether to delete `claude/skills/.trash`, 4.7 MB of what look like leftover skills that get copied to every machine',
    'Say if I should take the 8 repeated rows off the to-apply list; they are at the end of the attached closed-jobs list',
    'say whether I should remove `a or b`',
    'Delete the three old skills (yes removes them from this repo)?', 'Three tests are flaky. Should I fix them?', 'Do you want the graph rebuilt every night?', 'Is it OK to drop the old copy?', 'Can I delete the old folder https://example.com/?a=1 points at?',
  ]) assert.equal(yesNo(s), true, s);
  for (const s of [
    'Say whether the 7 forms marked v1 were really sent with v2',
    'Say which company the four questions were for', 'Tell me which company the four questions were for, so I can fill it in.',
    'Decide whether Opus 5.6 should run at high effort, like you had before, or stay at medium, which uses less of your limit. I suggest high, to match your earlier choice.',
    'Decide whether to keep the 80 MB taste-skill update, and whether to delete the three Expo skills Expo removed',
    'Decide whether to merge the project by hand once or turn off the automatic sync',
    'Decide whether to buy more storage and how much', 'Decide on the two open internship applications', 'Decide if Codex in a terminal should keep asking you before risky steps; if yes, add a line to its settings',
    'Ask the professor whether Flex groups are 4 or 1–2 before the training goes out', 'Free up storage, so your email doesn\'t stop', 'Run `hub doctor`; does it say `ok?`',
    'Which company was it?', 'For that job, which answers did you give?', 'Did you send them with v2?', 'Was the last login you?', 'Can you check the invoice?', 'Red or blue?', 'Delete A? And B?', 'Read "What now?"', '', null,
  ]) assert.equal(yesNo(s), false, String(s));
});

test('Go through these: which rows are left, what the end says, rows that vanish, and the link in the message', async () => {
  const { jobsLeft, jobsSaid, stillThere, trayWords, markedText } = await import('./public/status.js');
  const rows = [['a', 'u1'], ['b', 'u2'], ['c'], ['d', 'u4', 'u5'], ['e', 'u6'], ['f', 'u7']].map(([label, ...links]) => ({ label, links }));
  const list = { u2: 'Applied Dec 23 · APP-1', u5: 'closed', u6: 'Interview Jan 8', u7: 'Not applied yet' }, says = u => list[u];
  const names = (marks, s = says) => jobsLeft(rows, marks, s).map(r => r.label);
  assert.deepEqual(names({}), ['a', 'e', 'f'], 'no link, Applied, and Closed on its second link are left out');
  assert.deepEqual(names({ a: 'Later' }), ['e', 'f'], 'any tag counts as answered');
  assert.deepEqual(names({}, () => undefined), ['a', 'b', 'd', 'e', 'f'], 'no list: all with a link');
  assert.equal(jobsSaid(rows, { a: 'Done', b: 'Done', d: 'Closed', c: 'Done' }, 3), '2 applied, 1 closed, 3 left', 'a row without a job link isn’t a job');
  assert.equal(jobsSaid(rows, { a: 'Skip', e: 'Later' }, 0), '1 skipped, 1 later');
  // the row he is on stays the row he is on when an earlier one goes; when it goes itself, the next one takes its place
  assert.deepEqual(stillThere({ list: ['a', 'b', 'c', 'd'], at: 2 }, l => l !== 'a'), { list: ['b', 'c', 'd'], at: 1 });
  assert.deepEqual(stillThere({ list: ['a', 'b', 'c', 'd'], at: 2 }, l => l !== 'c'), { list: ['a', 'b', 'd'], at: 2 });
  assert.equal(trayWords({ a: 'Done', b: 'Closed' }, 0).count, '1 done, 1 closed');
  assert.equal(markedText('q.md', { a: 'Closed', c: 'Done' }, [], { a: 'https://x.example/1' }), 'Rows I marked in q.md:\nDone: c\nClosed: a https://x.example/1');
});

test('Sort them: never kept first, then the one kept longest ago; among the rest the one no night has raised for longest', async () => {
  const { sortOrder } = await import('./public/status.js'), line = (id, last, first, keptAt) => ({ id, last, first, ...(keptAt && { keptAt }) });
  const l = [line('kept-late', '2026-01-01', '2026-01-01', 9), line('new', '2026-01-09', '2026-01-02'), line('kept-early', '2026-01-09', '2026-01-09', 4), line('old', '2026-01-03', '2026-01-02'), line('oldest', '2026-01-03', '2026-01-01')];
  assert.deepEqual(sortOrder(l).map(x => x.id), ['oldest', 'old', 'new', 'kept-early', 'kept-late']); assert.equal(l[0].id, 'kept-late', 'the list itself stays as it was');
});

test('pinned threads: what the browser saved comes back in the order pinned, 8 at most, and a pin that is gone makes room', async () => {
  const { PIN_MAX, pinIds, pinToggle } = await import('./public/status.js');
  const tap = (saved, id, known) => { const next = pinToggle(pinIds(saved), id, known); return next && JSON.stringify(next); }; // one tap, as app.js stores it
  let saved = '[]';
  for (let i = 0; i < PIN_MAX; i++) saved = tap(saved, `t${i}`);
  assert.deepEqual(pinIds(saved), ['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't7']);
  const all = new Set([...pinIds(saved), 'new']);
  assert.equal(tap(saved, 'new', all), null, 'a ninth is refused while all eight are there');
  all.delete('t3'); all.delete('t5');
  assert.deepEqual(pinIds(tap(saved, 'new', all)), ['t0', 't1', 't2', 't4', 't5', 't6', 't7', 'new'], 'one missing thread gives up its place, not both');
  assert.deepEqual(pinIds(tap(tap(saved, 't1'), 't1')).at(-1), 't1', 'pinned again: last');
  for (const bad of [null, '', 'x', '{}', 'null', '3']) assert.deepEqual(pinIds(bad), [], String(bad));
  assert.deepEqual(pinIds('["a","a",1,null,"","b"]'), ['a', 'b']);
});

test('first load: events wait for the fetched copy, and only newer ones follow it; an older hub, a dropped connection and a failed fetch', async () => {
  const { firstLoad } = await import('./public/status.js');
  const shown = [], failed = [], asked = [];
  const load = firstLoad(signal => new Promise((ok, no) => asked.push({ signal, ok, no })), e => shown.push(e.v), e => failed.push(e.message));
  const tick = () => new Promise(r => setImmediate(r));
  load.event({ type: 'ready', rev: 5 });
  for (const rev of [6, 7, 8]) load.event({ type: 'item', rev, v: rev });
  assert.deepEqual(shown, [], 'nothing before the copy is here');
  asked[0].ok({ type: 'snapshot', rev: 7, v: 'copy at 7' }); await tick();
  load.event({ type: 'item', rev: 9, v: 9 });
  assert.deepEqual(shown.splice(0), ['copy at 7', 8, 9], '6 and 7 are in the copy already');
  // the connection drops and comes back before the first answer: only the second one counts
  load.event({ type: 'ready', rev: 9 }); load.event({ type: 'item', rev: 10, v: 10 }); load.event({ type: 'ready', rev: 10 });
  assert.equal(asked[1].signal.aborted, true);
  asked[1].ok({ rev: 9, v: 'late' }); await tick(); assert.deepEqual(shown, []);
  // an older hub sends the whole thread for a new turn: that wins over the answer still on its way
  load.event({ type: 'snapshot', rev: 11, v: 'whole' }); load.event({ type: 'item', rev: 12, v: 12 });
  asked[2].ok({ rev: 12, v: 'late' }); await tick();
  assert.deepEqual(shown.splice(0), ['whole', 12]);
  // a failed fetch says so once; one that was given up says nothing
  load.event({ type: 'ready', rev: 12 }); asked[3].no(new Error('gone')); await tick();
  load.event({ type: 'ready', rev: 12 }); load.cancel(); asked[4].no(new Error('aborted')); await tick();
  assert.deepEqual([failed, shown], [['gone'], []]);
  // an older hub: everything first, no request
  const old = [], older = firstLoad(() => assert.fail('asked an older hub'), e => old.push(e));
  older.event({ threads: [], info: {} }); older.event({ changed: [], info: {} });
  assert.equal(old.length, 2);
  // an event that doesn't fit asks for a fresh copy while the waiting ones are being shown: the rest wait for that copy too
  const seen = [], copies = [{ rev: 1, v: 'copy at 1' }, { rev: 3, v: 'copy at 3' }], again = firstLoad(async () => copies.shift(), e => { if (e.bad) return void again.event({ type: 'ready' }); seen.push(e.v); });
  again.event({ type: 'ready', rev: 1 }); again.event({ rev: 2, bad: true }); again.event({ rev: 3, v: 3 }); again.event({ rev: 4, v: 4 });
  await tick(); await tick();
  assert.deepEqual(seen, ['copy at 1', 'copy at 3', 4]);
});
