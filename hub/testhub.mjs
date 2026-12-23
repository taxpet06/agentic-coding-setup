// The one way a test ends the hubs it started and removes their folder.
import fs from 'node:fs';
import { once } from 'node:events';

// Processes started with dir in their environment (HOME, HUB_STATE, PATH). shortcut: Linux only (/proc); elsewhere just the hub is
// waited for, so a leftover push may still write there. Add `ps eww` if the tests leak on a Mac
const using = dir => (fs.existsSync('/proc/self/environ') ? fs.readdirSync('/proc') : []).filter(p => {
  if (!/^\d+$/.test(p) || Number(p) === process.pid) return false;
  try { return fs.readFileSync(`/proc/${p}/environ`, 'utf8').includes(dir) && !/^State:\s+Z/m.test(fs.readFileSync(`/proc/${p}/status`, 'utf8')); } catch { return false; } // gone meanwhile, or not ours
}).map(Number);

export async function stopHub(h) {
  if (!h?.pid || h.exitCode !== null || h.signalCode !== null) return;
  const gone = once(h, 'exit'); h.kill(); await gone;
}

// dir is the test's own mkdtemp folder. A hub's exit isn't enough: its push after a turn is detached on purpose, and the setup
// check's `npm view` lives on too. Both would make the folder again (.claude/hub, .npm) after it was deleted.
export async function stopAndRemove(dir, ...hubs) {
  for (const h of hubs) h?.kill();
  await Promise.all(hubs.map(stopHub));
  for (let i = 0, left; (left = using(dir)).length; i++) {
    if (i >= 100) throw new Error(`still running after its test: ${left.join(', ')} (${dir})`);
    for (const pid of left) try { process.kill(pid, i < 40 ? 'SIGTERM' : 'SIGKILL'); } catch {} // 2 s to end by itself: a browser takes its own temp folder with it
    await new Promise(r => setTimeout(r, 50));
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
