import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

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
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'exit');
      child.kill('SIGTERM');
      await exit;
    }
    await rm(state, {recursive:true,force:true});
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
    if (child.exitCode === null && child.signalCode === null) { const exit = once(child, 'exit'); child.kill('SIGTERM'); await exit; }
    await rm(state, {recursive:true,force:true});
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
    if (child.exitCode === null && child.signalCode === null) { const exit = once(child, 'exit'); child.kill('SIGTERM'); await exit; }
    await rm(state, {recursive:true,force:true});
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
