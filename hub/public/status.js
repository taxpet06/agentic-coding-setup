const lastTurn = t => Array.isArray(t.turns) ? t.turns.at(-1) : null;
export const providerOf = t => t.provider ?? lastTurn(t)?.provider ?? null;
export function stateOf(t) {
  const last = lastTurn(t);
  const waiting = last ? (last.items ?? []).some(i => (i.kind === 'approval' || i.kind === 'question') && i.status === 'pending') : t.waiting;
  const status = last?.status ?? t.lastStatus;
  return waiting ? 'ask' : t.status === 'running' ? 'run' : status === 'failed' ? 'failed'
    : status === 'stopped' || status === 'interrupted' ? 'stopped' : status === 'done' ? 'done' : 'idle';
}
