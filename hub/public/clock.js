// Sample only incoming responses. Reusing a cached timestamp must not reset a live clock.
const clocks = new Map();
export function syncClock(device, timestamp) {
  const time = Number(timestamp);
  if (!Number.isFinite(time) || time <= 0 || time <= (clocks.get(device)?.time ?? 0)) return;
  clocks.set(device, { time, received: Date.now() });
}
export function serverNow(device) {
  const sample = clocks.get(device);
  return sample ? sample.time + Date.now() - sample.received : Date.now();
}
// short relative time for lists: "now", "5m", "3h", then a weekday ("Mon") or a date ("Dec 4")
export function ago(ms) {
  if (!ms) return '';
  const s = (Date.now() - ms) / 1000;
  if (s < 45) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 7 * 86400) return new Date(ms).toLocaleDateString([], { weekday: 'short' });
  return new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' });
}
// the same in a sentence: "just now", "5m ago", but "Dec 4" (never "Dec 4 ago")
export function since(ms) {
  const a = ago(ms);
  return a === 'now' ? 'just now' : /^\d+[mh]$/.test(a) ? `${a} ago` : a;
}
