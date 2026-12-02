import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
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
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = '';
  async function next() {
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
  const initial = await next();
  assert.deepEqual(initial.threads.map(t => t.id), ['fixture']);
  assert.equal(initial.info.running, 0);
  const forkResponse = await fetch(base + 'threads/fixture/fork', {method:'POST'});
  assert.equal(forkResponse.status, 201);
  const fork = await forkResponse.json();
  const created = await next();
  assert.equal(created.threads.length, 2, 'new thread appears without polling');
  assert.ok(created.threads.some(t => t.id === fork.id));
  const archived = await fetch(base + `threads/${fork.id}`, {method:'DELETE'});
  assert.equal(archived.status, 200);
  assert.deepEqual((await next()).threads.map(t => t.id), ['fixture'], 'archived thread disappears without polling');
});
