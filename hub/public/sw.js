// Push notifications + the app's saved copy. API calls are never cached: stale agent state is worse than none.
// The saved copy is one complete version of the app's files (hub-shell-vN-<code>, code from GET /api/version). A page opened from
// it loads its files from /@<code>/…, so the address itself says which copy: versions can't mix, even if this worker is stopped midway.
const SHELL = 'hub-shell-v14', NOW = '/@now'; // SHELL's own cache holds one entry, NOW: the code of the newest complete copy
// every theme's file is in the copy too, so switching works offline. One line, single quotes: the worker running before an update reads the new list from the new sw.js
const FILES = ['index.html', 'app.css', 'app.js', 'clock.js', 'status.js', 'dictate.js', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-512.png', 'badge-96.png', 'vendor/marked.js', 'vendor/purify.js', 'contour-map.svg', 'fresnel-lens.svg', 'themes/aero.css', 'themes/banknote.css', 'themes/borealis.css', 'themes/calibre.css', 'themes/contour.css', 'themes/doodle.css', 'themes/dorfic.css', 'themes/fresnel.css', 'themes/jacquard.css', 'themes/kintsugi.css', 'themes/koi.css', 'themes/metro.css', 'themes/orrery.css', 'themes/papercut.css', 'themes/riso.css', 'themes/sumi.css', 'themes/vitrail.css'];
const PATIENCE = 2000; // how long opening the app waits for the network

const copyOf = code => `${SHELL}-${code}`;
const savedCode = async () => (await (await caches.match(NOW, { cacheName: SHELL }))?.text());
const get = async f => {
  const r = await fetch(f, { cache: 'no-cache', signal: AbortSignal.timeout?.(30_000) });
  if (!r.ok) throw Object.assign(new Error(`${f}: ${r.status}`), { status: r.status });
  return r;
};
const hubCode = async () => /^\w+$/.exec((await (await get('/api/version')).json()).code)[0]; // a Wi-Fi login page has none and throws
// Brings the saved copy up to the hub's code: download all of it, then swap it in by moving NOW, last
async function update() {
  const code = await hubCode(), was = await savedCode();
  if (code === was) return;
  const list = JSON.parse((await (await get('sw.js')).text()).match(/^const FILES = (\[.*\]);/m)[1].replaceAll("'", '"'));
  const files = await Promise.all(list.map(async f => {
    const r = await get(f), type = { headers: { 'content-type': r.headers.get('content-type') } };
    return [f, f === 'index.html' ? new Response((await r.text()).replace(/(href|src)="([\w./-]+\.(?:css|js))"/g, `$1="/@${code}/$2"`), type) : new Response(await r.blob(), type)];
  }));
  if (await hubCode() !== code) throw new Error('the hub’s code changed during the download');
  const copy = await caches.open(copyOf(code));
  await Promise.all(files.map(([f, r]) => copy.put(f, r)));
  await (await caches.open(SHELL)).put(NOW, new Response(code));
  for (const k of await caches.keys()) if (![SHELL, copyOf(code), copyOf(was)].includes(k)) await caches.delete(k); // the one before stays for a page still loading from it
}
let saving = null; // the update under way, so the app's nudge doesn't start a second download
const save = () => { const p = saving = update().finally(() => { if (saving === p) saving = null; }); return p; };

async function openApp(e) {
  const had = await savedCode(), fresh = save();
  e.waitUntil(fresh.catch(() => {})); // keeps going after the page has opened from the older copy
  const err = had && await Promise.race([fresh.then(() => null, x => x), new Promise(ok => setTimeout(ok, PATIENCE))]);
  // nothing saved yet, or the hub itself refused (403, a file that's gone): what the hub says. No answer or a 5xx: the saved copy
  const page = had && !(err?.status < 500) && await caches.match('/index.html', { cacheName: copyOf(await savedCode()) });
  return page || fetch(e.request);
}

self.addEventListener('install', e => { e.waitUntil(save().then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => !k.startsWith(SHELL)).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// app.js: the hub has newer code than the open page. Answer once it's saved, so the reload lands on it
self.addEventListener('message', e => {
  if (e.data === 'save') e.waitUntil((saving ?? save()).then(() => e.source.postMessage('saved')).catch(() => {}));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), path = url.pathname;
  // a night's preview (/preview/<key>/) is never cached, nor answered with the live app's files when offline
  if (e.request.method !== 'GET' || url.origin !== location.origin || /^\/(api|preview)\//.test(path)) return;
  const [, code, file] = path.match(/^\/@(\w+)(\/.+)$/) ?? [];
  if (code) return e.respondWith(caches.match(file, { cacheName: copyOf(code) }).then(r => r ?? Response.error())); // never another version's
  if (e.request.mode === 'navigate') return path === '/' || path === '/index.html' ? e.respondWith(openApp(e)) : undefined;
  if (/\.(css|js)$/.test(path) && !path.startsWith('/themes/')) return; // a page that came straight from the hub gets its code from there too
  e.respondWith(fetch(e.request).catch(async () => (await caches.match(path, { cacheName: copyOf(await savedCode()) })) ?? Response.error())); // icons, the manifest, and a theme picked on such a page
});

self.addEventListener('push', e => {
  let p = {};
  try { p = e.data?.json() ?? {}; } catch { p = { body: e.data?.text() }; }
  // shortcut: a push only counts the sending hub's threads; the app fixes the total the next time it opens
  if (typeof p.badge === 'number' && self.navigator.setAppBadge) (p.badge ? self.navigator.setAppBadge(p.badge) : self.navigator.clearAppBadge()).catch(() => {});
  e.waitUntil(self.registration.showNotification(p.title || 'Hub', {
    body: p.body || '', tag: p.tag, renotify: !!p.tag, icon: 'icon-180.png', badge: 'badge-96.png', data: { url: p.url || '/' },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const c = cs.find(x => x.url.startsWith(self.location.origin));
    if (c) return c.navigate(target).then(w => (w ?? c).focus());
    return self.clients.openWindow(target);
  }));
});
