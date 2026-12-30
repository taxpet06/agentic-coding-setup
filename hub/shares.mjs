// The first part of npm test. test.mjs and screens.test.mjs each run in several processes at once (their tests block on spawnSync, so
// concurrency inside one process wouldn't help). Every process goes through the whole file in order and takes the next test no other
// one has taken, so the shares even out by themselves, with no list of slow tests to keep up to date.
import { test as nodeTest, run } from 'node:test';
import { tap, spec } from 'node:test/reporters';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// One group after the other. smoke.test.mjs has four browsers of its own and rows.test.mjs races a clock, so both wait until the shares
// are done: all at once was no faster on a 14-core PC and made tests fail.
// shortcut: with fewer than 9 cores a share can start when no test is left, and node counts that empty file as one more passed test
const GROUPS = [
  ['test.mjs', 'screens.test.mjs', 'test.mjs', 'screens.test.mjs', 'test.mjs', 'screens.test.mjs', 'test.mjs', 'screens.test.mjs'],
  ['smoke.test.mjs', 'rows.test.mjs', 'status.test.mjs', 'used.test.mjs'],
];

const dir = process.env.HUB_TEST_SHARES; // where the shares note which tests exist and which are taken
delete process.env.HUB_TEST_SHARES; // not for the hubs and scripts the tests start
const take = id => { try { fs.closeSync(fs.openSync(path.join(dir, 'taken', id), 'wx')); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; } };
let n = 0, took = 0, turn = Promise.resolve();
if (dir) process.on('exit', () => console.log(`${path.basename(process.argv[1])}: a share of ${took} tests in ${Math.round(performance.now() / 1000)} s`));
// node's own test() when the file runs by itself. In a share, a test another share took is never registered, so it isn't counted
export const test = !dir ? nodeTest : (name, ...rest) => {
  const id = `${path.basename(process.argv[1])}-${n++}`;
  fs.writeFileSync(path.join(dir, 'all', id), name);
  turn = turn.then(() => take(id) && (took++, nodeTest(name, ...rest)));
};

// the tests that didn't run exactly once. all: every name in the shared files; ran: every top-level name that was reported
export const notOnce = (all, ran) => [...new Set(all)].filter(x => all.filter(y => y === x).length !== ran.filter(y => y === x).length);

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const T = process.env.HUB_TEST_SHARES = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-shares-')), ran = [];
  for (const d of ['all', 'taken']) fs.mkdirSync(path.join(T, d));
  for (const files of GROUPS) {
    const tests = run({ files: files.map(f => path.join(import.meta.dirname, f)), concurrency: true });
    for (const kind of ['test:pass', 'test:fail']) tests.on(kind, e => { if (!e.nesting) ran.push(e.name); if (kind === 'test:fail' && !e.todo) process.exitCode = 1; });
    for await (const text of tests.compose(process.stdout.isTTY ? new spec() : tap)) process.stdout.write(text);
  }
  const all = fs.readdirSync(path.join(T, 'all')).map(f => fs.readFileSync(path.join(T, 'all', f), 'utf8')), wrong = notOnce(all, ran);
  fs.rmSync(T, { recursive: true, force: true });
  // written the way the merge check reads a failed test (lib.mjs parseTap)
  if (!all.length || wrong.length) { console.log(`not ok 1 - every shared test runs exactly once: ${wrong.join('; ') || 'none ran'}`); process.exitCode = 1; }
}
