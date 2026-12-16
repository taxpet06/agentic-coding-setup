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
