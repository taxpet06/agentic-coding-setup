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
// the day labels' formatters, kept: setting one up takes ~70 µs, and every row asks for its label on every status change.
// A formatter keeps the time zone it was made in, so a device that moved to another offset gets new ones
let days = null;
function dayText(ms, kind) {
  const day = new Date(ms), offset = new Date().getTimezoneOffset();
  if (isNaN(day)) return String(day); // format() would throw, and take the whole list with it
  if (days?.offset !== offset) days = { offset, weekday: new Intl.DateTimeFormat([], { weekday: 'short' }), date: new Intl.DateTimeFormat([], { month: 'short', day: 'numeric' }) };
  return days[kind].format(day);
}
// short relative time for lists: "now", "5m", "3h", then a weekday ("Mon") or a date ("Dec 4")
export function ago(ms) {
  if (!ms) return '';
  const s = (Date.now() - ms) / 1000;
  if (s < 45) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 7 * 86400) return dayText(ms, 'weekday');
  return dayText(ms, 'date');
}
// the same in a sentence: "just now", "5m ago", but "Dec 4" (never "Dec 4 ago")
export function since(ms) {
  const a = ago(ms);
  return a === 'now' ? 'just now' : /^\d+[mh]$/.test(a) ? `${a} ago` : a;
}
