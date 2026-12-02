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
