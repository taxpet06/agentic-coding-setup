const lastTurn = t => Array.isArray(t.turns) ? t.turns.at(-1) : null;
export const providerOf = t => t.provider ?? lastTurn(t)?.provider ?? null;
export function stateOf(t) {
  const last = lastTurn(t);
  const waiting = last ? (last.items ?? []).some(i => (i.kind === 'approval' || i.kind === 'question') && i.status === 'pending') : t.waiting;
  const status = last?.status ?? t.lastStatus;
  return waiting ? 'ask' : t.status === 'running' ? 'run' : status === 'failed' ? 'failed'
    : status === 'stopped' || status === 'interrupted' ? 'stopped' : status === 'done' ? 'done' : 'idle';
}
export const STATE_WORD = { run: 'Working', ask: 'Needs you', failed: 'Failed', stopped: 'Stopped', done: 'Done', idle: 'Idle' };
// the draft "Ask about this thread" types into a new thread, so the agent knows which thread, where, and where its record lives
export const askAboutThread = (t, machine) => `About Hub thread "${t.title}" (id ${t.id}, on ${machine}; its record is ~/.claude/hub/threads/${t.id}.json, status ${STATE_WORD[stateOf(t)].toLowerCase()}, last account ${providerOf(t) ?? 'none'}): `;
// a repo's /api/sync state → the Projects row's line ('' when everything is on GitHub); warn: some work exists only on this machine
export function syncLine({ changed = 0, ahead = 0, behind = 0, upstream = null } = {}) {
  const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
  const text = [changed && `${n(changed, 'file')} not committed`, ahead && `${n(ahead, 'commit')} not pushed`, behind && `behind by ${behind}`, !upstream && 'local only'].filter(Boolean).join(', ');
  return { text, warn: !!(changed || ahead || !upstream) };
}
// online hubs ({ id, code }) on an older commit than the newest one: their Machines card says 'behind'. One shared sha, or no code field (older hub): nobody
export function behindHubs(hubs) {
  const known = hubs.filter(d => d.code?.sha);
  if (new Set(known.map(d => d.code.sha)).size < 2) return new Set();
  const newest = Math.max(...known.map(d => d.code.at));
  return new Set(known.filter(d => d.code.at < newest).map(d => d.id));
}
// a user message that is pasted code or terminal output: shown monospaced with its indentation kept (lives here, not lib.mjs, because the browser can't load lib.mjs)
export function looksLikeCode(text) {
  const lines = String(text ?? '').split('\n').filter(l => l.trim());
  if (lines.length < 3) return false;
  const share = re => lines.filter(l => re.test(l)).length / lines.length;
  return share(/^\s/) >= 0.4 || share(/[{};]\s*$/) >= 1 / 3
    || lines.some(l => /^(class |def |import |from \S+ import|function |const |PS [A-Z]:\\|Traceback|\s+at |\s*File ")/.test(l));
}
// one-tap follow-ups under a finished reply: only when the last turn is done (failed/interrupted have Retry/Continue), nothing typed, never on night threads
export const NEXT_STEPS = [['Explain it simpler', 'Explain that again more simply, step by step, as if I’m new to this.'], ['Check it again', 'Check again that everything works now, and tell me plainly if anything is still wrong.'], ['Keep going', 'Keep going from where you stopped.']];
export const showNextSteps = (t, typed) => !!t && !typed && !t.night && stateOf(t) === 'done';
// where a shortcut's first <placeholder> is, as [start, end] for setSelectionRange (null: none), so typing replaces it
export function placeholderAt(text) {
  const m = /<[^<>\s][^<>\n]*>/.exec(text); // "a < b" isn't one
  return m ? [m.index, m.index + m[0].length] : null;
}
