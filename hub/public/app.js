import { marked } from './vendor/marked.js';
import DOMPurify from './vendor/purify.js';
import { syncClock, serverNow, ago, since } from './clock.js';
import { RAN_OUT, accountName, dueDay, WEEK, DAY_NAMES, nightsText, nextNight, stateOf, providerOf, STATE_WORD, firstLoad, askAboutThread, syncLine, pushWhy, behindHubs, looksLikeCode, showNextSteps, NEXT_STEPS, unchecked, placeholderAt, filePathIn, homeOf, PATH_IN_TEXT, rowLabel, pickedLine, fileLabels, markRows, trayWords, markedText, fileProject, commentQuote, reportText, looksLikeLeetCode, isCodingTest, isJobLine, daysUntil, isFarJob, isPast, splitComing, practiseText, answersText, looksLikeJob, webLink, appliedText, jobName, jobsLeft, jobsSaid, stillThere, saveNotesText, visibleThemes, mergeStatus, isUnread, unreadCount, replyStatus, mergeReady, mergeResult, stepLine, THEMES, nightDay as shortDay, yesNo, sameLine, sortOrder, placeholders, quoteText, textSize, PIN_MAX, pinIds, pinToggle } from './status.js';
import { createDictation, speechSupported, createRecorder, recorderSupported } from './dictate.js';
// Hub PWA. Talks to the hub agent that served it; other devices are reached through it at /api/d/<device>/...
const app = document.getElementById('app');
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// The iPhone Home Screen app scrolls inside .page, in a <body> whose height fitShell sets; everywhere else the document scrolls.
// iOS 26 misplaces anything pinned to the screen (WebKit 300523), so there the bottom bars are pinned to that body instead
const shell = /iPhone/.test(navigator.userAgent) && standalone;
const page = shell ? document.createElement('div') : document.documentElement; // what scrolls: use this, never window.scrollY or scrollTo
// ---------- accounts: whatever each machine has (any number), as its /info reports them ----------
// { id, family: 'claude' | 'codex', label, short, color }. FALLBACK covers hubs too old to report their own.
const FALLBACK = [{ id: 'personal', family: 'claude', label: 'Claude personal', short: 'Personal', color: '#eda64a' },
  { id: 'school', family: 'claude', label: 'Claude school', short: 'School', color: '#a995ff' }, { id: 'codex', family: 'codex', label: 'Codex', short: 'Codex', color: '#43cdb6' }];
const ACCT = Object.fromEntries(FALLBACK.map(a => [a.id, a]));
const infoCache = {}; // device id -> its latest /info
function noteInfo(id, info) {
  if (!info) return;
  const previous = infoCache[id];
  if (previous?.now > (info.now ?? 0)) info = { ...info, ...previous };
  infoCache[id] = info;
  const device = devicesCache?.find(d => d.id === id);
  if (device?.hub) device.info = info;
  for (const a of info.providers ?? []) ACCT[a.id] = a;
}
const infoOf = id => infoCache[id] ?? devicesCache?.find(d => d.id === id)?.info ?? null;
const acctsOf = info => info?.providers?.length ? info.providers : FALLBACK;
const acctLabel = p => ACCT[p]?.label ?? (p ? accountName(p) : p);
const acctShort = p => ACCT[p]?.short ?? p;
// the hubs' account colours (server.mjs PALETTE) are pastels made for dark; the light theme swaps each for a saturated twin
// (mixing in black made them muddy). shortcut: a colour not in this map shows as-is, add it here when PALETTE grows
const LIGHT_ACCT = { '#eda64a': '#e2680a', '#a995ff': '#7357ff', '#ff7aa8': '#db2f79', '#5fc8ff': '#0b8bd6', '#b8dc4a': '#4f9a00', '#ff9f6b': '#e85a14',
  '#e0a3ff': '#ac45e3', '#43cdb6': '#00977f', '#7fe3a0': '#17a34a', '#5ab0ff': '#2b78ff', '#ffd36b': '#c98500' };
const acctColor = p => { const c = ACCT[p]?.color; return !c ? 'var(--text-3)' : /^(light|aero|dorfic|sumi|riso|borealis-day|doodle|banknote|kintsugi|vitrail|metro|koi|calibre|jacquard|papercut|contour|fresnel)$/.test(themeKey()) ? LIGHT_ACCT[c.toLowerCase()] ?? c : c; };
const isCodex = p => (ACCT[p]?.family ?? (p === 'codex' || String(p).startsWith('codex-') ? 'codex' : 'claude')) === 'codex';
// keep in step with lib.mjs MODELS / EFFORTS
const MODELS = { 'claude-opus-5-6': 'Opus 5.6', 'claude-opus-5-5': 'Opus 5.5', 'claude-fable-5-2': 'Fable 5.2', 'claude-sonnet-5-6': 'Sonnet 5.6', 'claude-sonnet-5-5': 'Sonnet 5.5', 'claude-haiku-5-5': 'Haiku 5.5' };
const EFFORTS = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
// keep in step with lib.mjs MODES
const MODES = { auto: 'Auto mode', manual: 'Ask me', acceptEdits: 'Accept edits', plan: 'Plan only', bypassPermissions: 'Bypass permissions' };

// ---------- tiny DOM kit (text always goes in as text nodes; only prose() output is HTML, and it's sanitized) ----------
function h(tag, attrs, ...kids) {
  const el = document.createElementNS(tag === 'svg' || tag === 'use' || tag === 'path' ? 'http://www.w3.org/2000/svg' : 'http://www.w3.org/1999/xhtml', tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}
const icon = (name, cls = '') => { const s = h('svg', { class: `i ${cls}`, 'aria-hidden': 'true' }); s.append(h('use', { href: `#i-${name}` })); return s; };
// Markdown: full GFM (tables, task lists, strikethrough, nested lists, quotes) via marked, then DOMPurify,
// because agent output can carry raw HTML. Single newlines break lines, like a chat.
marked.use({ gfm: true, breaks: true, renderer: { html: ({ text }) => placeholders(text) } });
DOMPurify.addHook('afterSanitizeAttributes', n => { if (n.tagName === 'A' && n.hasAttribute('href')) { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener noreferrer'); } });
// the small copy tab of a code block or a drafted answer
function copyIcon(label, text, copied) {
  const b = h('button', { class: 'copy-code', type: 'button', 'aria-label': label, onclick: async () => {
    try { await navigator.clipboard.writeText(text()); b.replaceChildren(icon('check', 'sm')); setTimeout(() => b.replaceChildren(icon('copy', 'sm')), 1400); copied?.(); } catch { toast('Couldn’t copy'); }
  } }, icon('copy', 'sm'));
  return b;
}
function prose(src, cls = 'prose') {
  const el = h('div', { class: cls, html: DOMPurify.sanitize(marked.parse(src, { async: false })) });
  for (const t of el.querySelectorAll('table')) t.replaceWith(h('div', { class: 'tbl' }, t.cloneNode(true))); // wide tables scroll, the page doesn't
  // a draft the owner will paste elsewhere (a top-level quote of 80+ characters) gets its own Copy and its length. Read before the hub adds
  // its own things to links. While a reply is still being written the same row is there but hidden (app.css), so nothing moves when it ends
  for (const q of el.querySelectorAll(':scope > blockquote')) {
    const text = quoteText(q), { words, chars } = textSize(text);
    if (chars >= 80) q.append(h('div', { class: 'quote-bar num', 'data-size': `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'} · ${chars.toLocaleString()} characters` },
      copyIcon('Copy this answer', () => text, () => used('copy-draft'))));
  }
  for (const pre of el.querySelectorAll('pre')) pre.replaceWith(h('div', { class: 'code' }, pre.cloneNode(true), copyIcon('Copy code', () => pre.innerText)));
  return el;
}

// an element's words without the tags the hub put on its links and rows, so a row keeps its own name
const HUB_TAG = '.linktag, .mark-tag';
const ownText = n => { const c = n.cloneNode(true); c.querySelectorAll?.(HUB_TAG).forEach(x => x.remove()); return c.matches?.(HUB_TAG) ? '' : c.textContent; };
const jobLinks = root => [...root.querySelectorAll('.prose a[target="_blank"]')].filter(a => looksLikeJob(a.href));

// a to-do line's link (x.link): Open, to a new tab, and when it is a job, 'I applied' once it was opened. That ticks the line and types the message
// for the project's tracker (write: into the new-thread form, never sent). Opened ones are kept on this device for a day, by address: an iPhone may
// reload the app while he applies, and the same line can be in two lists. → [the link, the button] or [], for the two ends of a row
const openedLinks = () => { try { return Object.fromEntries(Object.entries(JSON.parse(store.get('hub.opened', '{}'))).filter(([, at]) => Date.now() - at < OUT_DAY)); } catch { return {}; } };
function linkButtons(x, key, { cls = 'btn quiet sm', tick, write }) {
  const url = webLink(x.link)?.href;
  if (!url) return [];
  const applied = tick && looksLikeJob(url) ? h('button', { class: cls, type: 'button', hidden: !openedLinks()[url], 'data-line': `${key}:applied`, 'aria-label': `I applied: ${x.action}`, onclick: () => { used('line-applied'); tick(); write(appliedText(x.action, url)); } }, 'I applied') : null;
  const opened = e => { if (applied && e.button < 2) { store.set('hub.opened', JSON.stringify({ ...openedLinks(), [url]: Date.now() })); applied.hidden = false; } }; // auxclick: a middle click opens it too
  return [h('a', { class: cls, href: url, target: '_blank', rel: 'noopener noreferrer', 'data-line': `${key}:open`, 'aria-label': `Open ${new URL(url).hostname}: ${x.action}`, onclick: opened, onauxclick: opened }, 'Open'), applied];
}

// a to-do line's main button, [its words, its tap]: Prepare answers when it asks to apply for a job, or Do it, which types the line itself
const mainAct = (x, write) => !x.settledBy && isJobLine(x.action) ? ['Prepare answers', () => { used('prepare-answers'); write(answersText(x.action, x.link)); }]
  : ['Do it', () => { used('do-it'); write(x.action); }];

// rows of a reply (or an open file, min 1: short tables count there) the owner can pick: body rows of tables with 3+ rows, items of top-level numbered lists
// with 3+ items and of bulleted ones with 3+ job links, in page order. of is the table or list a row is in,
// cells are the texts rowLabel names the row by; n is its position (a list keeps its own numbering)
function pickRows(turnEl, min = 3) {
  const out = [];
  for (const g of turnEl?.querySelectorAll(':scope > .prose tbody, :scope > .prose > :is(ol, ul)') ?? []) {
    const rows = g.tagName === 'TBODY' ? [...g.rows] : [...g.children].filter(li => li.tagName === 'LI');
    if (g.tagName === 'UL' && rows.filter(li => jobLinks(li).length).length < 3) continue;
    if (rows.length >= (g.tagName === 'TBODY' ? min : 3)) rows.forEach((r, i) => out.push({ el: r, of: g, n: (g.tagName === 'OL' ? g.start : 1) + i,
      cells: r.tagName === 'LI' ? [[...r.childNodes].filter(c => !/^(UL|OL)$/.test(c.nodeName)).map(ownText).join('')] : [...r.cells].map(ownText) }));
  }
  return out;
}
// makes those rows tappable; picked is the set of their positions, changed() runs after each tap
function markPickable(el, rows, picked, changed) {
  el.classList.add('picking');
  rows.forEach((r, i) => {
    const flip = () => { picked.has(i) ? picked.delete(i) : picked.add(i); r.el.setAttribute('aria-selected', String(picked.has(i))); changed(); };
    r.el.classList.add('pickable'); r.el.tabIndex = 0; r.el.setAttribute('aria-selected', String(picked.has(i)));
    r.el.addEventListener('click', e => { if (!e.target.closest('a')) flip(); }); // a link in the row still opens
    r.el.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === r.el) { e.preventDefault(); flip(); } });
  });
}
function unpick(el, picked) { picked.clear(); el?.querySelectorAll('.pickable[aria-selected="true"]').forEach(r => r.setAttribute('aria-selected', 'false')); }
// Closed is about jobs, so the bar shows it only when these rows have job links
const pickButtons = use => ['Done', 'Later', 'Skip', 'Closed', 'Ask'].map(v => h('button', { class: `chip${v === 'Closed' ? ' closed' : ''}`, type: 'button', onclick: () => use(v) }, v));
// those rows with the name each is tagged by, and their job links: the one that says Apply first (a company's name can link to its careers page)
function namedRows(el, min) {
  let under = ''; const heads = new Map(), apply = a => /^apply/i.test(a.textContent.trim());
  for (const x of el.querySelectorAll('h1, h2, h3, h4, h5, h6, tr, li')) /^H/.test(x.tagName) ? under = x.textContent : heads.set(x, under);
  const rows = pickRows(el, min).map(r => ({ ...r, under: heads.get(r.el), links: jobLinks(r.el).sort((a, b) => apply(b) - apply(a)).map(a => a.href) }));
  fileLabels(rows).forEach((l, i) => { rows[i].label = l; });
  return rows;
}
const linkOf = rows => Object.fromEntries(rows.filter(r => r.links.length).map(r => [r.label, r.links[0]]));
// what a project's list (.hub/links.txt) says about links: link → its label, '' not on the list, null nothing to say (no list, lines that disagree, no answer)
async function linkLabels(id, project, urls) {
  const got = new Map();
  try {
    for (let i = 0; i < urls.length; i += 100) {
      const part = urls.slice(i, i + 100), { labels } = await api(`${dev(id)}links`, { method: 'POST', body: { project, urls: part }, timeout: 8000 });
      for (const u of part) got.set(u, labels ? labels[u] === undefined ? '' : labels[u] : null);
    }
  } catch { for (const u of urls) got.set(u, null); } // offline, or a hub without this: say nothing
  return got;
}
function tagLink(a, label) {
  const tag = a.nextElementSibling?.className === 'linktag' ? a.nextElementSibling : null;
  if ((tag?.textContent ?? '') === (label ?? '')) return;
  if (!label) tag.remove(); else if (tag) tag.textContent = label; else a.after(h('span', { class: 'linktag' }, label));
}

// rows tagged Done, Later, Skip or Closed, { row's label: verb }, kept on this device under key until they're handed over: their tags, the tray, and
// 'Go through these', which asks about the job links one at a time and leaves the same tags. An open file and a thread's last reply both use it.
// cls: the button's class; gone: what the tray says over a tagged row that isn't on screen; says(link): its label on the project's list; send(): the
// tray's button; onstart(), onanswer(row); changed(): paint what's around it; around(f): f moves the page; notes: a file's comments { count(), items(), box }
function rowTags({ key, cls, gone, says, send, onstart, onanswer, changed, around = f => f(), notes }) {
  let marks = {}; try { marks = JSON.parse(saved.get(key) || '{}'); } catch {}
  let root = null, rows = null, many = false; // rows: the ones on screen (null: not showing any); many: a table or list there has 3+ job links
  let run = null, ended = false; // run: { list: labels, at }; ended: he went through them, so the tray says how it went
  const goBtn = h('button', { class: `${cls} go`, type: 'button', hidden: true, onclick: start }, icon('check', 'sm'), h('span', { class: 'num' }));
  const count = h('b', { role: 'status' }), sendBtn = h('button', { class: 'btn sm', type: 'button', onclick: send });
  const cHead = h('div', { class: 'cmt-head' }, count, sendBtn), cList = h('ol', { class: 'cmt-list' });
  const tray = h('div', { class: 'cmt-tray', role: 'region', 'aria-label': notes ? 'Marks and comments on this file' : 'Marks on this reply' }, cHead, cList, notes?.box);
  const place = h('span', { class: 'num' }), nameEl = h('span', { class: 'jn' }), open = h('a', { class: 'chip', target: '_blank', rel: 'noopener noreferrer' }, 'Open');
  const answers = [['I applied', 'Done'], ['Skip', 'Skip'], ['Closed', 'Closed'], ['Later', 'Later']].map(([word, verb]) => h('button', { class: 'chip', type: 'button', 'data-verb': verb, onclick: () => answer(verb) }, word));
  const backBtn = h('button', { class: 'qb', type: 'button', 'aria-label': 'Back one', onclick: () => { run.at--; paint(); } }, icon('back', 'sm'));
  const goBar = h('div', { class: 'jobbar gobar', role: 'group', 'aria-label': 'Going through the job links', hidden: true }, backBtn,
    h('div', { class: 'jl', role: 'status' }, place, ' ', nameEl), h('div', { class: 'jb' }, open, answers),
    h('button', { class: 'qb', type: 'button', 'aria-label': 'Stop', onclick: () => { stop(); rest(); } }, icon('x', 'sm')));
  const el = h('div', { class: 'row-tags' }, tray, goBar);
  const row = l => rows?.find(r => r.label === l);

  function start() {
    onstart();
    run = { list: jobsLeft(rows, marks, says).map(r => r.label), at: 0 }; ended = false;
    around(paintTags); paint(); open.focus({ preventScroll: true });
  }
  function answer(verb) {
    used('go-through');
    const label = run.list[run.at++];
    onanswer?.(row(label));
    set({ ...marks, [label]: verb });
    if (!run) rest();
  }
  function stop() { if (run) { run = null; ended = true; paint(); } }
  const rest = () => (cHead.hidden ? goBtn : sendBtn).focus({ preventScroll: true }); // the button that was tapped is gone
  function set(to) { marks = to; saved.set(key, Object.keys(marks).length ? JSON.stringify(marks) : ''); around(paintTags); paint(); }
  function paintTags() {
    if (run || rows?.some(r => marks[r.label])) root?.classList.add('marking'); // room for the tags; stays until the rows are drawn again, so clearing one moves nothing
    for (const r of rows ?? []) {
      r.el.querySelector('.mark-tag')?.remove();
      if (marks[r.label]) (r.el.cells?.[0] ?? r.el).append(h('span', { class: `mark-tag ${marks[r.label].toLowerCase()}` }, marks[r.label]));
    }
  }
  function paint() {
    const left = jobsLeft(rows ?? [], marks, says), tagged = Object.keys(marks);
    if (run) {
      const on = new Set(left.map(r => r.label));
      run = stillThere(run, l => row(l) && (marks[l] || on.has(l)));
      if (run.at >= run.list.length) { run = null; ended = !!rows; }
    }
    ended &&= tagged.length > 0;
    goBtn.hidden = !many || !left.length || !!run; goBtn.lastChild.textContent = `Go through these (${left.length})`;
    goBar.hidden = !run;
    if (run) {
      const r = row(run.list[run.at]), verb = marks[r.label];
      place.textContent = `${run.at + 1} of ${run.list.length}`; nameEl.textContent = r.label.replace(/^#\d+ ?/, '') || new URL(r.links[0]).hostname;
      open.href = r.links[0]; backBtn.disabled = !run.at;
      for (const b of answers) b.setAttribute('aria-pressed', String(b.dataset.verb === verb));
    }
    const noted = notes?.count() ?? 0, words = trayWords(marks, noted), writing = !!notes?.box.firstChild;
    cHead.hidden = !tagged.length && !noted; tray.hidden = (cHead.hidden || !!run) && !writing;
    count.textContent = ended ? jobsSaid(rows ?? [], marks, left.length) : words.count; sendBtn.textContent = words.send;
    // a marked row shows its mark in the document; one that isn't there any more is listed here, so it isn't sent unseen
    cList.replaceChildren(...(rows ? tagged.filter(l => !row(l)) : []).map(l => h('li', {}, h('div', { class: 'body' }, h('div', { class: 'q' }, gone), h('div', { class: 'n' }, `${marks[l]}: ${l}`)),
      h('button', { class: 'qb', type: 'button', 'aria-label': `Remove mark ${l}`, onclick: () => { const to = { ...marks }; delete to[l]; set(to); } }, icon('x', 'sm')))), ...(notes?.items() ?? []));
    changed();
  }
  return {
    el, goBtn, paint, set, stop, get marks() { return marks; }, get rows() { return rows; }, get going() { return !!run; }, get jobs() { return !!rows?.some(r => r.links.length); },
    // the rows were drawn again, or (null) aren't on screen any more
    show(of, list) {
      root = of; rows = list; many = false; const n = new Map();
      for (const r of rows ?? []) if (r.links.length) { n.set(r.of, (n.get(r.of) ?? 0) + 1); many ||= n.get(r.of) >= 3; }
      paintTags(); paint();
    },
  };
}

// drafts survive leaving a screen, reloading, or closing the app
const saved = {
  get: k => { try { return localStorage.getItem(`hub.draft.${k}`) ?? ''; } catch { return ''; } },
  set: (k, v) => { try { v.trim() ? localStorage.setItem(`hub.draft.${k}`, v) : localStorage.removeItem(`hub.draft.${k}`); } catch {} },
};
// a prepared message (Do it, Prepare answers, Fix with an agent, …) for the new-thread form. A message typed there and never sent comes back with Undo
const prepared = new Map(); // machine → the last one put there: replacing that one, untouched, loses nothing
function prepare(device, text) {
  const k = `${device}/new`, was = saved.get(k);
  saved.set(k, text);
  if (was.trim() && was !== text && was !== prepared.get(device)) toast('Replaced the message you hadn’t sent', { label: 'Undo', onclick: () => { saved.set(k, was); if (/\?new/.test(location.hash)) route(); } });
  prepared.set(device, text);
}

// ---------- data ----------
async function api(path, { method = 'GET', body, timeout, signal } = {}) {
  const r = await fetch(`/api/${path}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, signal: timeout ? AbortSignal.timeout?.(timeout) : signal });
  const j = await r.json().catch(e => { if (signal) throw e; return {}; }); // signal: a first load; one cut off halfway is no thread
  if (!r.ok) throw Object.assign(new Error(j.error || `Request failed (${r.status})`), { status: r.status });
  const device = /^d\/([^/]+)\//.exec(path)?.[1];
  if (device) syncClock(decodeURIComponent(device), j.serverNow ?? j.now ?? (Array.isArray(j) ? j[0]?.serverNow : null));
  if (path.startsWith('devices')) for (const d of j) if (d.hub) syncClock(d.id, d.info?.now);
  return j;
}
const dev = id => `d/${encodeURIComponent(id)}/`;
const short = name => (name ?? 'hub').split('/').pop();

// ---------- outbox: a text message or new thread the hub never answered waits on this device and is sent again ----------
// One localStorage key per message, so two open tabs never overwrite each other's. Its clientId makes resending safe: the hub
// answers a repeat with the first result. { clientId, device, tid (null: a new thread), body, at }, then `sent` (the thread's id;
// the row stays until the real message is on screen) or `error` (never sent by itself again: the owner decides).
const OUT = 'hub.outbox.', OUT_DAY = 24 * 3600_000;
const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join(''); // randomUUID needs https
const outChanged = () => dispatchEvent(new Event('outbox'));
const outbox = {
  get: id => { try { return JSON.parse(localStorage.getItem(OUT + id)); } catch { return null; } },
  list: () => { try { return Object.keys(localStorage).filter(k => k.startsWith(OUT)).map(k => outbox.get(k.slice(OUT.length))).filter(Boolean).sort((a, b) => a.at - b.at); } catch { return []; } },
  put: e => { try { localStorage.setItem(OUT + e.clientId, JSON.stringify(e)); } catch { return false; } outChanged(); return true; },
  drop: id => { try { localStorage.removeItem(OUT + id); } catch {} outChanged(); },
};
addEventListener('storage', e => { if (!e.key || e.key.startsWith(OUT)) outChanged(); }); // another tab sent or edited one
const onOutbox = f => { addEventListener('outbox', f); onCleanup(() => removeEventListener('outbox', f)); };
const waitingIn = (device, tid) => outbox.list().some(e => e.device === device && e.tid === tid && !e.sent && !e.error);
const noReply = err => !err.status || [502, 503, 504].includes(err.status);
async function post({ device, tid, clientId, body }, images = []) {
  const r = await api(`${dev(device)}threads${tid ? `/${tid}/messages` : ''}`, { method: 'POST', body: { ...body, clientId, images }, timeout: images.length ? 0 : 15_000 });
  if (!r.id) throw new Error('The hub’s answer was cut off.'); // the connection dropped partway, or a Wi-Fi login page answered
  return r;
}
// one tab at a time. shortcut: without Web Locks (plain http) two tabs may both send; the clientId still keeps it to one message
const locked = (f, wait) => navigator.locks ? navigator.locks.request('hub-outbox', wait ? {} : { ifAvailable: true }, l => l && f()) : f();
const flushOutbox = wait => locked(async () => {
  for (const e of outbox.list()) if (e.sent && Date.now() - e.sentAt > 60_000) outbox.drop(e.clientId);
  const tried = new Set(), off = new Set(); // a machine that doesn't answer is left alone until the next round
  for (let e; (e = outbox.list().find(x => !x.sent && !x.error && !tried.has(x.clientId) && !off.has(x.device)));) {
    tried.add(e.clientId);
    if (Date.now() - e.at > OUT_DAY) { outbox.put({ ...e, error: 'It waited over 24 hours, so it’s up to you.' }); continue; }
    let next;
    try { next = { ...e, sent: (await post(e)).id, sentAt: Date.now() }; }
    catch (err) {
      if (noReply(err)) { off.add(e.device); continue; }
      const gone = !!e.tid && err.message === 'No such thread';
      next = { ...e, gone, status: err.status, error: gone ? 'This thread was archived or deleted.' : err.message };
    }
    if (outbox.get(e.clientId)) outbox.put(next); // already gone: the open thread showed the real message first
  }
}, wait);
const kickOutbox = () => { if (document.visibilityState === 'visible' && outbox.list().length) flushOutbox(); };
addEventListener('online', kickOutbox);
addEventListener('pageshow', kickOutbox);
document.addEventListener('visibilitychange', kickOutbox);
setInterval(kickOutbox, 15_000);
// Sends now and returns the hub's answer; null means it waits in the outbox. Throws what the box should say: a refusal, or no
// connection for a message with files. held: the box's memory, so pressing Send again on the same message keeps its clientId
async function sendOrWait(device, tid, body, images = [], held = {}) {
  const sig = JSON.stringify([body, images.map(f => [f.name, f.data.length])]);
  if (held.sig !== sig) Object.assign(held, { sig, clientId: newId() });
  const e = { clientId: held.clientId, device, tid, body, at: Date.now() }, behind = tid && waitingIn(device, tid); // older ones go first
  if (behind && !images.length && outbox.put(e)) { held.sig = null; flushOutbox(true); return null; }
  try {
    if (behind) { await flushOutbox(true); if (waitingIn(device, tid)) throw new Error('No connection.'); }
    const r = await post(e, images);
    held.sig = null;
    return r;
  } catch (err) {
    if (!noReply(err)) throw err;
    if (images.length) throw new Error('No connection. Your message is still here.');
    if (!outbox.put(e)) throw err; // no room on this device: the text stays in the box
    held.sig = null;
    return null;
  }
}
// Edit: take it out of the outbox, unless it is being sent this moment
async function takeBack(e) {
  const ok = await locked(() => { const x = outbox.get(e.clientId); if (!x || x.sent) return false; outbox.drop(e.clientId); return true; });
  if (!ok) toast(ok === false ? 'That one was just sent.' : 'Sending it right now. Try Edit again in a moment.');
  return ok;
}
let putBack = null; // { device, body }: the settings the next new-thread form on that machine starts with
async function editInNewForm(e) {
  if (!(await takeBack(e))) return;
  const k = `${e.device}/new`, was = saved.get(k).trimEnd(), hash = `#/d/${encodeURIComponent(e.device)}?new=${encodeURIComponent(e.body.project ?? '')}`;
  saved.set(k, was ? `${was}\n${e.body.text}` : e.body.text);
  putBack = e;
  if (location.hash === hash) route(); else location.hash = hash;
}
// the line under a waiting message, and its buttons
const outLine = e => h('div', { class: `out-line${e.error ? ' bad' : ''}`, role: 'status' }, e.sent ? 'Sending…' : e.error ? `Not sent. ${e.error}` : 'Waiting for connection. Sends when Hub is open.');
const outActs = (e, edit) => e.sent ? null : h('div', { class: 'out-acts' },
  e.gone ? null : h('button', { class: 'btn quiet sm', type: 'button', onclick: async ev => {
    const b = ev.currentTarget, x = outbox.get(e.clientId);
    if (!x || x.sent) return;
    b.disabled = true;
    if (x.error) outbox.put({ ...x, at: Date.now(), error: undefined, status: undefined, body: x.status === 409 ? { ...x.body, again: true } : x.body });
    await flushOutbox(true);
    const y = outbox.get(e.clientId);
    if (y && !y.sent && !y.error) toast('Still no connection. Your message is safe here.');
    b.disabled = false;
  } }, 'Send now'),
  h('button', { class: 'btn quiet sm', type: 'button', onclick: () => edit(e) }, e.gone ? 'Edit in a new thread' : 'Edit'));
// the Threads screens: waiting new threads, and messages whose thread is gone, above the list until the real thread is in it
function paintOutbox(el, device, threads) {
  const here = new Set((threads ?? []).flatMap(t => [t.id, t.clientId]).filter(Boolean));
  const mine = outbox.list().filter(e => (!e.tid || e.gone) && (!device || e.device === device)), isHere = e => here.has(e.clientId) || here.has(e.sent);
  const left = mine.filter(e => !isHere(e)), key = JSON.stringify(left.map(e => [e, ago(e.at)]));
  if (el.dataset.key !== key) {
    el.dataset.key = key; el.hidden = !left.length;
    el.replaceChildren(h('div', { class: 'group' }, left.map(e => h('div', { class: 'row top' }, h('span', { class: 'lead' }, icon(e.error ? 'alert' : 'send', `sm st-ic ${e.error ? 'failed' : ''}`)),
      h('div', { class: 'body' }, h('div', { class: 'name' }, e.body.text.trim()), h('div', { class: 'meta num' }, ...joinDots([device ? null : onMachine(e.device), e.body.project ? projTag(e.body.project) : null, ago(e.at)])),
        outLine(e), outActs(e, editInNewForm))))));
  }
  for (const e of mine) if (isHere(e)) outbox.drop(e.clientId);
}
// reset times: a countdown ("3h 12m") plus the clock time with its timezone ("7:50 AM EST")
const clock = ms => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
// \u00a0: a countdown never breaks inside "3h 29m"
const countdown = ms => { const m = Math.max(1, Math.ceil(ms / 60000)), hh = Math.floor(m / 60); return hh >= 48 ? `${Math.round(hh / 24)}d` : hh ? `${hh}h\u00a0${String(m % 60).padStart(2, '0')}m` : `${m}m`; };
const resetIn = (at, now = Date.now()) => `${countdown(at - now)} (${clock(at)})`;
const dur = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`; };

let devicesCache = null;
const commandsCache = {}; // device -> promise of its command menu
const selfId = () => devicesCache?.find(d => d.self)?.id;
const machineStatus = new EventTarget();
let statusRevision = 0;
// one status stream per machine, shared by the open screen and the desktop sidebar; it closes when neither uses it
const streams = new Map(); // machine -> { users, revive, close }
function watchMachine(id, keep = false) {
  let s = streams.get(id);
  if (!s) streams.set(id, s = openStream(id));
  s.users++;
  const release = () => { if (--s.users === 0) { s.close(); streams.delete(id); } };
  if (!keep) onCleanup(release);
  return release;
}
// The browser keeps a page you left (for the back button) with its streams open, and allows 6 connections per address over
// plain HTTP: a few such pages and the next load waits forever. So close a stream when the page is left, reopen it on return.
function whileShown(close, reopen) {
  addEventListener('pagehide', close); addEventListener('pageshow', reopen);
  return () => { removeEventListener('pagehide', close); removeEventListener('pageshow', reopen); };
}
function openStream(id) {
  let stream, closed = false, retry = 0;
  const again = () => { clearTimeout(retry); retry = setTimeout(connect, 3000); };
  const connect = () => {
    stream?.close(); first.cancel(); clearTimeout(retry);
    if (closed) return;
    stream = new EventSource(`/api/${dev(id)}events?delta=1&snap=0`);
    const current = stream;
    // an HTTP error (a 502 or 503 while that hub restarts) ends an EventSource for good: ask again
    stream.onerror = () => { if (!closed && current === stream && current.readyState === EventSource.CLOSED) again(); };
    stream.onmessage = e => { if (closed || stream !== current) return; const ev = JSON.parse(e.data); syncClock(id, ev.now); first.event(ev); };
  };
  const show = data => {
    if (!Array.isArray(data.threads ?? data.changed) || !data.info) return;
    statusRevision++;
    syncClock(id, data.info.now);
    const list = sideThreads[id] = mergeStatus(sideThreads[id], data);
    if (sideAll) sideAll = [...sideAll.filter(t => t.device !== id), ...list.map(t => ({ ...t, device: id }))].sort((a, b) => b.updatedAt - a.updatedAt);
    noteInfo(id, { ...infoOf(id), ...data.info });
    const device = devicesCache?.find(d => d.id === id);
    if (device) device.info = infoOf(id);
    tabTitle();
    machineStatus.dispatchEvent(new CustomEvent('status', { detail: { id } }));
    paintSide(false);
  };
  const first = firstLoad(signal => api(`${dev(id)}status`, { signal }).then(({ now, ...all }) => ({ ...all, info: { ...all.info, now } })), show, () => { stream.close(); again(); });
  const resume = () => { if (document.visibilityState === 'visible') connect(); };
  addEventListener('visibilitychange', resume);
  addEventListener('online', resume);
  connect();
  const revive = () => { if (stream.readyState === EventSource.CLOSED) connect(); }, letGo = whileShown(() => { clearTimeout(retry); stream.close(); first.cancel(); }, revive);
  return { users: 0, revive,
    close: () => { closed = true; clearTimeout(retry); stream.close(); first.cancel(); letGo(); removeEventListener('visibilitychange', resume); removeEventListener('online', resume); } };
}
function onMachineStatus(id, refresh) {
  const listener = e => { if (!id || e.detail.id === id) refresh(); };
  machineStatus.addEventListener('status', listener);
  onCleanup(() => machineStatus.removeEventListener('status', listener));
}

// ---------- screen lifecycle ----------
let cleanups = [];
const onCleanup = f => cleanups.push(f);
function every(ms, f) { const t = setInterval(() => document.visibilityState === 'visible' && f(), ms); onCleanup(() => clearInterval(t)); }
// a poll repaints only when its data moved (or every 30 s, so "5m ago" moves): a rebuild throws away keyboard focus,
// hover and a tap in progress. Clocks (now, serverNow) don't count; reset() after drawing an error over the list
function sameAsLast() {
  let last = '', at = 0;
  const same = v => {
    const s = JSON.stringify(v, (k, x) => k === 'now' || k === 'serverNow' ? undefined : x);
    if (s === last && Date.now() - at < 30_000) return true;
    last = s; at = Date.now(); return false;
  };
  same.reset = () => { last = ''; };
  return same;
}
// the children of a node, in this order: what's already in place isn't touched
function setKids(parent, kids) {
  const want = new Set(kids);
  for (const c of [...parent.childNodes]) if (!want.has(c)) c.remove();
  let next = parent.firstChild;
  for (const k of kids) if (k === next) next = next.nextSibling; else parent.insertBefore(k, next);
  return parent;
}
// a list redrawn on every status change keeps the nodes that would come out the same: rebuilding 220 rows blocks the page and drops
// keyboard focus. draw(keep) returns root's children; keep(key, sig, build) hands back the last paint's node while sig (all it draws) is equal
// (or while its title is being renamed: the next paint after that catches up)
function keptList(root) {
  let was = new Map();
  return draw => {
    const f = document.activeElement, now = new Map(), stops = n => [n, ...n.querySelectorAll('a, button, summary')];
    let held = root.contains(f) ? f : null;
    while (held && held !== root && !held.keepKey) held = held.parentElement;
    const at = held ? stops(held).indexOf(f) : -1;
    setKids(root, draw((key, sig, build) => {
      sig = JSON.stringify(sig);
      let el = was.get(key);
      if (el?.keepSig !== sig && !el?.querySelector('.ren-field')) el = Object.assign(build(), { keepKey: key, keepSig: sig });
      now.set(key, el);
      return el;
    }));
    was = now;
    // the focused row itself was redrawn or moved: focus its new copy
    if (at >= 0 && document.activeElement !== f) { const n = now.get(held.keepKey); if (n) stops(n)[at]?.focus({ preventScroll: true }); }
  };
}
function mount(main, ...bars) { if (shell) page.replaceChildren(main); app.replaceChildren(shell ? page : main, ...bars); }
function toast(text, act) { // act: { label, onclick }, one button in the toast (Undo), which stays longer to reach it
  document.querySelector('.toast')?.remove();
  const t = h('div', { class: 'toast', role: 'status' }, text, act ? h('button', { type: 'button', onclick: () => { t.remove(); act.onclick(); } }, act.label) : null);
  document.body.append(t); setTimeout(() => t.remove(), act ? 6000 : 3200);
}
function bar({ back, mid, end = [], always = false }) {
  const b = h('header', { class: `bar${always ? ' always' : ''}` },
    h('div', {}, logoButton(), back ? h('a', { class: 'navbtn', href: back.href, 'aria-label': `Back to ${back.label}` }, icon('back'), h('span', { class: 'lbl' }, back.label)) : null),
    h('div', { class: 'mid' }, mid ?? ''),
    h('div', { class: 'end' }, end));
  const onScroll = () => { b.classList.toggle('scrolled', page.scrollTop > 24); hubStrip(page.scrollTop > 24); }; // index.html: the top strip follows the bar
  hubStrip(false);
  addEventListener('scroll', onScroll, { passive: true, capture: true }); onCleanup(() => removeEventListener('scroll', onScroll, true)); // capture: .page's scroll events don't bubble
  const ro = new ResizeObserver(() => {
    b.parentElement?.style.setProperty('--bar-h', `${b.offsetHeight}px`);
    const l = b.firstElementChild.scrollWidth, r = b.lastElementChild.scrollWidth, side = Math.max(l, r);
    b.style.setProperty('--bar-side', `${side}px`);
    // centred title, unless that leaves it under 40% of the bar (phone: "Menu" + back left a thread title 3 letters):
    // then it takes the room the narrower side doesn't need, as iOS shifts a title off-centre
    b.style.gridTemplateColumns = b.clientWidth - 2 * side < 0.4 * b.clientWidth ? `${l}px minmax(0, 1fr) ${r}px` : '';
  });
  ro.observe(b); onCleanup(() => ro.disconnect());
  return b;
}
const navIcon = (name, label, onclick, attrs = {}) => h('button', { class: 'navbtn', 'aria-label': label, title: label, onclick, ...attrs }, icon(name));

// a machine's three accounts as quiet usage meters; the live dot marks the one running now
function meters(info) {
  const now = info.now ?? Date.now();
  return h('div', { class: 'board', role: 'list', 'aria-label': 'Agent accounts', style: { '--n': acctsOf(info).length } }, acctsOf(info).map(({ id: p }) => {
    const a = info.accounts?.[p] ?? {};
    // the live dot (and the reserved blue) is the account running a turn now; the one used next just says so, in neutral text
    const out = a.limitedUntil && a.limitedUntil > now, off = !a.installed || !a.loggedIn, live = !!info.live?.includes(p), next = !live && info.next === p;
    const pct = a.utilization != null ? Math.round(a.utilization * 100) : null;
    const resets = a.resetsAt > now ? a.resetsAt : null;
    // a narrow meter drops the caption's lead word ("resets 4h 08m" -> "4h 08m", "next · 4h 08m" -> "next 4h 08m") so it stays one line; the title keeps the full text
    const nextUp = next && !out && !off, [lead, until] = out ? ['back in ', a.limitedUntil] : off || live ? [] : resets ? [nextUp ? ' · ' : 'resets ', resets] : [];
    const state = out ? `back in ${countdown(a.limitedUntil - now)}` : off ? (!a.installed ? 'not set up' : a.broken ? 'bad settings' : 'logged out') : live ? 'running' : resets ? `resets ${countdown(resets - now)}` : pct != null ? 'used' : '';
    return h('div', { class: `cell${out ? ' out' : ''}${off ? ' off' : ''}${live ? ' live' : ''}${next ? ' next' : ''}`, role: 'listitem',
      style: { '--w': `${pct ?? 0}%`, '--c': acctColor(p) }, 'aria-label': `${acctLabel(p)}: ${out ? `out of usage for ${resetIn(a.limitedUntil, now)}` : pct != null && !off ? `${pct}% used${resets ? `, resets in ${resetIn(resets, now)}` : ''}` : state}${live ? ', running now' : next ? ', used next' : ''}` },
      h('div', { class: 'k' }, live ? h('span', { class: 'poss', 'aria-hidden': 'true' }) : null, h('span', { class: 'kn' }, acctShort(p))),
      h('div', { class: 'score num', 'aria-hidden': 'true' }, out ? 'Out' : off ? 'Off' : pct == null ? 'Ready' : [String(pct), h('small', {}, '%')]),
      h('div', { class: 'bar-t', 'aria-hidden': 'true' }, h('i')),
      h('div', { class: 'v', 'aria-hidden': 'true', title: until ? `${out ? 'back in' : 'resets in'} ${resetIn(until, now)}${nextUp ? ' · used next' : ''}` : null },
        until ? [nextUp ? 'next' : null, h('span', { class: 'vw' }, lead), nextUp ? h('span', { class: 'vn' }, ' ') : null, countdown(until - now)] : nextUp ? 'next up' : state));
  }));
}
// elapsed clock: 04:31, or 1:04:31 past an hour
const gameClock = ms => { const s = Math.max(0, Math.floor(ms / 1000)), hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = String(s % 60).padStart(2, '0'); return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${String(mm).padStart(2, '0')}:${ss}`; };

// ---------- home: devices ----------
async function home() {
  let watching = false, closed = false;
  onCleanup(() => { closed = true; });
  const setup = new Map(), setupOpen = new Set(); // hub doctor per machine: asked once per visit, not on every poll
  const list = h('div', {}, h('div', { class: 'skel' }), h('div', { class: 'skel' })), cards = h('div', { class: 'group' }), draw = keptList(cards);
  const others = h('div');
  const sub = h('p', { class: 'subtitle num' }, 'Looking for machines on your tailnet…');
  const refresh = navIcon('refresh', 'Refresh', () => load(true));
  mount(h('main', { class: 'screen' }, bar({ mid: 'Machines', end: [refresh] }), h('h1', { class: 'title' }, 'Machines'), sub, list, notifySection(), others));
  function paint(ds) {
      const hubs = ds.filter(d => d.hub || d.lastInfo).sort((a, b) => b.self - a.self || b.online - a.online || a.id.localeCompare(b.id));
      const running = hubs.reduce((n, d) => n + (d.info?.running ?? 0), 0);
      sub.textContent = `${hubs.filter(d => d.hub).length} of ${hubs.length} ${hubs.length === 1 ? 'machine' : 'machines'} online · ${running} running`;
      for (const d of hubs.filter(d => d.hub && !setup.has(d.id))) {
        setup.set(d.id, null); // a hub on older code answers 404 and shows no line
        api(`${dev(d.id)}doctor`).then(r => { setup.set(d.id, r); if (!closed && devicesCache) paint(devicesCache); }).catch(() => {});
      }
      const behind = behindHubs(hubs.filter(d => d.hub).map(d => ({ id: d.id, code: d.info?.code })));
      draw(keep => hubs.map(d => {
        const kept = (key, el) => keep(`${key}/${d.id}`, el.outerHTML, () => el);
        // the row stays the same element and only its inside is swapped: a usage number that moves mustn't drop keyboard focus or a tap
        const fresh = deviceRow(d, behind.has(d.id)), row = keep(`row/${d.id}`, 0, () => fresh);
        if (row !== fresh && row.outerHTML !== fresh.outerHTML) { row.className = fresh.className; row.replaceChildren(...fresh.childNodes); }
        const under = !d.hub ? [] : [d.info?.setup?.state === 'failed' ? kept('failed', bootstrapFailed(d.id, d.info.setup, setupOpen)) : null, setup.get(d.id) ? kept('setup', setupLine(d.id, setup.get(d.id), setupOpen)) : null].filter(Boolean);
        return under.length ? setKids(keep(`card/${d.id}`, 0, () => h('div', { class: 'mcard' })), [row, ...under]) : row;
      }));
      if (cards.parentNode !== list) list.replaceChildren(cards); // the first time, or after an error
      const rest = ds.filter(d => !d.hub && !d.lastInfo);
      others.replaceChildren(h('p', { class: 'hint foot' }, 'To add a machine, run ', h('code', {}, 'hub app'), ' on it.',
        rest.length ? ` ${rest.length} other ${rest.length === 1 ? 'device' : 'devices'} on your tailnet ${rest.length === 1 ? 'isn’t' : 'aren’t'} running it.` : ''));
  }
  const same = sameAsLast();
  async function load(fresh) {
    const revision = statusRevision;
    try {
      const ds = await api(`devices${fresh ? '?fresh=1' : ''}`);
      if (closed) return;
      if (revision !== statusRevision) return fresh ? void load() : undefined; // a live update meanwhile is newer than this answer. Refresh asks once more: quick, the hub has just looked
      devicesCache = ds; for (const d of ds) noteInfo(d.id, d.info ?? d.lastInfo); tabTitle(); paintNav();
      if (!watching && selfId()) { watching = true; watchMachine(selfId()); }
      if (!same(ds) || fresh) paint(ds);
    } catch (e) { if (!closed && revision === statusRevision) { same.reset(); list.replaceChildren(h('div', { class: 'error' }, `Couldn't reach the hub: ${e.message}`)); } }
  }
  onMachineStatus(null, () => { if (devicesCache) paint(devicesCache); });
  load(); every(6000, () => load());
}
const codeLine = c => `code ${c.sha} · ${since(c.at)}`;
function deviceRow(d, behind) {
  const info = d.info ?? d.lastInfo;
  const meta = d.hub ? `${info.threads} ${info.threads === 1 ? 'thread' : 'threads'} · ${info.projects} ${info.projects === 1 ? 'project' : 'projects'}` : `offline${d.lastSeen ? ` · seen ${since(Date.parse(d.lastSeen))}` : ''}`;
  return h('a', { class: `row top machine${d.hub ? '' : ' dim'}`, href: `#/d/${encodeURIComponent(d.id)}` },
    h('span', { class: `dot${info?.running ? ' run' : d.hub ? ' on' : ''}`, 'aria-label': info?.running ? 'running' : d.hub ? 'online' : 'offline' }),
    h('div', { class: 'body' },
      h('div', { class: 'name' }, d.id, d.self ? h('span', { class: 'tag' }, 'serving this app') : null,
        d.hub ? h('span', { class: `count num${info.running ? ' on' : ''}` }, String(info.running ?? 0), h('small', {}, ' running')) : null),
      h('div', { class: 'meta num' }, meta),
      d.hub && info?.code ? h('div', { class: `meta num${behind ? ' warn' : ''}`, title: behind ? 'Behind the newest machine. It pulls on its own every 5 minutes and restarts once no turn is running.' : null },
        codeLine(info.code), behind ? ' · behind' : null) : null,
      d.hub ? bootstrapLine(info?.setup) : null,
      info && d.hub ? meters(info) : null,
      d.hub && info?.runningThreads?.length ? h('div', { class: 'running-list' }, info.runningThreads.map(t =>
        h('a', { class: `run-item${stateClass(t)}`, href: `#/d/${encodeURIComponent(d.id)}/t/${t.id}`, style: { '--c': acctColor(t.provider) }, onclick: e => e.stopPropagation() },
          stateBadge(t, true, d.id), h('span', { class: 'ri-t' }, t.title)))) : null),
    icon('chev', 'chev'));
}

// like the Files viewer's Ask the agent: the new-thread form on this machine, in the hub's own repo (Auto runs there too), text typed but not sent
async function askInHubRepo(id, text) {
  const [projects, i] = await Promise.all([api(`${dev(id)}projects`).catch(() => []), infoOf(id)?.hubDir ? infoOf(id) : api(`${dev(id)}info`).catch(() => ({}))]);
  prepare(id, text);
  location.hash = `#/d/${encodeURIComponent(id)}?new=${encodeURIComponent(projects.find(p => p.path === i.hubDir)?.name ?? '')}`;
}
// ./bootstrap.sh, run by the hub itself when a merge changes the setup files (server.mjs 'same setup'): quiet when applied,
// a line while it runs or on Windows (Git Bash needed), and a fold with its last lines when it failed (bootstrapFailed)
function bootstrapLine(s) {
  if (s?.state === 'ok') return h('div', { class: 'meta num' }, `Setup applied ${since(s.at)}`);
  if (s?.state === 'running') return h('div', { class: 'meta' }, 'Applying the new setup…');
  if (s?.state === 'manual') return h('div', { class: 'meta wrap warn' }, 'New setup: run ', h('code', {}, './bootstrap.sh'), ' in Git Bash');
  return null;
}
// Report a problem with this screen: the new-thread form on the machine serving the app, with this screen's facts typed under an empty first line
async function reportProblem(hash = location.hash) {
  used('report-problem');
  const i = await api('info');
  await askInHubRepo(i.id, reportText({ hash, theme: themeKey(), dark: getComputedStyle(document.documentElement).colorScheme === 'dark', auto: store.get('hub.theme', 'auto') === 'auto',
    w: innerWidth, h: innerHeight, dpr: devicePixelRatio, wide: document.body.classList.contains('wide'), standalone, ua: navigator.userAgent, version: i.code?.sha, machine: i.id, errors: window.hubErrors ?? [] }));
}
const BOOTSTRAP_FIX = 'Run ./bootstrap.sh in the hub repo on this machine, read its output, and fix what it flags';
function bootstrapFailed(id, s, open) {
  const key = `${id}\nbootstrap`, tail = s.tail ? h('pre', { class: 'term' }, s.tail) : null;
  const end = () => tail && requestAnimationFrame(() => { tail.scrollTop = tail.scrollHeight; }); // the error is at the bottom
  const d = h('details', { class: 'nstep setup bad', open: open.has(key), ontoggle: () => { if (d.open) { open.add(key); end(); } else open.delete(key); } },
    h('summary', { class: 'row' }, h('span', { class: 'dot bad', 'aria-hidden': 'true' }),
      h('div', { class: 'body' }, h('div', { class: 'name' }, 'Setup update failed'), h('div', { class: 'meta num' }, `./bootstrap.sh · ${since(s.at)}`)), icon('chev', 'chev')),
    h('div', { class: 'checks' }, tail,
      h('div', { class: 'acts-row' }, h('button', { class: 'btn sm', type: 'button', onclick: () => askInHubRepo(id, BOOTSTRAP_FIX) }, 'Fix with an agent'))));
  if (d.open) end(); // redrawn already open (every poll that changed something)
  return d;
}
// `hub doctor` on one machine, under its card: Setup OK, or the problems with their fixes (the Night tab's check rows)
const SETUP_FIX = 'Run hub doctor on this machine and fix each problem it lists, using the fix it prints. Updating agent tools (claude, codex, graphify, agent-browser) is fine without asking. Ask me before anything that deletes files or needs a password or a login.';
function setupLine(id, r, open) {
  const bad = r.checks.filter(c => c.ok !== true);
  if (!bad.length) return h('div', { class: 'row setup' }, h('span', { class: 'dot on', 'aria-hidden': 'true' }), h('div', { class: 'body' }, h('div', { class: 'name' }, 'Setup OK')));
  const d = h('details', { class: 'nstep setup', open: open.has(id), ontoggle: () => (d.open ? open.add(id) : open.delete(id)) },
    h('summary', { class: 'row' }, h('span', { class: 'dot warn', 'aria-hidden': 'true' }),
      h('div', { class: 'body' }, h('div', { class: 'name' }, `${bad.length} setup ${bad.length === 1 ? 'problem' : 'problems'}`)), icon('chev', 'chev')),
    h('div', { class: 'checks' }, bad.map(c => h('div', { class: 'row top' }, h('span', { class: `dot ${c.ok === false ? 'bad' : 'warn'}`, 'aria-hidden': 'true' }),
      h('div', { class: 'body' }, h('div', { class: 'name' }, c.label, h('span', { class: 'sr' }, c.ok === false ? ': failing' : ': look at this')),
        h('div', { class: 'meta wrap' }, c.detail), c.fix ? h('div', { class: 'meta wrap' }, 'Fix: ', h('code', {}, c.fix)) : null))),
      h('div', { class: 'acts-row' }, h('button', { class: 'btn sm', type: 'button', onclick: () => askInHubRepo(id, SETUP_FIX) }, 'Fix with an agent'))));
  return d;
}

// ---------- notifications ----------
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// Is the owner really there, or is this just a window left open? Sent with every `seen`, so the hub can keep quiet about a reply they're watching.
let touchedAt = 0; // their last touch, key, click, scroll or mouse move. Not the `scroll` event: a reply that scrolls itself into view fires it too
const touched = e => { if (e.isTrusted && (e.type !== 'mousemove' || e.movementX || e.movementY)) touchedAt = Date.now(); }; // a page moving under a still mouse is no move
for (const type of ['pointerdown', 'click', 'keydown', 'wheel', 'touchmove', 'mousemove']) addEventListener(type, touched, { passive: true, capture: true });
// hasFocus() isn't asked in the installed iPhone/iPad app: WebKit has bugs where a web view says false until it's tapped. Visible plus a recent touch decides there
const ownerHere = () => document.visibilityState === 'visible' && ((isIOS && standalone) || document.hasFocus()) && Date.now() - touchedAt < 60_000;
const pushable = isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
function notifySection() {
  const box = h('div', { class: 'group' });
  const row = (text, action) => box.replaceChildren(h('div', { class: 'row' }, icon('bell'), h('div', { class: 'body' }, h('div', { class: 'meta', style: { 'white-space': 'normal' } }, text)), action ?? null));
  async function paint() {
    if (!isSecureContext) return row(h('span', {}, 'Notifications need the HTTPS address. Run ', h('code', {}, 'hub app'), ' on this machine and open the https://…ts.net link it prints.'));
    if (isIOS && !standalone) return row('Add Hub to your Home Screen first: tap Share, then Add to Home Screen. iOS only sends notifications to Home Screen apps.');
    if (!pushable) return row('This browser can’t receive web push.');
    if (Notification.permission === 'denied') return row('Notifications are blocked. Allow them in Settings → Notifications → Hub.');
    // ready never settles if the worker failed to install; don't leave the section blank
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('the app’s service worker isn’t running; reload the page')), 4000))]);
    const sub = await reg.pushManager.getSubscription();
    if (sub && Notification.permission === 'granted') {
      return row('On. You’ll hear when a turn finishes, fails, or every account runs out.',
        h('button', { class: 'btn quiet sm', onclick: async e => { e.target.disabled = true; try { await sendTest(await subscribe()); } catch (err) { toast(err.message); } e.target.disabled = false; } }, 'Test'));
    }
    row('Get a notification when an agent finishes or needs you.', h('button', { class: 'btn sm', onclick: async e => {
      e.target.disabled = true;
      try { await sendTest(await subscribe()); } catch (err) { toast(err.message); }
      paint();
    } }, 'Turn on'));
  }
  paint().catch(e => row(`Notifications unavailable: ${e.message}`));
  return h('section', {}, h('h2', { class: 'section' }, 'Notifications'), box);
}
// a test notification right away, so "on" means one actually arrived (or the push service's refusal is shown)
async function sendTest(id) {
  const r = await api(`${dev(id)}push/test`, { method: 'POST' });
  if (!r.subs) throw new Error('The hub has no subscription for this phone');
  if (r.failed?.length) throw new Error(`The push service refused it: ${r.failed[0]}`);
  toast('Notifications on. A test is on its way');
}
async function subscribe() {
  if (await Notification.requestPermission() !== 'granted') throw new Error('Permission not granted');
  const id = selfId() ?? (await api('devices')).find(d => d.self).id;
  const { publicKey } = await api(`${dev(id)}push/key`);
  const reg = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  let sub = await reg.pushManager.getSubscription();
  if (sub && btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey ?? []))).replace(/=+$/, '') !== btoa(String.fromCharCode(...key)).replace(/=+$/, '')) { await sub.unsubscribe(); sub = null; }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).catch(e => {
    // Chromium's "push service error": the browser has no working connection to Google's push service
    throw e.name === 'AbortError' ? new Error('This browser can’t reach its push service. In Brave turn on Settings → Privacy → “Use Google services for push messaging”. Plain Chromium has no push at all: use Chrome or Edge, or Hub on your iPhone.') : e;
  });
  await api(`${dev(id)}push/subscribe`, { method: 'POST', body: { subscription: sub.toJSON() } });
  return id;
}

// ---------- device ----------
async function device(id, params) {
  const tab = devTab(id, params);
  let info = devicesCache?.find(d => d.id === id)?.info;
  let projects = null, threads = null;
  const sub = h('p', { class: 'subtitle num' }, '');
  const composerSlot = h('div'), waitEl = h('section', { class: 'out-list', hidden: true, 'aria-label': 'Not sent yet' });
  const content = h('div', {}, h('div', { class: 'skel' }), h('div', { class: 'skel' }));
  const plus = navIcon('plus', 'New thread', () => openComposer());
  const label = NAV.find(n => n[0] === tab)[1];
  mount(h('main', { class: 'screen' }, bar({ mid: label, end: [plus] }), h('h1', { class: 'title' }, label), sub, composerSlot, waitEl, content));
  const paintWait = () => tab === 'threads' && paintOutbox(waitEl, id, threads);
  paintWait(); onOutbox(() => { paintWait(); if (outbox.list().some(e => e.sent && !e.tid)) load(); });

  function openComposer(project, focus = true) {
    if (tab !== 'threads') return void (location.hash = `#/d/${encodeURIComponent(id)}?new=${encodeURIComponent(project ?? '')}`); // the form belongs to Threads, not above the accounts
    // projects used by recent threads lead the picker
    const recent = [...new Set((threads ?? []).map(t => t.project?.name).filter(Boolean))].slice(0, 5);
    composerSlot.replaceChildren(newThreadForm(id, projects ?? [], project, () => { saved.set(`${id}/new`, ''); composerSlot.replaceChildren(); }, recent));
    const box = composerSlot.querySelector('textarea');
    if (box?.value.startsWith('\n')) box.setSelectionRange(0, 0); // a report: the cursor goes on the empty first line
    if (focus) box?.focus();
    if (box && box.value === prepared.get(id)) box.scrollTop = 0; // read from its first line; the cursor stays at the end
  }
  const draw = keptList(content);
  function paint() {
    if (!info) return;
    sub.textContent = `${id} · ${info.os ?? ''} · ${info.running ? `${info.running} running` : 'idle'}${info.remoteControl ? ' · Remote Control on' : ''}`;
    if (tab === 'threads') {
      if (!threads) return;
      paintWait();
      draw(keep => threads.length ? [keptToggle(keep, threads, paint), setKids(keep('group', 0, () => h('div', { class: 'group' })), sortedThreads(keep, threads, (t, f) => keptRow(keep, id, t, [f], () => threadRow(id, t, f))))]
        : [h('div', { class: 'empty' }, h('p', { class: 'big' }, `No threads on ${id} yet`),
          h('p', {}, 'Name a project in plain words, like “fix the camera jitter in battlefield”, and the hub finds the repo.'),
          h('button', { class: 'btn', style: { 'margin-top': '10px' }, onclick: () => openComposer() }, icon('plus', 'sm'), 'New thread'))]);
    } else if (tab === 'projects') {
      if (!projects) return;
      const q = h('input', { type: 'search', placeholder: `Search ${projects.length} projects`, 'aria-label': 'Search projects', autocapitalize: 'off', autocorrect: 'off' });
      const rows = h('div', { class: 'group' });
      const fill = () => {
        const s = q.value.toLowerCase();
        const hits = projects.filter(p => p.name.toLowerCase().includes(s));
        rows.replaceChildren(...(hits.length ? hits.map(p => h('button', { class: 'row', onclick: () => { openComposer(p.name); page.scrollTo({ top: 0, behavior: 'smooth' }); } },
          h('div', { class: 'body' }, h('div', { class: 'name' }, short(p.name)), h('div', { class: 'meta' }, p.name)),
          p.graph ? h('span', { title: 'Has a graphify graph', 'aria-label': 'has graph' }, icon('graph', 'sm')) : null,
          icon('plus', 'chev'))) : [h('div', { class: 'empty' }, h('p', {}, `No project matches “${q.value}”.`))]));
      };
      q.addEventListener('input', fill); fill();
      content.replaceChildren(h('a', { class: 'btn wide', href: `#/d/${encodeURIComponent(id)}/new-project`, style: { 'margin-bottom': '12px', 'text-decoration': 'none' } }, icon('folder', 'sm'), 'Start a project from a folder'),
        h('div', { style: { 'margin-bottom': '10px' } }, q), rows,
        h('button', { class: 'btn quiet wide', style: { 'margin-top': '14px' }, onclick: async e => {
          e.target.disabled = true; try { projects = await api(`${dev(id)}scan`, { method: 'POST' }); toast(`${projects.length} projects`); paint(); } catch (err) { toast(err.message); } e.target.disabled = false;
        } }, icon('refresh', 'sm'), 'Rescan this machine'));
    } else {
      content.replaceChildren(accountsPanel(id, info, next => { info = next; paint(); }),
        h('p', { class: 'hint', style: { 'margin-top': '14px' } },
          'Auto account follows this machine’s account order. An account near the end of its usage window hands over early, and the conversation carries across.'),
        ...(info.remoteControl ? [h('p', { class: 'hint', style: { 'margin-top': '10px' } }, 'Remote Control is running too: Claude app → Code → hub, for interactive approvals.')] : [])); // (replaceChildren would print a null)
    }
  }
  const same = sameAsLast();
  async function load() {
    const revision = statusRevision;
    try {
      const [i, t] = await Promise.all([api(`${dev(id)}info`), api(`${dev(id)}threads`)]);
      info = revision === statusRevision ? i : { ...i, ...infoOf(id) };
      threads = revision === statusRevision ? t : sideThreads[id] ?? t;
      noteInfo(id, info);
      plus.disabled = false;
      if (!projects) projects = await api(`${dev(id)}projects`);
      if ((tab !== 'projects' || !content.querySelector('input[type="search"]')) && !signingIn() && !same([info, threads, projects])) paint();
    } catch (e) {
      if (revision !== statusRevision) return;
      same.reset();
      const d = devicesCache?.find(x => x.id === id);
      content.replaceChildren(h('div', { class: 'error' }, e.status === 503 ? `${id} is offline. Its threads come back when it does.` : e.message));
      if (d?.lastSeen) sub.textContent = `offline · seen ${since(Date.parse(d.lastSeen))}`;
      plus.disabled = true;
    }
  }
  onMachineStatus(id, () => {
    info = infoOf(id); threads = sideThreads[id]; plus.disabled = false;
    if (tab === 'threads' || (tab === 'accounts' && !content.contains(document.activeElement))) paint();
  });
  onShowNight(() => tab === 'threads' && paint());
  if (params.get('new') != null) { [projects, threads] = await Promise.all([api(`${dev(id)}projects`).catch(() => []), api(`${dev(id)}threads`).catch(() => null)]); openComposer(params.get('new') || undefined); } // threads: for the Recent group
  else if (tab === 'threads' && saved.get(`${id}/new`)) { projects = await api(`${dev(id)}projects`).catch(() => []); openComposer(undefined, false); } // an unsent new thread is waiting
  load(); every(5000, load);
}
// ---------- night shift: when it runs, what's next, and the morning report ----------
const hhmm = v => { const [hr, mi] = String(v).split(':').map(Number), d = new Date(); d.setHours(hr, mi, 0, 0); return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
const timeOf = (ms, tz) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: tz || undefined });
const hereZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const zoneOption = z => { // with its offset now ("GMT-5")
  let off = ''; try { off = new Intl.DateTimeFormat('en-US', { timeZone: z, timeZoneName: 'shortOffset' }).formatToParts().find(p => p.type === 'timeZoneName').value; } catch {} // saved on a machine that knows a newer zone
  return { value: z, label: `${z.split('/').slice(1).join(' / ').replace(/_/g, ' ') || z} · ${off}`, group: z.includes('/') ? z.split('/')[0] : 'Other', find: `${z} ${off}` };
};
let zoneOpts = null; // every time zone the browser knows (400+, 0.2 s on a phone), built once, when the list is first opened
const zoneOptions = () => zoneOpts ??= (Intl.supportedValuesOf?.('timeZone') ?? [hereZone()]).map(zoneOption);
function nightLine(b) {
  if (!b) return '';
  return { off: 'Off', scheduled: `${hhmm(b.sleep)} to ${hhmm(b.wake)}`, starting: 'Starting', working: `Working: ${b.step}`,
    waiting: `Waiting for usage${b.waiting ? ` until ${timeOf(b.waiting)}` : ''}`, blocked: b.blocked?.offline ? `Paused: no internet since ${timeOf(b.blocked.since, b.zone)}` : `Paused${b.blocked ? ` until ${timeOf(b.blocked.retryAt, b.zone)}` : ''}`, reported: 'Morning report ready' }[b.state] ?? '';
}
const STEP_WORD = { done: 'Done', failed: 'Failed', running: 'Working', queued: 'Up next', skipped: 'Not reached', stopped: 'Stopped' };
const stepDot = s => s.ranOut ? 'warn' : ({ done: 'on', failed: 'bad', running: 'run' })[s.status] ?? '';
const pts = x => [x.five ? `${x.five} pts of 5-hour` : null, x.week ? `${x.week} pts of weekly` : null].filter(Boolean).join(' · ');
function nightScreen(id, params) {
  const key = params.get('key'); // an earlier night: pushed on top of the tab, its report alone
  const sub = h('p', { class: 'subtitle' }, '');
  const content = h('div', {}, h('div', { class: 'skel' }), h('div', { class: 'skel' }));
  const title = h('h1', { class: 'title' }, key ? 'Night shift' : 'Night');
  mount(h('main', { class: 'screen' }, bar(key ? { back: { href: `#/d/${encodeURIComponent(id)}/night`, label: 'Night' }, mid: 'Report' } : { mid: 'Night' }), title, sub, content));
  let data = null, projects = null, editing = null, serving = selfId(); // editing: the task open for editing; serving: the machine serving this app (only it can show a night's preview)
  let zoneSynced = false, checks = null, shown = '', ticks = 0; // ticks: goes up when a For-you tick is sent and saved; checks: the last "ready for tonight?" answer; shown: what the screen last painted
  const retrying = new Set();
  const open = new Set(); // steps opened, kept across repaints
  let picking = null, daysSaved = Promise.resolve(), daysSaving = 0; // picking: the row whose nights are open (a task's id or a built-in's kind); daysSaved: the last save, so quick taps arrive in order; daysSaving: how many are on their way
  let answered = Promise.resolve(), answering = 0; // the same for Yes and No on a question
  let asking = null; // the night whose Merge now question is open
  // 'Sort them' on Loose ends: { queue: ids in order, answers: [{ x, kind, was }], why: id → what the hub said when it refused, at: when this card came, draw }
  let sorting = null;
  const toCard = () => content.querySelector('.sort .btn')?.focus({ preventScroll: true });
  const draft = `${id}/night`;
  // every change shows at once: repaint from what we know, then from what the hub says
  async function call(path, opts) { try { const r = await api(`${dev(id)}night${path}`, opts); await load(true); check(); return r ?? true; } catch (e) { toast(e.message); await load(true); return null; } }
  // on open, after a change and on Check again; not every 5 s (it reads git and the disk). A hub without it shows no card.
  async function check(now = false) { checks = await api(`${dev(id)}night/check`).catch(() => null); if (now || idle()) repaint(); }
  const CHECK_DOT = { true: 'on', warn: 'warn', false: 'bad' };
  function readiness(b) { // before tonight only: not while it works or on a morning report
    if (!checks || !['off', 'scheduled'].includes(b.state)) return [];
    const worst = checks.checks.some(c => c.ok === false) ? false : checks.checks.some(c => c.ok === 'warn') ? 'warn' : true;
    const again = h('button', { class: 'btn quiet sm', type: 'button', onclick: e => { e.target.disabled = true; e.target.textContent = 'Checking…'; check(true); } }, 'Check again');
    return [h('div', { class: 'group checks' }, h('div', { class: 'row' }, h('span', { class: `dot ${CHECK_DOT[worst]}`, 'aria-hidden': 'true' }),
      h('div', { class: 'body' }, h('div', { class: 'name' }, { true: 'Ready for tonight', warn: 'Almost ready', false: 'Not ready yet' }[worst]),
        h('div', { class: 'meta num' }, `Checked ${timeOf(checks.at)}`)), again),
      worst === true ? null : checks.checks.map(c => h('div', { class: 'row top' }, h('span', { class: `dot ${CHECK_DOT[c.ok]}`, 'aria-hidden': 'true' }),
        h('div', { class: 'body' }, h('div', { class: 'name wrap' }, c.label, h('span', { class: 'sr' }, { true: ': ok', warn: ': look at this', false: ': not ready' }[c.ok])), h('div', { class: 'meta wrap' }, c.detail),
          ...(c.signIn ?? []).map(s => signInBox(id, s.account, s.command, () => { load(true); check(true); }))))))];
  }
  const machines = h('div', { class: 'mfilter night-m', role: 'group', 'aria-label': 'Machine', hidden: true });
  if (!key) content.before(machines);
  async function paintMachines() { // which machine's night shift this is; the one that works at night shows a dot
    const hubs = (await api('devices').catch(() => devicesCache ?? [])).filter(d => d.hub).sort((a, b) => b.self - a.self || a.id.localeCompare(b.id));
    machines.hidden = hubs.length < 2;
    machines.replaceChildren(...hubs.map(d => h('a', { class: 'chip', href: `#/d/${encodeURIComponent(d.id)}/night`, 'aria-current': d.id === id ? 'page' : null },
      h('span', { class: `dot${d.info?.night?.state === 'working' ? ' run' : d.info?.night?.enabled ? ' on' : ''}`, 'aria-hidden': 'true' }), d.id,
      d.info?.night?.enabled ? h('span', { class: 'sr' }, ' (night shift on)') : null)));
    return hubs;
  }

  const setting = body => { Object.assign(data.settings, body); paint(); return call('/settings', { method: 'PUT', body }); };
  async function turnOn(on) {
    if (!(await setting({ enabled: on })) || !on) return;
    // one machine works at night: the others would spend the same accounts on the same work
    for (const d of (await paintMachines()).filter(d => d.id !== id && d.info?.night?.enabled))
      api(`${dev(d.id)}night/settings`, { method: 'PUT', body: { enabled: false } }).then(() => { toast(`Turned it off on ${d.id}`); paintMachines(); }).catch(e => toast(`Couldn’t turn it off on ${d.id}: ${e.message}`));
  }
  function schedule(s, b) {
    const time = k => h('input', { type: 'time', value: s[k], 'aria-label': k === 'sleep' ? 'Sleep' : 'Wake up', onchange: e => e.target.value && setting({ [k]: e.target.value }) });
    const capVal = h('span', { class: 'num' }, `${s.cap}%`);
    const cap = h('input', { type: 'range', class: 'slider', min: 10, max: 100, step: 5, value: s.cap, 'aria-label': 'Usage cap', 'aria-valuetext': `${s.cap}%`, style: { '--p': `${(s.cap - 10) / 0.9}%` },
      oninput: e => { capVal.textContent = `${e.target.value}%`; e.target.setAttribute('aria-valuetext', `${e.target.value}%`); e.target.style.setProperty('--p', `${(e.target.value - 10) / 0.9}%`); },
      onchange: e => { // saved quietly: a repaint would pull the slider out from under a drag or the arrow keys
        data.settings.cap = Number(e.target.value);
        api(`${dev(id)}night/settings`, { method: 'PUT', body: { cap: data.settings.cap } }).catch(err => { toast(err.message); load(true); });
      } });
    const auto = '\u0000auto', byItself = { value: auto, label: `Automatic · ${(s.tzAuto !== false && s.tz) || hereZone()}`, find: hereZone() };
    const zone = picker({ label: 'Time zone', placeholder: 'Search time zones', value: s.tzAuto !== false ? auto : s.tz,
      options: [byItself, ...(s.tzAuto !== false ? [] : [zoneOption(s.tz)])], all: () => [byItself, ...zoneOptions()],
      onPick: v => setting(v === auto ? { tzAuto: true, tz: hereZone() } : { tzAuto: false, tz: v }) });
    const working = ['starting', 'working', 'waiting', 'blocked'].includes(b.state);
    return [h('h2', { class: 'section' }, 'Schedule'), h('div', { class: 'group' },
      h('label', { class: 'row' }, h('div', { class: 'body' }, h('div', { class: 'name' }, 'Work while I sleep'),
        h('div', { class: 'meta wrap' }, s.enabled ? `${id} works every night. Switch it on for another machine to move it there.` : `Off on ${id}. Only one machine works at night.`)),
        h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: s.enabled, onchange: e => turnOn(e.target.checked) })),
      h('div', { class: 'row pair' }, field('Sleep', time('sleep')), field('Wake up', time('wake'))),
      h('div', { class: 'row col' }, pickField('Time zone', zone)),
      h('div', { class: 'row col' }, h('div', { class: 'slider-h' }, h('span', {}, 'Usage cap'), capVal), cap,
        h('p', { class: 'hint' }, 'A usage window that refills before you wake up can be used to the end. Any other stops at this cap, so your day starts with room.'))),
      h('button', { class: `btn ${working ? 'danger' : 'quiet'} wide gap`, onclick: e => { e.target.disabled = true; call(working ? '/stop' : '/start', { method: 'POST' }); } },
        working ? 'Stop and write the report' : `Start now, until ${hhmm(s.wake)}`)];
  }
  // one task list per project; the hub repo and "no project" are the same list
  const HUB_LIST = 'This setup and the hub';
  const listOf = t => (t.repo && t.repo !== data.hub ? t.project : '');
  const projPicker = (value, onPick) => picker({ label: 'Project', placeholder: 'Search projects', value,
    options: [{ value: '', label: HUB_LIST }, ...projectOptions((projects ?? []).filter(p => p.path !== data.hub))], onPick });
  // a task that needs one account (say the one with Gmail connected) waits for it and never runs on another
  const acctPicker = value => picker({ label: 'Account', value: value ?? '', options: [{ value: '', label: 'Any account' }, ...(data.accounts ?? []).map(a => ({ value: a.id, label: a.label }))] });
  const out = t => !!t.account && !!data.accounts?.find(a => a.id === t.account)?.signedOut, metaOf = t => `meta${out(t) ? ' wrap' : ''}`; // the reason is never cut off
  const runsOn = t => !t.account ? null : out(t) ? `Waits for ${acctLabel(t.account)}, signed out` : `Runs on ${acctShort(t.account)}`;
  function addForm(every = false) {
    const dkey = every ? `${draft}/every` : draft, list = every ? 'recurring' : 'tasks';
    const text = h('textarea', { rows: 2, placeholder: every ? 'Something to do every night' : 'Something to do tonight', 'aria-label': every ? 'New recurring task' : 'New task', oninput: () => saved.set(dkey, text.value) });
    text.value = saved.get(dkey);
    const proj = projPicker(store.get(`hub.night.proj.${id}`, ''), v => store.set(`hub.night.proj.${id}`, v)), acct = acctPicker();
    const form = h('form', { class: 'new', onsubmit: async e => {
      e.preventDefault();
      const words = text.value.trim();
      if (!words) return text.focus();
      saved.set(dkey, '');
      data[list].push({ id: `new-${Date.now()}`, title: words.replace(/\s+/g, ' ').slice(0, 120), source: 'you', status: 'queued', on: true, project: proj.value || undefined, repo: proj.value ? 'pending' : undefined, account: acct.value || undefined });
      paint(); // there at once; the hub's copy replaces it a moment later
      if (!(await call(`/${list}`, { method: 'POST', body: { text: words, project: proj.value || undefined, account: acct.value || undefined } }))) saved.set(dkey, words);
    } }, text, h('div', { class: 'new-acts top' }, h('div', { class: 'grow picks' }, proj.el, acct.el), h('button', { class: 'btn', type: 'submit' }, icon('plus', 'sm'), 'Add')));
    text.addEventListener('keydown', e => sendKey(e, form));
    return form;
  }
  function editor(t, every = false) {
    const list = every ? 'recurring' : 'tasks', mine = every || t.source === 'you';
    const name = mine ? null : h('input', { type: 'text', value: t.title, 'aria-label': 'Name' });
    const text = h('textarea', { rows: mine ? 3 : 6, 'aria-label': mine ? 'Task' : 'Instructions for the agent' });
    text.value = t.prompt ?? t.title;
    const proj = projPicker(listOf(t)), acct = acctPicker(t.account);
    const save = h('button', { class: 'btn sm', type: 'submit' }, 'Save');
    const form = h('form', { class: 'new edit', onsubmit: async e => {
      e.preventDefault();
      if (!text.value.trim()) return text.focus();
      save.disabled = true;
      Object.assign(t, { title: mine ? text.value.trim().replace(/\s+/g, ' ').slice(0, 120) : name.value.trim() || t.title, prompt: text.value, project: proj.value || undefined, account: acct.value || undefined });
      editing = null; paint();
      await call(`/${list}/${t.id}`, { method: 'PATCH', body: { text: text.value, project: proj.value, account: acct.value, ...(mine ? {} : { title: name.value }) } });
    } }, name ? field('Name', name) : null, field(mine ? 'Task' : 'Instructions for the agent', text), pickField('Project', proj), pickField('Account', acct),
      h('div', { class: 'new-acts' }, h('button', { class: 'btn danger sm', type: 'button', onclick: () => { data[list] = data[list].filter(x => x !== t); editing = null; paint(); call(`/${list}/${t.id}`, { method: 'DELETE' }); } }, 'Remove'),
        h('span', { class: 'grow' }), h('button', { class: 'btn quiet sm', type: 'button', onclick: () => { editing = null; paint(); } }, 'Cancel'), save));
    text.addEventListener('keydown', e => sendKey(e, form));
    return form;
  }
  // Try again or Remove on a failed task: on screen at once, and back with the hub's reason when it refuses
  let settledAt = 0;
  const settleFailed = async (t, again) => {
    const now = performance.now(), fast = now - settledAt < 500, at = data.failed.indexOf(t);
    settledAt = now;
    if (fast || at < 0) return; // the next row slides under the finger, so a double tap (or a held Enter) would settle that one too
    if (!again && heldTick()) { // its button goes away: focus to the row beside it
      const all = [...content.querySelectorAll('.uplist [data-line]')].filter(x => !x.dataset.line.endsWith(':x')), i = all.findIndex(x => x.dataset.line === `task:${t.id}`);
      (all[i + 1] ?? all[i - 1])?.focus({ preventScroll: true });
    }
    data.failed.splice(at, 1);
    if (again) data.tasks.push({ ...t, status: 'queued', failedWhy: undefined });
    answering++; ticks++; // as in answer(): no poll may paint the old row back
    repaint();
    try { await api(`${dev(id)}night/tasks/${t.id}`, again ? { method: 'PATCH', body: { status: 'queued' } } : { method: 'DELETE' }); }
    catch (err) {
      toast(err.message);
      data.tasks = data.tasks.filter(x => x.id !== t.id); data.failed.splice(at, 0, t);
      if (idle()) repaint();
    }
    ticks++; shown = ''; if (!--answering) load();
    check();
  };
  function backlog(tasks, failed = []) { // failed: none from an older hub
    const lists = new Map();
    for (const t of [...tasks, ...failed]) { const k = listOf(t); if (!lists.has(k)) lists.set(k, []); lists.get(k).push(t); }
    const order = [...lists.keys()].sort((a, b) => (a !== '') - (b !== '') || short(a).localeCompare(short(b)));
    const failedRow = t => {
      const btn = (label, k, again) => h('button', { class: 'btn quiet sm', type: 'button', 'data-line': `task:${t.id}${k}`, 'aria-label': `${label}: ${t.title}`, onclick: () => settleFailed(t, again) }, label);
      return h('div', { class: 'row top tfail' }, h('div', { class: 'body' }, h('div', { class: 'name' }, t.title),
        h('div', { class: 'meta' }, joinDots([h('span', { class: 'sw failed' }, t.night ? `Failed on ${shortDay(t.night)}` : 'Failed'), t.failedWhy])),
        h('div', { class: 'acts-row' }, btn('Try again', '', true), btn('Remove', ':x', false))), h('span', { class: 'dot bad', 'aria-hidden': 'true' }));
    };
    const row = t => t.status === 'failed' ? failedRow(t) : t.id === editing ? editor(t) : h('button', { class: 'row', type: 'button', 'data-line': `task:${t.id}`, disabled: t.status === 'running' || t.id.startsWith('new-'),
      onclick: () => { editing = t.id; paint(); content.querySelector('form.edit textarea')?.focus(); } },
      h('div', { class: 'body' }, h('div', { class: 'name' }, t.title),
        h('div', { class: metaOf(t) }, [t.status === 'running' ? 'Working on it now' : t.source === 'you' ? 'Yours' : 'Agent idea', t.left && t.status !== 'running' ? 'ran out of time, carries on next' : null, runsOn(t), t.status !== 'running' && t.source !== 'you' ? t.why : null].filter(Boolean).join(' · '))),
      t.status === 'running' ? h('span', { class: 'dot run', 'aria-hidden': 'true' }) : icon('edit', 'sm'));
    return [h('h2', { class: 'section' }, 'Up next'), addForm(),
      ...order.flatMap(k => [h('h3', { class: 'sub' }, k ? short(k) : HUB_LIST, (n => n ? h('span', { class: 'num' }, ` · ${n}`) : null)(lists.get(k).filter(t => t.status !== 'failed').length)), h('div', { class: 'group uplist' }, lists.get(k).map(row))]),
      h('p', { class: 'hint gap' }, 'For tonight only, done once. Yours go first; tap one to change it or move it to another project. The agents’ own ideas land here too. One that failed stays at the end of its list until you try it again or remove it.')];
  }
  // the line under a repeating row: its nights in words, opening seven day buttons. A hub from before this sends no evening and gets no line.
  function nights(x, k, name, save) {
    if (data.evening === undefined) return null;
    const isOpen = picking === k, days = x.days ?? WEEK, next = x.on && nextNight(x.days, data.evening);
    const pick = async d => {
      const now = days.includes(d) ? days.filter(y => y !== d) : [...days, d];
      if (!now.length) return toast('Keep at least one night, or switch it off.');
      x.days = now.length === 7 ? undefined : now;
      ticks++; daysSaving++; // no poll may paint the old nights back until every tap is saved
      repaint();
      await (daysSaved = daysSaved.then(() => save(now)).catch(e => toast(e.message)));
      if (!--daysSaving) { ticks++; load(true); check(); }
    };
    return h('div', { class: 'nights' },
      h('button', { class: 'act', type: 'button', 'data-nights': k, disabled: k.startsWith('new-'), 'aria-expanded': String(isOpen), 'aria-label': `${nightsText(x.days)}${next ? `, next: ${next}` : ''}. Choose nights for ${name}`, onclick: () => { picking = isOpen ? null : k; repaint(); } },
        [nightsText(x.days), next && `Next: ${next}`].filter(Boolean).join(' · '), icon('chev', `xs chev${isOpen ? ' down' : ''}`)),
      isOpen ? h('div', { class: 'days', role: 'group', 'aria-label': `Nights for ${name}` }, WEEK.map(d => h('button', { class: 'chip', type: 'button', 'data-nights': `${k}/${d}`, 'aria-pressed': String(days.includes(d)), 'aria-label': `${DAY_NAMES[d]} night`, onclick: () => pick(d) }, DAY_NAMES[d].slice(0, 3)))) : null);
  }
  // what repeats: your recurring tasks, then the built-in steps; each can be paused without deleting it
  function everyNight() {
    const sw = (on, label, onchange) => h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: on, 'aria-label': label, onchange });
    const mine = data.recurring.map(t => t.id === editing ? editor(t, true) : h('div', {}, h('div', { class: `row${t.on ? '' : ' dim'}` },
      h('button', { class: 'row-main', type: 'button', disabled: t.id.startsWith('new-'), onclick: () => { editing = t.id; paint(); content.querySelector('form.edit textarea')?.focus(); } },
        h('div', { class: 'body' }, h('div', { class: 'name' }, t.title), h('div', { class: metaOf(t) }, [runsOn(t), listOf(t) ? short(listOf(t)) : HUB_LIST, t.on ? null : 'paused'].filter(Boolean).join(' · ')))),
      sw(t.on, t.title, e => { t.on = e.target.checked; paint(); call(`/recurring/${t.id}`, { method: 'PATCH', body: { on: t.on } }); })), nights(t, t.id, t.title, days => api(`${dev(id)}night/recurring/${t.id}`, { method: 'PATCH', body: { days } }))));
    const built = data.builtins.map(b => h('div', {}, h('div', { class: `row${b.on ? '' : ' dim'}` },
      h('div', { class: 'body' }, h('div', { class: 'name' }, b.title), h('div', { class: 'meta wrap' }, b.desc)),
      sw(b.on, b.title, e => { b.on = e.target.checked; setting({ skip: data.builtins.filter(x => !x.on).map(x => x.kind) }); })),
      nights(b, b.kind, b.title, () => api(`${dev(id)}night/settings`, { method: 'PUT', body: { days: Object.fromEntries(data.builtins.filter(x => x.days).map(x => [x.kind, x.days])) } }))));
    return [h('h2', { class: 'section' }, 'Repeating'), addForm(true),
      mine.length ? h('div', { class: 'group' }, mine) : null,
      h('h3', { class: 'sub' }, 'Built in'), h('div', { class: 'group' }, built),
      h('p', { class: 'hint gap' }, 'These run after your tasks for tonight, on the nights you choose. Switch one off to skip it until you switch it back on.')];
  }
  function stepRow(s, tz, keep, retryKey) { // keep: the Keep switch for a step that made code changes; retryKey: the night to try a failed step of again
    const t0 = s.startedAt ? `${timeOf(s.startedAt, tz)}${s.endedAt ? `–${timeOf(s.endedAt, tz)}` : ''}` : null;
    const ch = s.commit?.commits ? `${s.commit.files ?? 0} ${s.commit.files === 1 ? 'file' : 'files'} +${s.commit.add ?? 0} −${s.commit.del ?? 0}${keep && !keep.checked ? ' · left out' : ''}` : s.status === 'done' ? 'no code changes' : null;
    const said = ['done', 'failed', 'stopped'].includes(s.status) ? stepLine(s.summary) : ''; // finished: what came out of it, or why it failed
    const body = () => h('div', { class: 'nbody' },
      (s.assumptions ?? []).length ? h('details', { class: 'assumptions' }, h('summary', {}, 'Assumptions'), h('ul', {}, s.assumptions.map(x => h('li', {}, x)))) : null,
      s.summary ? prose(s.summaryBody ?? s.summary) : h('p', { class: 'hint' }, s.status === 'running' ? 'Working on it. The thread shows it live.' : 'No summary.'),
      s.commit?.error ? h('p', { class: 'hint bad' }, s.commit.error) : null,
      (s.notes ?? []).length ? h('ul', { class: 'hint' }, s.notes.map(n => h('li', {}, n))) : null,
      (s.files ?? []).length ? h('div', { class: 'shots' }, s.files.map(f => h('a', { href: `#/d/${encodeURIComponent(id)}/file?path=${encodeURIComponent(f.stored)}${s.repo ? `&repo=${encodeURIComponent(s.repo)}` : ''}&back=${encodeURIComponent(location.hash)}` },
        f.image ? h('img', { src: `/api/${dev(id)}fs/raw?path=${encodeURIComponent(f.stored)}`, alt: f.caption ?? f.name, loading: 'lazy' }) : h('span', { class: 'fileln' }, icon('file', 'sm'), f.name),
        f.caption ? h('span', { class: 'cap' }, f.caption) : null))) : null,
      s.spent && pts(Object.values(s.spent).reduce((a, x) => ({ five: a.five + x.five, week: a.week + x.week }), { five: 0, week: 0 })) ? h('p', { class: 'hint num' }, `Usage: ${Object.entries(s.spent).filter(([, x]) => x.five || x.week).map(([p, x]) => `${acctShort(p)} ${pts(x)}`).join(' · ')}`) : null,
      s.threadId ? h('a', { class: 'act', href: `#/d/${encodeURIComponent(id)}/t/${s.threadId}` }, icon('chat', 'sm'), 'Open the thread') : null,
      retryKey ? h('button', { class: 'btn quiet sm', type: 'button', disabled: retrying.has(s.id), onclick: async e => {
        e.stopPropagation(); retrying.add(s.id); paint();
        try { await api(`${dev(id)}night/retry`, { method: 'POST', body: { key: retryKey, id: s.id } }); }
        catch (err) { retrying.delete(s.id); toast(err.message); paint(); }
      } }, retrying.has(s.id) ? 'Retrying…' : 'Try again') : null);
    const eager = open.has(s.id) || s.status === 'running';
    if (eager) open.add(s.id);
    const d = h('details', { class: 'nstep', open: eager, ontoggle: () => {
      if (d.open) { open.add(s.id); if (!d.querySelector('.nbody')) d.append(body()); }
      else open.delete(s.id);
    } },
      h('summary', { class: `row${keep && !keep.checked ? ' dim' : ''}` }, h('span', { class: `dot ${stepDot(s)}` }),
        h('div', { class: 'body' }, h('div', { class: 'name' }, s.title), said ? h('div', { class: 'meta snip said' }, said) : null,
          h('div', { class: `meta num${s.waitingFor || (s.status === 'queued' && out(s)) ? ' wrap' : ''}` }, ...joinDots([h('span', { class: `sw ${s.ranOut ? 'ranout' : s.status}` }, s.ranOut ? RAN_OUT : STEP_WORD[s.status] ?? s.status), s.waitingFor ? `waiting for ${acctLabel(s.waitingFor)}${s.waitingWhy ? `, ${s.waitingWhy}` : ''}` : s.status === 'queued' ? runsOn(s) : null, t0, ...(s.accounts ?? []).map(acctShort), ch]))),
        keep, icon('chev', 'chev')),
      eager ? body() : null);
    return d;
  }
  // what the steps said only the owner can do: Do it fills in a new thread (never sends); the hub keeps the ticks, so every
  // device shows the same (a night from before run.forYou has one line per step and ticks saved in this browser);
  // Not now is kept by the hub (night/declined.json) for 2 weeks, and the night steps are told not to raise it again
  // Loose ends: undated items of earlier nights still open (the hub's loose.json), in the same rows. acted: ticked or skipped on
  // this visit, so the row stays and can be undone
  const acted = new Set();
  const nightDay = k => new Date(`${k.slice(0, 10)}T12:00`).toLocaleDateString([], { month: 'short', day: 'numeric' });
  function forYou(r) {
    const shared = !!r.forYou, tickKey = `hub.forYou.${r.key}`;
    const items = r.forYou ?? r.steps.flatMap(s => (s.forYou ?? []).map((x, i) => ({ ...x, from: [s.title], lines: [`${s.id}:${i}`] })));
    const loose = (data.loose ?? []).map(x => ({ ...x, src: x, lines: [`loose:${x.id}`], from: [`since ${nightDay(x.first)}, raised ${x.nights === 1 ? 'once' : `${x.nights} nights`}`] }));
    if (!items.length && !loose.length) return [];
    const ticked = new Set((() => { try { return shared ? Object.keys(r.ticks ?? {}) : JSON.parse(localStorage.getItem(tickKey)) ?? []; } catch { return []; } })());
    const isTicked = x => x.src ? !!x.src.done : x.lines.some(k => ticked.has(k)), mark = (x, on) => { if (x.src) x.src.done = on; else { x.lines.forEach(k => ticked.delete(k)); if (on) ticked.add(x.lines[0]); } recount(); };
    const tick = async (x, box) => {
      const on = box.checked, show = v => { mark(x, v); box.checked = v; box.closest('.row').classList.toggle('dim', v || isDeclined(x) || !!yesOf(x)); };
      if (x.src) acted.add(x.id);
      show(on);
      if (x.src) {
        ticks++;
        try { await api(`${dev(id)}night/loose`, { method: 'POST', body: { id: x.id, done: on } }); } catch (err) { toast(err.message); show(!on); }
        ticks++; return;
      }
      if (!shared) { try { ticked.size ? localStorage.setItem(tickKey, JSON.stringify([...ticked])) : localStorage.removeItem(tickKey); } catch {} return; }
      ticks++; // a poll that left before this answer must not paint the old tick back
      try { r.ticks = (await api(`${dev(id)}night/tick`, { method: 'POST', body: { key: r.key, id: x.id, done: on } })).ticks; }
      catch (err) { toast(err.message); show(!on); }
      ticks++;
    };
    const declinedOf = x => (data.declined ?? []).find(d => sameLine(d, x)), isDeclined = x => !!declinedOf(x);
    const yesOf = x => x.settledBy ? null : (data.yes ?? []).find(d => sameLine(d, x));
    const write = (x, text) => { prepare(id, text); location.hash = `#/d/${encodeURIComponent(id)}?new=${encodeURIComponent((projects ?? []).find(p => p.path === x.repo)?.name ?? '')}`; };
    const askAbout = x => { used('do-it'); write(x, x.action); };
    const applied = x => { if (!isTicked(x)) { const box = rows.get(x).querySelector('.check input'); box.checked = true; tick(x, box); } };
    const setDeclined = async (e, x, days) => {
      e.target.disabled = true;
      if (days) used('not-now');
      if (x.src) acted.add(x.id);
      try {
        const { declined } = await api(`${dev(id)}night/decline`, { method: 'POST', body: { action: x.action, days } });
        data.declined = [...declined.filter(d => sameLine(d, x)), ...(data.declined ?? []).filter(d => !sameLine(d, x))]; // only this line: a No tapped a moment ago may not be saved yet
        redraw(x);
      } catch (err) { toast(err.message); e.target.disabled = false; }
    };
    const rows = new Map(); // item → its row on screen
    // an answered line's rows again; after a tap on its buttons, focus goes to the first button there now
    const redraw = (x, focus = true) => {
      for (const [y, el] of [...rows]) if (y === x || sameLine(y, x)) { el.replaceWith(row(y)); if (y === x && focus) rows.get(y).querySelector('.acts-row .btn')?.focus({ preventScroll: true }); }
      recount();
    };
    // Yes puts a question on the night list, No keeps the nights from asking again, null takes either back (POST /api/night/answer).
    // It shows at once; when the hub refuses, the line goes back to how it was
    const answer = (x, to) => {
      const was = { declined: (data.declined ?? []).filter(d => sameLine(d, x)), yes: data.yes.filter(d => sameLine(d, x)) }, n = x.asked = (x.asked ?? 0) + 1;
      const show = (v, focus) => { for (const k of ['declined', 'yes']) data[k] = [...v[k], ...(data[k] ?? []).filter(d => !sameLine(d, x))]; redraw(x, focus); };
      const line = { action: x.action, also: x.also, repo: x.repo };
      if (to) used('yes-no');
      if (x.src) acted.add(x.id);
      show({ declined: to === 'no' ? [{ ...line, no: true }] : [], yes: to === 'yes' ? [{ ...line, status: 'queued' }] : [] });
      answering++; ticks++; // ticks: a poll that left before this must not paint the old answer back
      answered = answered.then(async () => { // in the order they were tapped
        try { await api(`${dev(id)}night/answer`, { method: 'POST', body: { ...(!x.src && { key: r.key }), id: x.src ? x.id : x.lines[0], answer: to } }); }
        catch (err) { toast(err.message); if (n === x.asked) show(was, rows.get(x).contains(document.activeElement)); } // a later tap on this line decides instead
        ticks++; shown = ''; if (!--answering) load(); // Up next too, and what a repaint in between may have drawn
      });
    };
    // a Loose ends row the night joined from several: '3 joined' in its meta line opens their wordings, and Split
    const joinedBtn = x => h('button', { type: 'button', 'aria-expanded': String(open.has(`joined:${x.id}`)), 'aria-label': `${x.joined.length} joined: ${x.action}`, onclick: () => {
      const k = `joined:${x.id}`; open.has(k) ? open.delete(k) : open.add(k);
      rows.get(x).replaceWith(row(x)); rows.get(x).querySelector('.up-meta button').focus({ preventScroll: true });
    } }, `${x.joined.length} joined`, icon('chev', `xs chev${open.has(`joined:${x.id}`) ? ' down' : ''}`));
    const splitBtn = x => h('button', { class: 'btn quiet sm', 'aria-label': `Split: ${x.action}`, onclick: async e => {
      e.target.disabled = true;
      try { const { count } = await api(`${dev(id)}night/loose/split`, { method: 'POST', body: { id: x.id } }); toast(`Split into ${count}`); ticks++; await load(true); } catch (err) { toast(err.message); e.target.disabled = false; }
    } }, 'Split');
    const row = x => {
      const skip = x.settledBy ? null : declinedOf(x), yes = yesOf(x), no = !!skip || !!yes, asks = !x.settledBy && !!data.yes && yesNo(x.action), spread = !!x.joined && open.has(`joined:${x.id}`), [label, go] = mainAct(x, text => write(x, text)), job = label !== 'Do it';
      const [openBtn, appliedBtn] = no ? [] : linkButtons(x, x.lines[0], { tick: x.settledBy ? null : () => applied(x), write: text => write(x, text) });
      const el = h('div', { class: `row top${no || isTicked(x) ? ' dim' : ''}` },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: isTicked(x), 'data-line': x.lines[0], 'aria-label': `Done: ${x.action}`, onchange: e => tick(x, e.target) })),
        h('div', { class: 'body' }, h('div', { class: 'name' }, x.action), h('div', { class: `meta${x.joined || (asks && !no) ? ' up-meta' : ''}` }, yes ? { queued: 'Yes: on the night list', running: 'Yes: the night is working on it', done: 'Yes: the night has worked on it' }[yes.status]
          : skip ? (skip.no ? 'No: the nights won’t ask again' : 'Skipped for 2 weeks') : x.settledBy ? `Sorted by: ${x.settledBy}` : x.from.length > 1 ? `${x.from.length} steps: ${x.from.join(', ')}` : x.from[0], x.joined ? joinedBtn(x) : null,
            asks && !no ? h('button', { type: 'button', 'aria-label': `Ask about it: ${x.action}`, onclick: () => askAbout(x) }, 'Ask about it', icon('chev', 'xs chev')) : null),
          spread ? h('div', { class: 'up-also' }, h('p', {}, `Joined from ${x.joined.length} that ask for the same thing:`), h('ul', {}, x.joined.map(w => h('li', {}, w.action)))) : null,
          h('div', { class: `acts-row${asks || skip?.no || yes || openBtn || job ? ' yn' : ''}` }, openBtn, yes ? (yes.status === 'done' ? null : h('button', { class: 'btn quiet sm', type: 'button', 'data-line': `${x.lines[0]}:yn0`, 'aria-label': `Undo yes: ${x.action}`, onclick: () => answer(x, null) }, 'Undo'))
            : skip?.no ? h('button', { class: 'btn quiet sm', type: 'button', 'data-line': `${x.lines[0]}:yn0`, 'aria-label': `Undo no: ${x.action}`, onclick: () => answer(x, null) }, 'Undo')
            : no ? h('button', { class: 'btn quiet sm', 'aria-label': `Undo not now: ${x.action}`, onclick: e => setDeclined(e, x, 0) }, 'Undo')
            : asks ? [['Yes', () => answer(x, 'yes')], ['No', () => answer(x, 'no')], ['Not now', e => setDeclined(e, x, 14)]].map(([label, onclick], i) => h('button', { class: 'btn quiet sm', type: 'button', 'data-line': `${x.lines[0]}:yn${i}`, 'aria-label': `${label}: ${x.action}`, onclick }, label))
            : [h('button', { class: 'btn quiet sm', 'aria-label': `${label}: ${x.action}`, onclick: go }, label), x.settledBy ? null : h('button', { class: 'btn quiet sm', 'aria-label': `Not now: ${x.action}`, onclick: e => setDeclined(e, x, 14) }, 'Not now')], spread ? splitBtn(x) : null, appliedBtn)));
      rows.set(x, el); return el;
    };
    const todo = items.filter(x => !x.settledBy && !x.optional), nice = items.filter(x => !x.settledBy && x.optional), sorted = items.filter(x => x.settledBy);
    const fold = (k, name, kids) => { const d = h('details', { class: 'nstep', open: open.has(k), ontoggle: () => (d.open ? open.add(k) : open.delete(k)) },
      h('summary', { class: 'row' }, h('div', { class: 'body' }, name), icon('chev', 'chev')), kids); return d; };
    const isOpen = x => !x.settledBy && !isTicked(x) && !isDeclined(x) && !yesOf(x);
    const listEnds = () => loose.filter(x => acted.has(x.id) || (!isTicked(x) && !isDeclined(x))).sort((a, b) => !!a.settledBy - !!b.settledBy), endsName = h('div', { class: 'name' }), niceName = h('div', { class: 'name' });
    let ends = listEnds();
    function recount() { for (const [el, name, xs] of [[endsName, 'Loose ends', ends], [niceName, 'Nice to do', nice]]) el.textContent = `${name} (${xs.filter(isOpen).length || 'all sorted'})`; }
    recount();
    // 'Sort them': Loose ends one card at a time instead of the list. An answer shows the next card at once and is sent after it; the ones the
    // hub refuses come back first, with its reason. sorting outlives a repaint, so what is on screen is always worked out from it
    let endsFold = null;
    const roundKey = `hub.sort.${id}`; // when this device began going through them, in the hub's time: a line kept since then isn't asked again until he got to the end
    const endsKids = () => sorting ? [sortCard()] : [loose.filter(isOpen).length >= 5 ? h('div', { class: 'row' }, h('div', { class: 'body' }, h('div', { class: 'meta wrap' }, 'One at a time, the one you haven’t seen for longest first')),
      h('button', { class: 'btn', type: 'button', 'data-line': 'sort:start', onclick: startSort }, 'Sort them')) : null, ...ends.map(row)].filter(Boolean);
    function drawEnds() { ends = listEnds(); endsFold.replaceChildren(endsFold.firstChild, ...endsKids()); recount(); }
    const sortLeft = () => { const said = new Set(sorting.answers.map(a => a.x.id)); return sorting.queue.map(k => loose.find(x => x.id === k)).filter(x => x && !said.has(x.id) && isOpen(x)); };
    function startSort() {
      const all = sortOrder(loose.filter(isOpen).map(x => x.src)), since = Number(store.get(roundKey, 0)), left = since ? all.filter(x => !(x.keptAt >= since)) : [];
      if (!left.length) store.set(roundKey, data.now);
      used('sort-them');
      sorting = { queue: (left.length ? left : all).map(x => x.id), answers: [], why: new Map(), at: performance.now(), draw: drawEnds };
      drawEnds(); toCard();
    }
    function stopSort() {
      if (!sortLeft().length) store.set(roundKey, '');
      sorting = null; drawEnds();
      (endsFold.querySelector('[data-line="sort:start"]') ?? endsFold.firstChild).focus({ preventScroll: true });
    }
    // an answer on what this screen knows, or off it again
    const putAnswer = ({ x, kind, was }, on) => {
      const same = [x.src, (data.loose ?? []).find(y => y.id === x.id)].filter(Boolean); // a poll may have brought new copies since the card was drawn
      if (kind === 'done') same.forEach(y => { y.done = on; });
      else if (kind === 'keep') same.forEach(y => { y.keptAt = on ? data.now : was; });
      else {
        const k = kind === 'yes' ? 'yes' : 'declined', line = kind === 'later' ? { action: x.action } : { action: x.action, also: x.also, repo: x.repo, ...(kind === 'no' ? { no: true } : { status: 'queued' }) };
        data[k] = [...(on ? [line] : []), ...(data[k] ?? []).filter(d => !sameLine(d, x))];
      }
    };
    const SORT_CALL = { done: (x, on) => ['loose', { id: x.id, done: on }], keep: (x, on) => ['loose', { id: x.id, keep: on }], later: (x, on) => ['decline', { action: x.action, days: on ? 14 : 0 }],
      yes: (x, on) => ['answer', { id: x.id, answer: on ? 'yes' : null }], no: (x, on) => ['answer', { id: x.id, answer: on ? 'no' : null }] };
    function sendAnswer(a, on) { // on false: Undo
      const s = sorting, { x, kind } = a, first = () => { s.queue = [x.id, ...s.queue.filter(k => k !== x.id)]; };
      const show = () => { putAnswer(a, on); s.at = performance.now(); s.draw(); toCard(); };
      if (on) { s.answers.push(a); s.why.delete(x.id); if (kind === 'later') used('not-now'); if (kind === 'yes' || kind === 'no') used('yes-no'); }
      else { s.answers = s.answers.filter(b => b !== a); first(); }
      show(); answering++; ticks++; // as in answer(): in the order they were tapped, and no poll in between paints the old state back
      answered = answered.then(async () => {
        const [to, body] = SORT_CALL[kind](x, on);
        try { await api(`${dev(id)}night/${to}`, { method: 'POST', body }); }
        catch (err) {
          const there = s.answers.includes(a), again = s.answers.some(b => b.x.id === x.id); // he may have taken it back, or answered it anew, meanwhile
          if (on ? there : !again) {
            putAnswer(a, !on);
            if (on) { s.answers = s.answers.filter(b => b !== a); s.why.set(x.id, err.message); first(); } else s.answers.push(a);
            if (sorting === s) { const held = heldTick()?.startsWith('sort:'); s.at = performance.now(); s.draw(); if (held) toCard(); }
          }
          if (!on || sorting !== s || !content.isConnected) toast(err.message);
        }
        ticks++; shown = ''; if (!--answering) load();
      });
    }
    function sortCard() {
      const s = sorting, left = sortLeft(), x = left[0], last = s.answers.at(-1), n = k => s.answers.filter(a => a.kind === k).length;
      const btn = (label, kind, onclick = () => sendAnswer({ x, kind, was: x.src.keptAt }, true)) => h('button', { class: 'btn quiet', type: 'button', 'data-line': `sort:${x.id}:${label}`, 'aria-label': `${label}: ${x.action}`, onclick }, label);
      const asks = x && !!data.yes && yesNo(x.action), project = x?.repo && ((projects ?? []).find(p => p.path === x.repo)?.name ?? x.repo.split(/[\\/]/).pop()), [label, go] = x ? mainAct(x, text => write(x, text)) : [];
      const text = (...kids) => h('div', { class: 'learn-card enter', style: { 'animation-delay': `${Math.round(s.at - performance.now())}ms` } }, kids); // a repaint goes on where the card's entrance was
      return h('div', { class: 'sort', role: 'group', 'aria-label': 'Loose ends, one at a time', onkeydown: e => {
        if (e.key === 'Escape') { e.preventDefault(); stopSort(); } else if (e.key === 'Enter' && e.repeat) e.preventDefault(); // a held key answers one card, not all of them
      } },
        x ? [h('div', { class: 'num' }, `${s.answers.length + 1} of ${s.answers.length + left.length}`),
          text(h('p', { class: 'q' }, x.action), h('div', { class: 'meta wrap' }, joinDots([x.from[0], project ? short(project) : null])), s.why.has(x.id) ? h('p', { class: 'hint bad', role: 'alert' }, s.why.get(x.id)) : null),
          h('div', { class: 'sort-b' }, asks ? [btn('Yes', 'yes'), btn('No', 'no')] : btn('Done', 'done'), btn('Not now', 'later'), asks ? btn('Done', 'done') : null, btn('Keep', 'keep'), asks ? btn('Ask about it', null, () => askAbout(x)) : btn(label, null, go),
            linkButtons(x, `sort:${x.id}`, { cls: 'btn quiet', tick: () => sendAnswer({ x, kind: 'done', was: x.src.keptAt }, true), write: text => write(x, text) }))]
        : [text(h('p', { class: 'q' }, 'That was the last one'), h('div', { class: 'meta wrap num', role: 'status' }, [`${n('done')} done, ${n('keep')} kept, ${n('later')} put off`, n('yes') ? `${n('yes')} yes` : null, n('no') ? `${n('no')} no` : null].filter(Boolean).join(', '))),
          h('div', { class: 'sort-b' }, h('button', { class: 'btn quiet', type: 'button', 'data-line': 'sort:close', onclick: stopSort }, 'Close'))],
        h('div', { class: 'sort-f' }, last ? [h('button', { class: 'btn quiet', type: 'button', 'data-line': 'sort:undo', 'aria-label': `Undo: ${last.x.action}`, onclick: () => sendAnswer(last, false) }, 'Undo'),
          h('div', { class: 'meta' }, `${{ done: 'Done', keep: 'Kept', later: 'Not now', yes: 'Yes', no: 'No' }[last.kind]}: ${last.x.action}`)] : null,
          x ? h('button', { class: 'btn quiet', type: 'button', 'data-line': 'sort:stop', onclick: stopSort }, 'Stop') : null));
    }
    const groups = [todo.length ? todo.map(row) : null, nice.length ? fold('nice', niceName, nice.map(row)) : null, sorted.length ? fold('sorted', h('div', { class: 'name' }, `Already sorted by the night (${sorted.length})`), sorted.map(row)) : null, ends.length || sorting ? endsFold = fold('loose', endsName, endsKids()) : null].filter(Boolean);
    if (sorting) sorting.draw = drawEnds;
    return groups.length ? [h('h2', { class: 'section' }, 'For you'), ...groups.map((g, i) => h('div', { class: `group foryou${i ? ' gap' : ''}` }, g))] : [];
  }
  // 'do I have to do anything on my computers?' (lib.mjs afterMerge): a plain sentence, or one closed line that opens to a line per machine
  function computersPart(c) {
    if (!c) return null;
    const cls = `merge-ln num${c.warn ? ' warn' : ''}`;
    if (!c.lines.length) return h('p', { class: cls }, c.text);
    const copy = c.cmd ? copyButton('./bootstrap.sh') : null, d = h('details', { class: 'nstep computers', open: open.has('computers'), ontoggle: () => (d.open ? open.add('computers') : open.delete('computers')) },
      h('summary', { class: `row ${cls}`, 'data-line': 'computers' }, h('div', { class: 'body' }, c.text), icon('chev', 'chev')),
      h('ul', {}, c.lines.map(l => h('li', {}, l))), copy ? h('div', { class: 'fix' }, h('code', {}, './bootstrap.sh'), copy) : null);
    if (copy) copy.dataset.line = 'computers:copy'; // both keep focus through a repaint (heldTick), so a machine that is done leaves while you look
    return d;
  }
  function report(r, alone = false) { // alone: an earlier night's own screen, whose title already names the day
    if (!r) return [];
    const live = r.status === 'running', done = r.steps.filter(s => s.status === 'done').length;
    const spent = {};
    for (const s of r.steps) for (const [p, x] of Object.entries(s.spent ?? {})) { const a = (spent[p] ??= { five: 0, week: 0 }); a.five += x.five; a.week += x.week; }
    const spentOn = Object.entries(spent).filter(([, x]) => x.five || x.week);
    const day = new Date(r.startAt).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
    // steps switched off before Review and merge, remembered per night on this device; the review thread reverts them
    const dropKey = `hub.nightDrop.${r.key}`, changed = new Set(r.steps.filter(s => s.commit?.commits > 0).map(s => s.id));
    const drop = new Set((() => { try { return JSON.parse(localStorage.getItem(dropKey)) ?? []; } catch { return []; } })().filter(x => changed.has(x)));
    // on: the review thread merges by itself when it finds nothing serious (lib.mjs autoRules); one choice for every night, on this device
    const auto = h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: store.get('hub.nightAuto', '') === 'on', onchange: () => { store.set('hub.nightAuto', auto.checked ? 'on' : ''); reviewBtn.textContent = reviewLabel(); } });
    const reviewLabel = () => `${auto.checked ? 'Review, then merge' : 'Review and merge'}${drop.size ? ` (${drop.size} left out)` : ''}`;
    // job: Merge now's own record (run.json mergeRun); merged: it did every repo, or main has it all some other way (r.landed), so nothing is left to review or keep
    const job = r.mergeRun, busy = !!job && !job.endedAt, merged = !busy && (!!r.landed || (!!job && Object.values(job.repos).every(x => x.state === 'done') && !(data.merge ?? []).length));
    const reviewBtn = !live && !merged && Object.keys(r.trees ?? {}).length ? h('button', { class: 'btn sm', disabled: busy, onclick: async e => {
      e.target.disabled = true; if (auto.checked) used('review-auto'); else used('review-merge');
      try { const t = await api(`${dev(id)}night/review`, { method: 'POST', body: { key: r.key, drop: [...drop], ...(auto.checked && { auto: true }) } }); location.hash = `#/d/${encodeURIComponent(id)}/t/${t.id}`; } catch (err) { toast(err.message); e.target.disabled = false; }
    } }, reviewLabel()) : null;
    // 'Merge now': the same merge without an agent, only when status.js mergeReady allows it; one tap shows what it will do, the next does it
    const nowBtn = h('button', { class: 'btn quiet sm', type: 'button', 'aria-expanded': 'false', onclick: () => { asking = asking === r.key ? null : r.key; showNow(); if (asking) nowBox.querySelector('.btn')?.focus({ preventScroll: true }); } }, 'Merge now');
    const nowOff = h('p', { class: 'hint gap' }), nowBox = h('div', { class: 'group gap', role: 'group', 'aria-label': 'Merge now', onkeydown: e => { if (e.key === 'Escape') { asking = null; showNow(); nowBtn.focus(); } } });
    function showNow() { // again whenever a Keep switch moves
      const plan = mergeReady(r, [...drop], data.hub), ask = plan.ok && asking === r.key;
      nowBtn.hidden = !plan.ok; nowBtn.setAttribute('aria-expanded', String(ask)); nowBox.hidden = !ask;
      nowOff.hidden = plan.ok || !plan.why || busy; nowOff.textContent = `Merge now is off: ${plan.why}`;
      if (!ask) return;
      const lines = plan.repos.map(x => ({ ...x, ...(data.merge ?? []).find(m => m.path === x.repo) }));
      nowBox.replaceChildren(h('div', { class: 'row' }, h('div', { class: 'body' }, h('div', { class: 'name' }, 'Merge this night into main?'),
          h('div', { class: 'meta wrap' }, lines.every(x => x.push) ? 'It will be pushed to GitHub. No agent looks at it first.' : 'No agent looks at it first.'))),
        ...lines.map(x => h('div', { class: 'row' }, h('div', { class: 'body' }, h('div', { class: 'name' }, short(x.name)),
          h('div', { class: 'meta wrap num' }, [`${x.commits} ${x.commits === 1 ? 'commit' : 'commits'}`, x.tests == null ? 'no tests were run' : `${x.tests} ${x.tests === 1 ? 'test' : 'tests'} passed`, x.push ? 'will be pushed to GitHub' : 'stays on this machine'].join(' · '))))),
        h('div', { class: 'row' }, h('button', { class: 'btn sm', type: 'button', onclick: async e => {
          e.target.disabled = true; e.target.textContent = 'Starting…'; used('merge-now');
          try { r.mergeRun = (await api(`${dev(id)}night/merge`, { method: 'POST', body: { key: r.key, drop: [...drop] } })).mergeRun; } catch (err) { toast(err.message); }
          asking = null; document.activeElement?.blur(); paint(); load(true);
        } }, lines.some(x => x.push) ? 'Merge and push' : 'Merge'), h('button', { class: 'btn quiet sm', type: 'button', onclick: () => { asking = null; showNow(); nowBtn.focus(); } }, 'Cancel')));
    }
    if (reviewBtn) showNow();
    // the night changed the app's look: open its front end (/preview/<key>/, served by this hub) in a new tab on desktop, in place on the phone
    const tryIt = data.preview && id === serving ? h('a', { class: 'btn quiet sm', href: `/preview/${r.key}/`, rel: 'noopener', onclick: e => { used('try-it'); e.currentTarget.target = document.body.classList.contains('wide') ? '_blank' : ''; } }, 'Try it') : null;
    const keep = s => reviewBtn && changed.has(s.id) ? h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: !drop.has(s.id), 'aria-label': `Keep ${s.title}`, onchange: e => {
      e.target.checked ? drop.delete(s.id) : drop.add(s.id);
      try { drop.size ? localStorage.setItem(dropKey, JSON.stringify([...drop])) : localStorage.removeItem(dropKey); } catch {}
      reviewBtn.textContent = reviewLabel(); showNow();
      const k = keep(s); // repaint just this row (dim, 'left out'), keeping focus on its switch
      e.target.closest('details').replaceWith(stepRow(s, r.tz, k)); k.focus();
    } }) : null;
    return [alone ? null : h('h2', { class: 'section' }, live ? 'Tonight' : 'Morning report'),
      h('p', { class: 'hint' }, `${alone ? '' : `${day} · `}${done} of ${r.steps.length} steps done${r.why && done < r.steps.length ? ` · ${r.why}` : ''}`),
      live && data.brief.state === 'blocked' ? h('div', { class: 'group gap', role: 'status' }, h('div', { class: 'row top' }, h('span', { class: 'dot warn', 'aria-hidden': 'true' }),
        data.brief.blocked.offline ? h('div', { class: 'body' }, h('div', { class: 'name wrap num' }, `Paused: no internet since ${timeOf(data.brief.blocked.since, data.brief.zone)}`), h('div', { class: 'meta wrap' }, 'It carries on by itself.'))
          : h('div', { class: 'body' }, h('div', { class: 'name' }, 'Paused: Claude couldn’t start'), h('div', { class: 'meta wrap' }, data.brief.blocked.error),
            h('div', { class: 'meta wrap num' }, `Next try at ${timeOf(data.brief.blocked.retryAt, data.brief.zone)}. The steps wait in line until then.`)))) : null,
      ...forYou(r),
      Object.keys(r.trees ?? {}).length && !merged ? h('p', { class: 'hint' }, 'Code changes wait on the branch ', h('code', { style: { 'white-space': 'nowrap' } }, r.branch), ' until you merge them.') : null,
      merged && !job ? h('p', { class: 'hint' }, 'Already merged.') : null,
      // the earlier unmerged night this one holds, or why it couldn't (lib.mjs includedLine)
      ...(merged ? [] : data.included ?? []).map(x => h('p', { class: `merge-ln num${x.warn ? ' warn' : ''}` }, h('b', {}, short(x.name)), `: ${x.text}`)),
      // does the branch still merge? one line per repo, worked out by the hub (lib.mjs mergeLine)
      ...(live ? [] : data.merge ?? []).filter(x => !job || !job.repos[x.path] || (!busy && job.repos[x.path].state === 'failed')).map(x => h('p', { class: `merge-ln num${x.warn ? ' warn' : ''}` }, h('b', {}, short(x.name)), `: ${x.text}`)),
      // Merge now, while it works and after (also after the reload the merge itself causes)
      job ? h('div', { role: 'status' }, Object.entries(job.repos).map(([p, x]) => { const l = mergeResult(x); return h('p', { class: `merge-ln num${l.warn ? ' warn' : ''}` }, h('b', {}, short(((projects ?? []).find(y => y.path === p)?.name ?? p).split(/[\\/]/).pop())), `: ${l.text}`); })) : null,
      computersPart(live ? null : data.computers),
      reviewBtn ? h('div', { class: 'group gap' }, h('label', { class: 'row' }, h('div', { class: 'body' }, h('div', { class: 'name wrap' }, 'Merge by itself if the review finds nothing serious'), h('div', { class: 'meta wrap' }, 'If something isn’t right, it stops and asks you.')), auto)) : null,
      reviewBtn || r.pdf || tryIt ? h('div', { class: 'acts-row night-acts' }, reviewBtn, reviewBtn ? nowBtn : null, tryIt, r.pdf ? h('a', { class: 'btn quiet sm', href: `#/d/${encodeURIComponent(id)}/file?path=${encodeURIComponent(r.pdf)}&back=${encodeURIComponent(location.hash)}`, onclick: () => used('pdf') }, icon('file', 'sm'), 'PDF') : null) : null,
      ...(reviewBtn ? [nowOff, nowBox] : []),
      spentOn.length ? h('div', { class: 'group gap' }, spentOn.map(([p, x]) => h('div', { class: 'acct', style: { '--c': acctColor(p) } },
        h('div', { class: 'who' }, h('span', { class: 'dot' }), acctLabel(p)), h('span'), h('div', { class: 'state num' }, `Used ${pts(x)}`)))) : null,
      h('div', { class: 'group gap' }, r.steps.map(s => stepRow(s, r.tz, keep(s), !alone && (data.retry ?? []).includes(s.id) && r.key)))];
  }
  function paint() {
    if (!data) return;
    if (key) { // one earlier night
      if (data.run) { title.textContent = new Date(data.run.startAt).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }); sub.textContent = `${id} · ${timeOf(data.run.startAt, data.run.tz)} to ${timeOf(data.run.endedAt ?? data.run.wakeAt, data.run.tz)}`; }
      return content.replaceChildren(...(data.run ? report(data.run, true) : [h('div', { class: 'empty' }, h('p', { class: 'big' }, 'This report is gone'), h('p', {}, 'Reports are kept for 30 days.'))]).filter(Boolean));
    }
    sub.textContent = `${id} · ${nightLine(data.brief)}`;
    const earlier = data.runs.filter(x => x.key !== data.run?.key);
    content.replaceChildren(...[...readiness(data.brief),
      ...(data.run ? report(data.run) : [h('div', { class: 'empty' }, h('p', { class: 'big' }, 'No night shifts yet'),
        h('p', {}, 'Turn it on below. The first report shows up here the morning after.'))]),
      ...(earlier.length ? [h('h2', { class: 'section' }, 'Last 30 days'), h('div', { class: 'group' }, earlier.map(x => h('a', { class: 'row', href: `#/d/${encodeURIComponent(id)}/night?key=${x.key}` },
        h('span', { class: `dot ${x.status === 'running' ? 'run' : x.done === x.steps ? 'on' : ''}` }),
        h('div', { class: 'body' }, h('div', { class: 'name' }, new Date(x.startAt).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })),
          h('div', { class: 'meta num' }, `${x.done} of ${x.steps} steps done${x.status === 'running' ? ' · working' : ''}`)), icon('chev', 'chev')))),
        h('p', { class: 'hint gap' }, 'Older reports are deleted. A branch you haven’t merged stays in its repo.')] : []),
      ...backlog(data.tasks, data.failed), ...everyNight(), ...schedule(data.settings, data.brief)].filter(Boolean));
  }
  // a For you tick box or Yes / No button keeps focus after a tap, and must still take what another device did
  const heldTick = () => document.activeElement?.closest?.(':is(.foryou, .computers, .uplist) [data-line]')?.dataset.line;
  function repaint() {
    const held = heldTick(), day = document.activeElement?.dataset?.nights; // day: the same for a row's nights
    paint();
    const at = k => content.querySelector(`:is(.foryou, .computers, .uplist) [data-line="${CSS.escape(k)}"]`);
    if (held || day) (held ? at(held) ?? at(held.replace(/:yn\d$/, ':yn0')) ?? (held.startsWith('sort:') ? content.querySelector('.sort .btn') : held.startsWith('computers') ? at('computers') : null) : content.querySelector(`[data-nights="${CSS.escape(day)}"]`))?.focus({ preventScroll: true });
  }
  const idle = () => (!content.contains(document.activeElement) || document.activeElement === document.body || heldTick()) && !editing && !content.querySelector('.pk-panel:not([hidden])');
  async function load(now = false) {
    const at = ticks;
    try {
      const got = await Promise.all([api(`${dev(id)}night${key ? `?key=${encodeURIComponent(key)}` : ''}`), projects ?? api(`${dev(id)}projects`).catch(() => []), serving ?? api('devices').then(ds => ds.find(d => d.self)?.id, () => null)]);
      if (at !== ticks || daysSaving || answering) return; // asked before a tick, an answer or a choice of nights was saved
      const ins = d => JSON.stringify(d?.accounts), moved = data && !key && ins(got[0]) !== ins(data); // signed in or out meanwhile, maybe on another device
      [data, projects, serving] = got;
      if (moved) check();
      const s = data.settings, here = hereZone();
      if (!key && !zoneSynced && s.tzAuto !== false && s.tz !== here) { zoneSynced = true; setting({ tz: here }); } // automatic: follow the device you're on (once a visit, so a hub that refuses can't loop)
      // the 5-second refresh never repaints under a field being typed in or a list left open, nor when nothing changed
      // (a report is thousands of nodes); your own changes always do
      const sig = JSON.stringify({ ...data, now: 0, checks });
      if (now || (idle() && sig !== shown)) { shown = sig; repaint(); }
    } catch (e) {
      if (data && !idle()) return; // never under a field being typed in; the next poll tries again
      shown = ''; // or an unchanged reply would never paint over the error
      content.replaceChildren(h('div', { class: 'error' }, e.status === 503 ? `${id} is offline.` : e.message));
    }
  }
  load(); every(5000, load); every(1000, () => data?.run?.mergeRun && !data.run.mergeRun.endedAt && load()); if (!key) { check(); paintMachines(); every(15000, paintMachines); }
}
// ---------- every machine at once: the Threads and Projects tabs ----------
// One toolbar for both: search, and (with more than one machine on) which machine to show. The choice is shared.
const machinePick = on => { const m = store.get('hub.on', ''); return on.includes(m) ? m : ''; };
function toolbar(placeholder, on, onChange) {
  const q = h('input', { type: 'search', placeholder, 'aria-label': placeholder, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
  q.addEventListener('input', onChange);
  q.addEventListener('keydown', e => { if (e.key === 'Escape' && q.value) { e.preventDefault(); q.value = ''; onChange(); } });
  const chips = h('div', { class: 'mfilter', role: 'group', 'aria-label': 'Machine' });
  const paintChips = list => {
    on = list; chips.hidden = on.length < 2;
    chips.replaceChildren(...[['', 'All machines'], ...on.map(m => [m, m])].map(([v, label]) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(machinePick(on) === v),
      onclick: () => { store.set('hub.on', v); paintChips(on); onChange(); } }, v ? [h('span', { class: 'dot on', 'aria-hidden': 'true' }), label] : label)));
  };
  paintChips(on);
  return { el: h('div', { class: 'toolbar' }, q, chips), q, paintChips, machine: () => machinePick(on) };
}
const onlineHubs = async () => (await api('devices')).filter(d => d.hub).map(d => d.id);

// threads from every machine that's on, each marked with its machine
async function allThreads() {
  let list = null, on = [], closed = false, found = null, timer = 0; // found: { key, all, hits, night } from searching inside messages; all: night threads were asked for too; night: those left out
  onCleanup(() => { closed = true; clearTimeout(timer); });
  const sub = h('p', { class: 'subtitle num' }, '');
  const content = h('div', {}, h('div', { class: 'skel' }), h('div', { class: 'skel' }));
  // 3+ characters also search what was said, on every machine shown (250 ms after the last key)
  const searchKey = () => { const s = tb.q.value.trim(); return s.length >= 3 ? `${tb.machine()}\n${s}` : null; };
  // night hits are left out by each hub, before its cap on results; a hub from before that sends a bare list, filtered here
  function search(wait = 250) {
    clearTimeout(timer);
    const k = searchKey(), all = showNight();
    if (!k) found = null;
    else if (k !== found?.key || all !== found.all) timer = setTimeout(async () => {
      const [m, s] = k.split('\n');
      const per = await Promise.all((m ? [m] : on).map(d => api(`${dev(d)}threads/search?q=${encodeURIComponent(s)}${all ? '' : '&night=0'}`)
        .then(r => ({ hits: (r.hits ?? r).map(x => ({ ...x, device: d })), night: (r.night ?? []).map(id => `${d}/${id}`) }), () => ({ hits: [], night: [] }))));
      if (closed || searchKey() !== k || showNight() !== all) return; // typed on, or switched night threads, meanwhile
      const hits = per.flatMap(p => p.hits), out = hits.filter(x => nightHidden(x.thread));
      found = { key: k, all, night: [...per.flatMap(p => p.night), ...out.map(x => `${x.device}/${x.thread.id}`)],
        hits: hits.filter(x => !out.includes(x)).sort((x, y) => y.thread.updatedAt - x.thread.updatedAt).slice(0, 30) };
      list && paint();
    }, wait);
    list && paint();
  }
  const tb = toolbar('Search threads', on, () => search());
  countSearch(tb.q, 'search');
  onShowNight(() => search(0));
  const onPins = () => list && paint();
  addEventListener('pins', onPins); onCleanup(() => removeEventListener('pins', onPins));
  const plus = navIcon('plus', 'New thread', async () => { const m = tb.machine() || navDev() || (await api('devices')).find(d => d.self).id; location.hash = `#/d/${encodeURIComponent(m)}?new`; });
  const waitEl = h('section', { class: 'out-list', hidden: true, 'aria-label': 'Not sent yet' });
  const coming = h('section', { class: 'coming', hidden: true, 'aria-label': 'Coming up' });
  const news = h('section', { class: 'whats-new', hidden: true, 'aria-label': 'What’s new' });
  mount(h('main', { class: 'screen' }, bar({ mid: 'Threads', end: [plus] }), h('h1', { class: 'title' }, 'Threads'), sub, waitEl, news, coming, tb.el, content));
  paintOutbox(waitEl, null, list);
  onOutbox(() => { paintOutbox(waitEl, null, list); if (outbox.list().some(e => e.sent && !e.tid)) load(); });
  newsP.then(r => r && !r.seen && !closed && paintNews(news, r));
  // Coming up: dated items each hub keeps (/api/upcoming), shared by every device: from the night, a thread, or typed here.
  // Asked once a minute, not every 5 s. A tick dims the row (untick to undo); done ones leave on the next load.
  // upForm: 'add', or the item being changed; its fields are never painted over. canAdd: the hub serving the app is new enough.
  // upSorted: the lines a night found done (settledBy; an older hub has none), in a closed row at the end. sortedOpen outlives a repaint.
  // jobsOpen, pastOpen: the same for the rows that hold the far-off job applications and the lines past their date.
  // reveal: a line just added, changed or brought back is on screen, not behind 'N more' or in a closed row
  let upList = [], upSorted = [], sortedOpen = false, jobsOpen = false, pastOpen = false, upAll = false, loads = 0, upForm = null, upAsk = 0, canAdd = false, upShown = ''; // upShown: the answer on screen; '' after a change made here
  async function loadComing() {
    const ask = ++upAsk;
    const [per, mine] = await Promise.all([Promise.all(on.map(d => api(`${dev(d)}upcoming?v=2`).then(r => (r.list ?? r).map(x => ({ ...x, device: d, edit: !!r.edit })), () => []))), // offline: none
      canAdd || api('upcoming?v=2').then(r => !!r.edit, () => false)]);
    if (closed || ask !== upAsk || upForm || signingIn()) return; // a newer answer is on its way, the form is open (it reloads when it closes), or a sign-in code is being typed
    const sig = JSON.stringify([per, mine, localDay()]);
    if (sig === upShown) return; // nothing new: a redraw would take the keyboard's place in the list
    canAdd = mine;
    const left = per.flat().filter(x => !x.done);
    upList = left.filter(x => !x.settledBy); upSorted = left.filter(x => x.settledBy).sort((a, b) => b.settledAt - a.settledAt || a.due.localeCompare(b.due));
    paintComing(); upShown = sig;
  }
  const localDay = () => new Date().toLocaleDateString('en-CA'); // this device's date, as YYYY-MM-DD
  const daysTo = x => daysUntil(x.due, localDay());
  const reveal = x => {
    const { shown, past, jobs } = splitComing(upList, localDay());
    jobsOpen ||= isFarJob(x, localDay()); pastOpen ||= isPast(x, localDay()); upAll ||= ![...shown, ...past, ...jobs].includes(x);
  };
  const isSame = x => y => y.id === x.id && y.device === x.device;
  const putBack = xs => { upList = [...upList.filter(y => !xs.some(isSame(y))), ...xs]; xs.forEach(reveal); };
  // the lines past their date, all off in one go. lines: the ones the button was drawn with, so never one that came later
  async function takeOff(lines) {
    const send = async (xs, opt) => { const r = await Promise.allSettled(xs.map(x => api(`${dev(x.device)}upcoming/${x.id}`, opt))); return xs.filter((x, i) => r[i].status === 'fulfilled'); };
    const redraw = () => { // upAsk: an answer on its way is older than this tap
      upAsk++; upShown = '';
      if (upForm || signingIn()) return;
      paintComing(); if (document.activeElement === document.body) (coming.querySelector('.up-past > summary') ?? coming.querySelector('.act'))?.focus({ preventScroll: true });
    };
    const gone = await send(lines, { method: 'DELETE' }), stay = lines.length - gone.length;
    upList = upList.filter(y => !gone.some(isSame(y))); redraw(); loadComing();
    const failed = `${stay} couldn’t be saved and ${stay === 1 ? 'stays' : 'stay'}`;
    toast(!gone.length ? failed : `${gone.length} removed from Coming up${stay ? `, ${failed}` : ''}`, gone.length ? { label: 'Undo', onclick: async () => {
      putBack(gone); redraw();
      const lost = gone.length - (await send(gone, { method: 'POST', body: { done: false } })).length;
      if (lost) toast(`${lost} couldn’t be brought back`);
      upAsk++; upShown = ''; loadComing();
    } } : null);
  }
  function editComing(x) { upForm = x; paintComing(); coming.querySelector(x === 'add' ? '.up-form input' : '.up-form input[type="date"]')?.focus(); }
  function closeComing() { upForm = null; paintComing(); loadComing(); }
  // the one small form: text and date; Add for a new one, Save and Remove for one that's there
  function comingForm(x) {
    const text = h('input', { type: 'text', value: x?.action ?? '', maxlength: Math.max(200, x?.action.length ?? 0), placeholder: x ? null : 'Pay the electricity bill', autocomplete: 'off' });
    const due = h('input', { type: 'date', value: x?.due ?? '', min: x && x.due < localDay() ? x.due : localDay() });
    const go = h('button', { class: 'btn sm', type: 'submit' }, x ? 'Save' : 'Add');
    const run = async (b, f) => { b.disabled = true; try { await f(); upForm = null; paintComing(); loadComing(); } catch (e) { toast(e.message); b.disabled = false; } };
    return h('form', { class: 'up-form', novalidate: true, onkeydown: e => { if (e.key === 'Escape') { e.preventDefault(); closeComing(); } }, onsubmit: e => {
      e.preventDefault();
      if (go.disabled) return;
      const action = text.value.trim();
      if (!action) { toast('Say what is due'); return text.focus(); }
      if (!due.value) { toast('Pick a date'); return due.focus(); }
      run(go, async () => {
        if (x) return reveal(Object.assign(x, await api(`${dev(x.device)}upcoming/${x.id}`, { method: 'PATCH', body: { ...(action !== x.action && { action }), ...(due.value !== x.due && { due: due.value }) } })));
        const r = await api('upcoming', { method: 'POST', body: { action, due: due.value } });
        reveal(r.item); toast(`${r.added ? 'Added' : 'Already there'}, due ${dueDay(r.item.due, localDay())}`);
      });
    } },
      h('label', { class: 'field' }, h('span', {}, 'What is due'), text), h('label', { class: 'field' }, h('span', {}, 'Date'), due),
      x?.also ? h('div', { class: 'up-also' }, h('p', {}, `Joined from ${x.also.length} that ask for the same thing:`), h('ul', {}, x.also.map(w => h('li', {}, w.action))),
        h('button', { class: 'btn quiet sm', type: 'button', onclick: e => run(e.currentTarget, async () => {
          const { count } = await api(`${dev(x.device)}upcoming/${x.id}/split`, { method: 'POST' });
          reveal(x); upAll = true; toast(`Split into ${count}`);
        }) }, 'Split')) : null,
      h('div', { class: 'acts-row' }, go, h('button', { class: 'btn quiet sm', type: 'button', onclick: closeComing }, 'Cancel'),
        x ? h('button', { class: 'btn danger sm', type: 'button', onclick: e => run(e.currentTarget, async () => {
          const at = `${dev(x.device)}upcoming/${x.id}`;
          await api(at, { method: 'DELETE' }); upList = upList.filter(y => y !== x);
          toast('Removed from Coming up', { label: 'Undo', onclick: () => api(at, { method: 'POST', body: { done: false } }).then(() => { putBack([x]); loadComing(); }, err => toast(err.message)) });
        }) }, 'Remove') : null));
  }
  // one line a night found done: what it saw, and Undo, which puts it back for good (no later night sorts it again)
  function sortedRow(x) {
    const day = new Date(x.settledAt).toLocaleDateString([], { month: 'short', day: 'numeric' });
    return h('div', { class: 'row top' }, h('div', { class: 'body' }, h('div', { class: 'name' }, x.action), h('div', { class: 'meta wrap' }, x.settledWhy ?? 'No reason given'),
      h('div', { class: 'meta wrap num' }, `${x.settledBy}, ${day} · due ${dueDay(x.due, localDay())}`),
      h('div', { class: 'acts-row' }, h('button', { class: 'btn quiet sm', type: 'button', 'aria-label': `Undo: ${x.action}`, onclick: async () => {
        const show = back => { upSorted = upSorted.filter(y => y !== x); upList = upList.filter(y => y !== x); (back ? upList : upSorted).push(x); if (back) reveal(x); upAsk++; paintComing(); }; // upAsk: an answer on its way is older than this tap
        show(true); (coming.querySelector('.up-sorted > summary') ?? coming.querySelector('.act'))?.focus({ preventScroll: true });
        try { await api(`${dev(x.device)}upcoming/${x.id}`, { method: 'POST', body: { done: false } }); for (const k of ['settledBy', 'settledAt', 'settledWhy']) delete x[k]; toast('Back in Coming up'); }
        catch (err) { toast(err.message); show(false); }
      } }, 'Undo'))));
  }
  function paintComing() {
    upShown = '';
    coming.hidden = !upList.length && !upSorted.length && !canAdd;
    const { ahead, shown: first, past, jobs } = splitComing(upList, localDay()), shown = upAll ? ahead : first;
    const inDays = n => n < 0 ? `overdue ${-n} ${n === -1 ? 'day' : 'days'}` : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`;
    const jobsSay = h('div', { class: 'body' }), sayJobs = () => { // again after each tick, so the count is right at once
      const left = jobs.filter(x => !x.done);
      jobsSay.replaceChildren(h('div', { class: 'name' }, `${left.length} job ${left.length === 1 ? 'application' : 'applications'}`),
        ...(left.length ? [h('div', { class: 'meta num up-next' }, h('span', {}, `next: ${left[0].action.replace(/^apply to /i, '')},`), h('span', {}, ` ${inDays(daysTo(left[0]))}`))] : []));
    };
    const pastSay = h('div', { class: 'body' }), takeBtn = h('button', { class: 'btn quiet sm', type: 'button', onclick: () => {
      takeBtn.disabled = true; for (const el of pastRow.querySelectorAll(':scope > .row.top')) el.classList.add('dim');
      takeOff(past.filter(x => !x.done));
    } });
    const sayPast = () => { // the same for the lines past their date
      const left = past.filter(x => !x.done), n = left.length ? daysTo(left[0]) : 0;
      pastSay.replaceChildren(h('div', { class: 'name' }, h('span', { class: 'warn' }, left.length), ` past ${left.length === 1 ? 'its' : 'their'} date`),
        ...(left.length ? [h('div', { class: 'meta num up-next' }, h('span', {}, `latest: ${left[0].action},`), h('span', {}, n === -1 ? ' yesterday' : ` ${-n} days ago`))] : []));
      takeBtn.textContent = left.length === 1 ? 'Take it off' : `Take all ${left.length} off`; takeBtn.parentNode.hidden = !left.length || !!upForm;
    };
    const row = x => {
      if (upForm === x) return comingForm(x);
      const n = daysTo(x);
      const when = h('span', { class: n < 0 && !past.includes(x) ? 'warn' : null }, inDays(n)), day = dueDay(x.due, localDay());
      // a Claude sign-in that ends soon, the hub's own line: nothing to tick or change, it leaves once you signed in again
      if (x.command) return h('div', { class: 'row top' }, h('span', { class: 'lead up-key' }, icon('refresh')),
        h('div', { class: 'body' }, h('div', { class: 'name' }, x.action), h('div', { class: 'meta num' }, x.signedOut ? h('span', { class: 'warn' }, 'now') : when),
          x.account ? signInBox(x.device, x.account, x.command, () => { upList = upList.filter(y => y.id !== x.id || y.device !== x.device); if (!upForm) { paintComing(); loadComing(); } }) // an older hub names no account: only the command
            : h('div', { class: 'fix' }, h('code', {}, x.command), copyButton(x.command))));
      const write = (text, project) => { prepare(x.device, text); location.hash = `#/d/${encodeURIComponent(x.device)}?new=${encodeURIComponent(project ?? '')}`; };
      const [label, go] = mainAct(x, text => write(text, x.project)), main = h('button', { class: 'btn quiet sm', 'aria-label': `${label}: ${x.action}`, onclick: go }, label), test = isCodingTest(x.action);
      const tick = async e => {
        const box = e.target, done = box.checked, el = box.closest('.row');
        upAsk++; el.classList.toggle('dim', done);
        try { await api(`${dev(x.device)}upcoming/${x.id}`, { method: 'POST', body: { done } }); x.done = done; sayJobs(); sayPast(); if (done) used('coming-tick'); }
        catch (err) { toast(err.message); box.checked = !done; el.classList.toggle('dim', !done); }
      };
      const box = h('input', { type: 'checkbox', checked: !!x.done, 'aria-label': `Done: ${x.action}`, onchange: tick });
      const [openBtn, appliedBtn] = linkButtons(x, x.id, { tick: () => { if (!box.checked) { box.checked = true; tick({ target: box }); } }, write: text => write(text, x.project) }), below = test || openBtn || label !== 'Do it'; // under the text, which keeps the full width on a phone
      return h('div', { class: `row top${x.done ? ' dim' : ''}` },
        h('label', { class: 'check' }, box),
        h('div', { class: 'body' }, h('div', { class: 'name' }, x.action), h('div', { class: 'meta num up-meta' },
          x.edit ? h('button', { type: 'button', title: `Due ${day}`, 'aria-label': `Change ${x.action}, due ${day}${x.also ? `, ${x.also.length} joined` : ''}`, onclick: () => editComing(x) }, when, x.also ? h('span', {}, `· ${x.also.length} joined`) : null, icon('edit', 'sm')) : when,
          x.thread ? h('a', { href: `#/d/${encodeURIComponent(x.device)}/t/${encodeURIComponent(x.thread.id)}`, 'aria-label': `Open the thread ${x.thread.title}` }, icon('chat', 'sm'), h('span', {}, x.thread.title)) : null),
          below ? h('div', { class: 'acts-row yn' }, openBtn, main, !test ? null : h('button', { class: 'btn quiet sm', type: 'button', 'aria-label': `Practise first: ${x.action}`, onclick: () => { used('practise'); write(practiseText(x.action)); } }, 'Practise first'), appliedBtn) : null),
        below ? null : main);
    };
    const adding = upForm === 'add', takeRow = h('div', { class: 'row' }, takeBtn);
    sayJobs(); sayPast();
    const pastRow = past.length ? h('details', { class: 'nstep up-past', open: pastOpen, ontoggle: e => { pastOpen = e.target.open; } },
      h('summary', { class: 'row', onclick: e => { if (past.includes(upForm)) e.preventDefault(); } }, pastSay, icon('chev', 'chev')), past.map(row), takeRow) : null;
    const jobsRow = jobs.length ? h('details', { class: 'nstep up-jobs', open: jobsOpen, ontoggle: e => { if (e.target.open && !jobsOpen) used('jobs-row'); jobsOpen = e.target.open; } },
      h('summary', { class: 'row', onclick: e => { if (jobs.includes(upForm)) e.preventDefault(); } }, jobsSay, icon('chev', 'chev')), jobs.map(row)) : null; // the line being changed is never folded away
    const sorted = upSorted.length ? h('details', { class: 'nstep up-sorted', open: sortedOpen, ontoggle: e => { sortedOpen = e.target.open; } },
      h('summary', { class: 'row' }, h('div', { class: 'body' }, h('div', { class: 'meta' }, `${upSorted.length} sorted by the night`)), icon('chev', 'chev')), upSorted.map(sortedRow)) : null;
    const name = el => el.getAttribute('aria-label') ?? (el.matches('summary, .act') ? el.parentNode.className : null), at = coming.contains(document.activeElement) ? name(document.activeElement) : null;
    coming.replaceChildren(h('div', { class: 'coming-head' }, upList.length || sorted || adding ? h('h2', { class: 'section' }, 'Coming up') : null,
        canAdd && !adding ? h('button', { class: 'act', type: 'button', onclick: () => editComing('add') }, icon('plus', 'sm'), 'Add a deadline') : null),
      ...(shown.length || pastRow || jobsRow || sorted || adding ? [h('div', { class: 'group foryou' }, adding ? comingForm(null) : null, shown.map(row),
        ahead.length > shown.length ? h('button', { class: 'row', type: 'button', onclick: () => { upAll = true; paintComing(); } }, `${ahead.length - shown.length} more`) : null, pastRow, jobsRow, sorted)] : []));
    if (at) [...coming.querySelectorAll('summary, .act, [aria-label]')].find(el => name(el) === at)?.focus({ preventScroll: true }); // a redraw keeps the keyboard's place
  }
  const draw = keptList(content);
  function paint() {
    const m = tb.machine(), s = tb.q.value.trim().toLowerCase();
    const mine = list.filter(t => !m || t.device === m);
    const match = s ? mine.filter(t => `${t.title}\n${t.project?.name ?? ''}\n${t.device}`.toLowerCase().includes(s)) : [], hits = match.filter(t => !nightHidden(t));
    const said = found && found.key === searchKey() ? found : null, inMsgs = said?.hits.filter(x => !nightHidden(x.thread));
    const night = new Set([...match.filter(quietNight).map(t => `${t.device}/${t.id}`), ...(said?.night ?? []), ...(said?.hits ?? []).filter(x => quietNight(x.thread)).map(x => `${x.device}/${x.thread.id}`)]).size;
    const many = new Set(mine.map(t => t.device)).size > 1; // one machine: its name on every row is noise
    setBadge(list); paintOutbox(waitEl, null, list);
    const running = mine.filter(t => t.status === 'running').length, waiting = mine.filter(t => t.waiting).length;
    sub.textContent = [m || `${on.length} ${on.length === 1 ? 'machine' : 'machines'}`, waiting ? `${waiting} need${waiting === 1 ? 's' : ''} you` : null, running ? `${running} working` : 'none working'].filter(Boolean).join(' · ');
    const pins = pinned();
    draw(keep => {
      const group = (key, rows) => setKids(keep(key, 0, () => h('div', { class: 'group' })), rows);
      const row = (t, f = false) => keptRow(keep, t.device, t, [f, many, pins.includes(t.id)], () => threadRow(t.device, t, f, true, many));
      const top = pins.map(id => mine.find(t => t.id === id)).filter(t => t && !nightHidden(t)); // also in its usual place below, so its key differs
      return !mine.length ? [h('div', { class: 'empty' }, h('p', { class: 'big' }, m ? `No threads on ${m}` : 'No threads yet'),
        h('p', {}, 'Name a project in plain words, like “fix the camera jitter in battlefield”, and the hub finds the repo.'),
        h('button', { class: 'btn', style: { 'margin-top': '10px' }, onclick: () => plus.click() }, icon('plus', 'sm'), 'New thread'))]
      : s ? [hits.length || !inMsgs?.length ? (hits.length ? group('group', hits.map(t => row(t))) : h('p', { class: 'list-note' }, noMatch(tb.q.value.trim(), night))) : null,
        ...(inMsgs?.length ? [h('h2', { class: 'section' }, 'In messages'), group('messages', inMsgs.map(x => keep(`message/${x.device}/${x.thread.id}/${x.turnId}`, [rowSig(x.thread), ago(x.thread.updatedAt), x.snippet, s], () => msgRow(x, s))))] : []),
        night ? group('night', [nightRow(keep, night, hits.length || inMsgs?.length, 'row night-more')]) : null].filter(Boolean)
      : [keptToggle(keep, mine, paint),
        ...(top.length ? [setKids(keep('pins', 0, () => h('section', { class: 'pins', 'aria-label': 'Pinned' })), [keep('pins-title', 0, () => h('h2', { class: 'section' }, 'Pinned')),
          group('pins-group', top.map(t => keptRow((k, ...a) => keep(`pin/${k}`, ...a), t.device, t, [many], () => threadRow(t.device, t, false, true, many))))])] : []),
        group('group', sortedThreads(keep, mine, row))];
    });
    refreshElapsed();
  }
  const same = sameAsLast();
  const newest = () => (wide.matches && sideAll) || list; // the sidebar's live copy; on a phone there is none
  async function load() {
    const revision = statusRevision;
    try {
      const [l, o] = await Promise.all([api('all/threads'), onlineHubs()]);
      if (closed) return;
      list = revision === statusRevision || !list ? l : newest(); on = o; // a change or a rename meanwhile is newer than this answer
      if (!same([list, o])) { tb.paintChips(o); paint(); }
      if (!(loads++ % 12)) loadComing();
    } catch (e) { if (!closed && !list) content.replaceChildren(h('div', { class: 'error' }, `Couldn't reach the hub: ${e.message}`)); }
  }
  load(); every(5000, () => renaming() || load());
  // desktop: the sidebar's live streams update these rows at once (a thread read on another device loses its dot), between the 5 s polls
  onMachineStatus(null, () => { if (list && !renaming()) { list = newest(); paint(); } });
}
// a project's GitHub Actions runs keep failing (lib.ciSummary, from its hub): the red line opens the newest failed run,
// and Fix with an agent opens a new thread in that project with the ask typed in
function ciActs(ci, c) {
  const day = new Date(ci.since).toLocaleDateString([], { month: 'short', day: 'numeric' });
  const ask = `The GitHub Actions workflow ${ci.workflow} has failed ${ci.failing} times in a row since ${day} (${ci.url}). Find out why (gh run view --log-failed), explain it in plain words, and fix it if the fix is inside this repo. If it needs me (a secret, a setting on GitHub, a decision), say exactly what to do.`;
  return [
    h('a', { class: 'act bad', href: ci.url, target: '_blank', rel: 'noopener' }, icon('alert', 'sm'), `GitHub runs failing ×${ci.failing} since ${day}`),
    h('button', { class: 'act', type: 'button', onclick: () => { prepare(c.device, ask); location.hash = `#/d/${encodeURIComponent(c.device)}?new=${encodeURIComponent(c.name)}`; } }, 'Fix with an agent')];
}
// a push that failed: a new thread in that project with the ask typed in, not sent (a changes card, a Projects row)
const fixPush = (device, { name, path }, error, cls) => h('button', { class: cls, type: 'button', onclick: () => {
  prepare(device, `Pushing ${name} (${path}) to GitHub failed${error ? `: ${error}` : ', and no reason was recorded'}. Find out why, explain it to me in plain words, and fix it. Keep all the work from both sides and never force-push. If both sides changed the same lines, ask me before choosing between the two versions.`);
  location.hash = `#/d/${encodeURIComponent(device)}?new=${encodeURIComponent(name)}`;
} }, 'Fix with an agent');
// projects on every machine that's on; clones of the same remote are one project, started on whichever machine you pick
async function allProjects() {
  let list = null, on = [], closed = false, open = null; // open: the project showing its machine choices
  const stars = {}; // { device: [starred file] }, from each machine's /api/stars
  const sync = {}, pushErr = {}, busy = new Set(); // busy: pushes in flight; sync: { device: { path: state } } from each machine's /api/sync; pushErr: { 'device\npath': message }
  onCleanup(() => { closed = true; });
  const sub = h('p', { class: 'subtitle num' }, '');
  const tb = toolbar('Search projects', on, () => { open = null; list && paint(); });
  const rows = h('div', {}, h('div', { class: 'skel' }), h('div', { class: 'skel' }));
  const foot = h('div', { class: 'proj-foot' }), drawRows = keptList(rows), drawFoot = keptList(foot);
  mount(h('main', { class: 'screen' }, bar({ mid: 'Projects' }), h('h1', { class: 'title' }, 'Projects'), sub, tb.el, rows, foot));
  const start = c => { location.hash = `#/d/${encodeURIComponent(c.device)}?new=${encodeURIComponent(c.name)}`; };
  const inside = (f, d) => f.length > d.length + 1 && f.startsWith(d) && /[\\/]/.test(f[d.length]);
  const starHome = (f, device) => list.flatMap(x => x.copies).filter(c => c.device === device && inside(f, c.path)).reduce((a, c) => a && a.path.length >= c.path.length ? a : c, null);
  function paint() {
    const m = tb.machine(), s = tb.q.value.trim().toLowerCase();
    const shown = list.map(r => ({ ...r, live: r.copies.filter(c => c.online && (!m || c.device === m)) })).filter(r => r.live.length)
      .filter(r => !s || r.name.toLowerCase().includes(s) || (r.origin ?? '').toLowerCase().includes(s));
    const total = list.filter(r => r.copies.some(c => c.online && (!m || c.device === m))).length;
    sub.textContent = `${total} ${total === 1 ? 'project' : 'projects'} · ${m || `${on.length} ${on.length === 1 ? 'machine' : 'machines'}`}`;
    drawRows(keep => [shown.length ? setKids(keep('group', 0, () => h('div', { class: 'group' })), shown.flatMap(r => {
      const choosing = open === r.key && r.live.length > 1;
      const multi = r.live.length > 1;
      const behind = r.live.map(c => { const st = sync[c.device]?.[c.path]; return { c, st, l: syncLine(st), err: pushErr[`${c.device}\n${c.path}`] }; }).filter(x => x.st && (x.l.text || x.err));
      const pushable = behind.filter(x => x.st.pushable && (x.st.upstream ? x.st.changed || x.st.ahead : x.st.first)).map(({ c }) => ({ c, k: `${c.device}\n${c.path}` }));
      const failed = behind.filter(x => x.err);
      // up to 3 starred files inside the project's folder, one tap to open; a file shows under the deepest project holding it
      // (Recruiting's resume under Recruiting, not also under a project that is the whole home folder)
      const files = r.live.flatMap(c => (stars[c.device] ?? []).filter(f => !f.gone && starHome(f.path, c.device) === c)).slice(0, 3);
      const graph = r.copies.some(c => c.graph), when = r.status && since(r.status.at), copies = r.live.map(c => [c.device, c.path, c.name]);
      // each signature holds everything its node draws and its taps use: add to it when one shows something new
      const row = keep(`row/${r.key}`, [r.name, !!r.origin, r.status?.text, when, copies, graph, !!m, choosing, behind.map(({ c, l, err }) => [c.device, l, err])], () => h('button', { class: 'row', type: 'button', 'aria-expanded': multi ? String(choosing) : null,
        onclick: () => { if (!multi) return start(r.live[0]); open = choosing ? null : r.key; paint(); } },
        h('div', { class: 'body' }, h('div', { class: 'name' }, short(r.name)),
          r.status ? h('div', { class: 'meta wrap' }, `${r.status.text} · `, h('span', { class: 'when' }, `updated ${when}`)) : null,
          h('div', { class: 'meta' }, r.origin ? r.key : r.live[0].path),
          behind.map(({ c, l, err }) => h('div', { class: `meta wrap${err ? ' bad' : l.warn ? ' warn' : ''}` }, `${multi ? `${c.device}: ` : ''}${err ? `Push failed: ${pushWhy(err)}` : l.text}`)),
          m ? null : h('div', { class: 'mchips' }, r.live.map(c => h('span', { class: 'mchip' }, icon('machine', 'xs'), c.device)))),
        graph ? h('span', { title: 'Has a graphify graph', 'aria-label': 'has graph' }, icon('graph', 'sm')) : null,
        icon(multi ? 'chev' : 'plus', `chev${choosing ? ' down' : ''}`)));
      const push = ({ c, k }) => h('button', { class: 'act', type: 'button', onclick: async () => {
        busy.add(k); paint();
        try {
          const { state, error } = await api(`${dev(c.device)}sync/push`, { method: 'POST', body: { path: c.path } });
          (sync[c.device] ??= {})[c.path] = state;
          if (error) pushErr[k] = error; else { delete pushErr[k]; toast(`Pushed ${short(r.name)}${multi ? ` on ${c.device}` : ''}`); }
        } catch (err) { pushErr[k] = err.message; }
        busy.delete(k); if (!closed) paint();
      }, disabled: busy.has(k) }, busy.has(k) ? 'Pushing…' : [icon('send', 'sm'), multi ? `Push ${c.device}` : 'Push now']);
      const star = f => h('a', { class: 'act starred', href: `#/d/${encodeURIComponent(f.device)}/file?path=${encodeURIComponent(f.path)}&back=${encodeURIComponent(location.hash)}`, 'aria-label': `Open ${f.name}` }, icon('star', 'sm star-ic'), h('span', {}, f.name));
      const line = !(r.ci || pushable.length || failed.length || files.length) ? row
        : setKids(keep(`line/${r.key}`, 0, () => h('div')), [row, // a wrapper, so no seam between the row and its action
          keep(`acts/${r.key}`, [r.name, copies, r.ci, pushable.map(({ k }) => [k, busy.has(k)]), failed.map(({ c, err }) => [c.device, c.path, err]), files.map(f => [f.device, f.path, f.name])], () => h('div', { class: 'row-acts' },
            r.ci ? ciActs(r.ci, r.live[0]) : null, pushable.map(push), failed.map(({ c, err }) => fixPush(c.device, c, err, 'act')), files.map(star)))]);
      return choosing ? [line, keep(`pick/${r.key}`, copies, () => h('div', { class: 'pick' }, h('span', { class: 'pick-l' }, 'Start on'), r.live.map(c => h('button', { class: 'chip', type: 'button', onclick: () => start(c) }, c.device))))] : [line];
    })) : h('p', { class: 'list-note' }, s ? `No project matches “${tb.q.value.trim()}”.` : m ? `No projects on ${m}. Rescan it, or start one from a folder.` : 'No projects yet. Rescan, or start one from a folder.')]);
    const where = m ? [m] : on;
    drawFoot(keep => [
      keep('new', [where, on.length > 1], () => where.length === 1 ? h('a', { class: 'btn quiet wide', href: `#/d/${encodeURIComponent(where[0])}/new-project` }, icon('folder', 'sm'), `New project from a folder${on.length > 1 ? ` on ${where[0]}` : ''}`)
        : h('div', { class: 'pick top' }, h('span', { class: 'pick-l' }, icon('folder', 'sm'), 'New project from a folder on'), where.map(d => h('a', { class: 'chip', href: `#/d/${encodeURIComponent(d)}/new-project` }, d)))),
      keep('rescan', [where, m], () => h('button', { class: 'btn quiet wide', type: 'button', onclick: async e => {
        const b = e.currentTarget; b.disabled = true;
        await Promise.all(where.map(d => api(`${dev(d)}scan`, { method: 'POST' }).catch(() => {})));
        await load(); toast(`Rescanned ${where.length === 1 ? where[0] : `${where.length} machines`}`); b.disabled = false;
      } }, icon('refresh', 'sm'), m ? `Rescan ${m}` : 'Rescan every machine'))]);
  }
  const same = sameAsLast();
  async function load() {
    try {
      const [l, o] = await Promise.all([api('all/projects'), onlineHubs()]);
      if (closed) return;
      list = l; on = o;
      if (!same([l, o, sync, stars])) { tb.paintChips(o); paint(); }
      // after the list paints: each machine's push state (its hub caches it for a minute)
      o.forEach(d => api(`${dev(d)}sync`).then(st => { sync[d] = st; if (!closed && !same([list, on, sync, stars])) paint(); }, () => {}));
      o.forEach(d => api(`${dev(d)}stars`).then(st => { stars[d] = st; if (!closed && !same([list, on, sync, stars])) paint(); }, () => {}));
    } catch (e) { if (!closed && !list) rows.replaceChildren(h('div', { class: 'error' }, `Couldn't reach the hub: ${e.message}`)); }
  }
  load(); every(15000, load);
}

// ---------- Learning: every project with .hub/learning.txt, as a topic card (server.mjs learnOf). A session is always a new thread
// in the topic's folder; what it remembers is the folder itself (LEARNING.md, path.md, cards.md, notes, journal) and its graph ----------
let learnBusy = false; // a second tap while the first is on its way would start a second agent
const learnStart = async (c, learn, text) => { // → true once it's sent (or waiting to be)
  if (learnBusy) return;
  learnBusy = true;
  try {
    const t = await sendOrWait(c.device, null, { text: text ?? (learn.steps.total ? 'Continue: pick up where I stopped.' : `I want to learn ${learn.title}. Ask me what I already know, then set up my learning path.`), project: c.name });
    used('new-thread');
    location.hash = t ? `#/d/${encodeURIComponent(c.device)}/t/${t.id}` : '#/threads';
    return true;
  } catch (e) { toast(e.message); } finally { learnBusy = false; }
};
async function learnScreen() {
  let list = null, on = [], closed = false, busy = false;
  onCleanup(() => { closed = true; });
  const sub = h('p', { class: 'subtitle num' }, '');
  const today = h('div', {}), rows = h('div', {}, h('div', { class: 'skel' }), h('div', { class: 'skel' }));
  const what = h('input', { type: 'text', placeholder: 'What to learn next?', 'aria-label': 'What do you want to learn?', enterkeyhint: 'go' });
  const make = h('button', { class: 'btn', type: 'submit' }, icon('plus', 'sm'), 'Start');
  const where = h('p', { class: 'list-note' });
  const drawToday = keptList(today), drawRows = keptList(rows), drawWhere = keptList(where);
  const form = h('form', { class: 'learn-new', onsubmit: async e => {
    e.preventDefault();
    if (busy) return; if (!what.value.trim()) return what.focus();
    const d = machine(); busy = true; make.disabled = true; make.replaceChildren(h('span', { class: 'spin', 'aria-hidden': 'true' }), 'Setting up…');
    try {
      const r = await api(`${dev(d)}learn`, { method: 'POST', body: { title: what.value.trim() }, timeout: 0 });
      if (!await learnStart({ device: d, name: r.name }, { title: what.value.trim(), steps: { total: 0 } })) { what.value = ''; load(); } // the topic is there: its row starts it
    } catch (err) { toast(err.message); }
    busy = false; make.disabled = false; make.replaceChildren(icon('plus', 'sm'), 'Start');
  } }, what, make);
  mount(h('main', { class: 'screen' }, bar({ mid: 'Learning' }), h('h1', { class: 'title' }, 'Learning'), sub, today, rows,
    h('h2', { class: 'section' }, 'Learn something new'), form, where));
  const machine = () => on.includes(navDev()) ? navDev() : on[0] ?? navDev();
  const topics = () => list.filter(r => r.learn && r.copies.some(c => c.online)).map(r => ({ ...r, c: r.copies.find(c => c.online) }));
  function paint() {
    const ts = topics(), due = ts.reduce((n, r) => n + r.learn.due, 0);
    sub.textContent = `${ts.length} ${ts.length === 1 ? 'topic' : 'topics'}${due ? ` · ${due} ${due === 1 ? 'card' : 'cards'} to review today` : ''}`;
    const dueBy = ts.filter(r => r.learn.due).map(r => `${r.learn.title}: ${r.learn.due}`).join(' · ');
    drawToday(keep => due ? [keep('today', [due, dueBy], () => h('div', { class: 'group learn-today' }, h('a', { class: 'row', href: '#/learn/review' },
      h('span', { class: 'learn-ic', 'aria-hidden': 'true' }, icon('check', 'sm')),
      h('div', { class: 'body' }, h('div', { class: 'name' }, `Review ${due} ${due === 1 ? 'card' : 'cards'}`),
        h('div', { class: 'meta' }, dueBy)), icon('chev', 'chev'))))] : []);
    drawRows(keep => [ts.length ? setKids(keep('group', 0, () => h('div', { class: 'group' })), ts.map(r => {
      const { learn: l, c } = r, s = l.steps, pct = s.total ? Math.round(100 * s.done / s.total) : 0, when = r.status && since(r.status.at);
      // everything the row draws or its buttons use: add to it when a row shows something new
      return keep(`row/${r.key}`, [l.title, l.icon, s, l.due, r.status?.text, when, c.device, c.path, c.name], () => {
        const row = h('button', { class: 'row top learn-row', type: 'button', onclick: () => learnStart(c, l) },
          h('span', { class: 'learn-ic', 'aria-hidden': 'true' }, l.icon ?? [...l.title][0].toUpperCase()),
          h('div', { class: 'body' }, h('div', { class: 'name' }, l.title),
            r.status ? h('div', { class: 'meta wrap' }, `${r.status.text} · `, h('span', { class: 'when' }, when)) : null,
            h('div', { class: 'meta wrap num' }, s.total ? `Step ${Math.min(s.done + 1, s.total)} of ${s.total}${s.next ? `: ${s.next}` : ' · all done'}` : 'No learning path yet. Tap to set one up.'),
            s.total ? h('div', { class: 'track', role: 'progressbar', 'aria-label': `${s.done} of ${s.total} steps`, 'aria-valuenow': String(pct), 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('div', { class: 'fill', style: { '--w': `${pct}%` } })) : null),
          icon('chev', 'chev'));
        const acts = [
          h('button', { class: 'act', type: 'button', onclick: () => learnStart(c, l) }, icon('send', 'sm'), s.total ? 'Continue' : 'Start'),
          l.due ? h('a', { class: 'act', href: `#/learn/review?d=${encodeURIComponent(c.device)}&p=${encodeURIComponent(c.path)}` }, icon('check', 'sm'), `Review ${l.due}`) : null,
          h('a', { class: 'act', href: `#/d/${encodeURIComponent(c.device)}?new=${encodeURIComponent(c.name)}` }, icon('chat', 'sm'), 'Ask something'),
          h('a', { class: 'act', href: `#/d/${encodeURIComponent(c.device)}/files?path=${encodeURIComponent(c.path)}` }, icon('folder', 'sm'), 'Notes')].filter(Boolean);
        return h('div', {}, row, h('div', { class: 'row-acts' }, acts));
      });
    })) : h('div', { class: 'empty' }, h('p', { class: 'big' }, 'Nothing here yet'), h('p', {}, 'Type what you want to learn below. Each topic gets its own folder, notes and graph.'))]);
    drawWhere(keep => [new Text(`A new topic gets its own folder in ~/learning${on.length > 1 ? ` on ${machine()}` : ''}. Already have a folder? `),
      keep('folder', machine(), () => h('a', { href: `#/d/${encodeURIComponent(machine())}/new-project?learn=1` }, 'Use that folder')), new Text('.')]);
  }
  const same = sameAsLast();
  async function load() {
    try {
      const [l, o] = await Promise.all([api('all/projects'), onlineHubs()]);
      if (closed) return;
      list = l; on = o;
      if (!same([l, o])) paint();
    } catch (e) { if (!closed && !list) rows.replaceChildren(h('div', { class: 'error' }, `Couldn't reach the hub: ${e.message}`)); }
  }
  load(); every(15000, load);
}
// flashcards due today: one topic (d, p), or every topic mixed. Show the answer, then say whether you knew it; the hub moves it
// to its next date (lib.mjs learnReview). cards[0..i) are answered: ok (knew it), n (which answer this is, so a late reply about an
// older one is ignored), was (its schedule from before, while the hub has an answer from this round), saving (its calls, in order)
async function learnReview(params) {
  let cards = null, i = 0, shown = false, closed = false;
  onCleanup(() => { closed = true; });
  const box = h('div', { class: 'learn-review' }, h('div', { class: 'skel' }));
  mount(h('main', { class: 'screen' }, bar({ back: { href: '#/learn', label: 'Learning' }, mid: 'Review' }), h('h1', { class: 'title' }, 'Review'), box));
  const key = e => {
    if (!cards || e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input, textarea')) return; // Ctrl+2 switches tabs
    if (e.key.toLowerCase() === 'u' && !e.repeat) return undo(); // also after the last card
    if (!cards[i]) return;
    if (!shown && (e.key === ' ' || e.key === 'Enter') && !e.target.closest('a, button')) { e.preventDefault(); shown = true; paint(); } // on a link or button, the key is for that
    else if (shown && (e.key === '1' || e.key === '2')) answer(e.key === '2');
  };
  addEventListener('keydown', key); onCleanup(() => removeEventListener('keydown', key));
  const save = (c, body) => api(`${dev(c.device)}learn/review`, { method: 'POST', body: { path: c.path, id: c.id, ...body } });
  // an Undo that didn't get through is sent again before the card's next answer, or that answer would count on top of the old one
  const putBack = async c => { if (c.was !== undefined) { await save(c, { restore: c.was }); c.was = undefined; } };
  const inOrder = (c, f) => { c.saving = (c.saving ?? Promise.resolve()).then(f); };
  const count = () => `${i + 1} of ${cards.length} · ${cards[i].title}${cards[i].topic ? ` · ${cards[i].topic}` : ''}`;
  function answer(ok) {
    const c = cards[i], n = c.n = (c.n ?? 0) + 1;
    c.ok = ok; i++; shown = false; paint();
    toast(ok ? 'Got it' : 'Missed it', { label: 'Undo', onclick: undo });
    inOrder(c, async () => {
      try { await putBack(c); c.was = (await save(c, { right: ok })).was; }
      catch (e) {
        if (c.n !== n) return; // taken back meanwhile
        // shortcut: an answer that was saved but whose reply got lost counts twice when given again, fix when the hub can tell a repeat
        const now = cards[i];
        cards.push(...cards.splice(cards.indexOf(c), 1)); i--;
        if (now) box.querySelector('.subtitle').textContent = count(); else paint(); // the card on screen stays as it is, mid-tap too
        toast(`Not saved, so that card comes back: ${e.message}`);
      }
    });
  }
  function undo() {
    if (!i) return;
    const c = cards[--i];
    c.n++; shown = true; paint();
    document.querySelector('.toast')?.remove();
    inOrder(c, () => putBack(c).then(() => { if (closed) toast('Taken back. That card is due again.'); }, e => toast(`Undo not saved: ${e.message}`)));
  }
  function paint() {
    const c = cards[i], right = cards.filter((x, j) => j < i && x.ok).length;
    if (!c) return box.replaceChildren(h('div', { class: 'empty' }, h('p', { class: 'big' }, cards.length ? 'Done for today' : 'Nothing to review'),
      h('p', { class: 'num' }, cards.length ? `You knew ${right} of ${cards.length}. The ones you missed come back tomorrow.` : 'New cards show up here after your sessions.'),
      h('a', { class: 'btn quiet', href: '#/learn' }, 'Back to Learning')));
    box.replaceChildren(
      h('p', { class: 'subtitle num' }, count()),
      h('div', { class: 'group learn-card' }, h('p', { class: 'q' }, c.q), shown ? h('p', { class: 'a' }, c.a) : null),
      h('div', { class: 'learn-btns' }, shown
        ? [h('button', { class: 'btn quiet', type: 'button', onclick: () => answer(false) }, 'Missed it'), h('button', { class: 'btn', type: 'button', onclick: () => answer(true) }, icon('check', 'sm'), 'Got it')]
        : [h('button', { class: 'btn', type: 'button', onclick: () => { shown = true; paint(); } }, 'Show answer')]));
  }
  try {
    const want = params.get('p'), [l, o] = await Promise.all([api('all/projects'), onlineHubs()]);
    const ts = l.filter(r => r.learn?.due).map(r => ({ r, c: r.copies.find(c => o.includes(c.device) && (!want || (c.path === want && c.device === params.get('d')))) })).filter(x => x.c);
    const errs = [], got = await Promise.all(ts.map(({ r, c }) => api(`${dev(c.device)}learn/cards?path=${encodeURIComponent(c.path)}`)
      .then(x => x.cards.map(k => ({ ...k, device: c.device, path: c.path, title: r.learn.title })), e => { errs.push(e); return []; })));
    if (closed) return;
    if (errs.length && !got.flat().length) throw errs[0]; // not "Nothing to review"
    if (errs.length) toast(`Some cards didn’t load: ${errs[0].message}`);
    cards = got.flat();
    for (let j = cards.length - 1; j > 0; j--) { const k = Math.floor(Math.random() * (j + 1)); [cards[j], cards[k]] = [cards[k], cards[j]]; } // topics mixed
    paint();
  } catch (e) { if (!closed) box.replaceChildren(h('div', { class: 'error' }, `Couldn't reach the hub: ${e.message}`)); }
}

// ---------- a thread's state at a glance: working is the loudest thing on any screen ----------
// running: spinner + "Working 01:23" (ticks every second) + what it's doing; needs you: yellow; failed: red
const elapsedSince = new Map();
const elapsed = (device, id, start) => {
  const reported = Number(start);
  const key = `${device}/${id}`;
  const since = reported || elapsedSince.get(key) || serverNow(device);
  elapsedSince.set(key, since);
  return h('span', { class: 'elapsed clock num', 'data-start': since, 'data-device': device, 'aria-hidden': 'true' }, gameClock(serverNow(device) - since));
};
const refreshElapsed = () => {
  const now = new Map();
  for (const e of document.querySelectorAll('.elapsed[data-start]')) {
    const device = e.dataset.device;
    if (!now.has(device)) now.set(device, serverNow(device));
    const text = gameClock(now.get(device) - Number(e.dataset.start));
    if (e.textContent !== text) e.textContent = text;
  }
};
setInterval(refreshElapsed, 1000);
addEventListener('visibilitychange', refreshElapsed);
addEventListener('pageshow', refreshElapsed);
// desktop: the browser tab says how many are working, or waiting on you
function tabTitle() {
  const ds = devicesCache ?? [], n = ds.reduce((k, d) => k + (d.info?.running ?? 0), 0);
  const ask = ds.reduce((k, d) => k + (d.info?.runningThreads ?? []).filter(t => t.waiting).length, 0);
  document.title = ask ? `(${ask}) needs you · Hub` : n ? `(${n}) working · Hub` : 'Hub';
}
// one state per thread, shown by a symbol: working (spinner, in the account's colour), needs you (question), failed (warning),
// and the finished ones, done (check) and stopped (square), which are the only states drawn greyed out
const stateIcon = (k, cls = '') => k === 'run' ? h('span', { class: `spin st-ic ${cls}`, 'aria-hidden': 'true' })
  : icon({ ask: 'ask', failed: 'alert', stopped: 'stop', done: 'check', idle: 'check' }[k], `sm st-ic ${k} ${cls}`);
// the account, as its name with its colour dot ("● School")
const acctTag = p => p ? h('span', { class: 'acct-tag', style: { '--c': acctColor(p) } }, acctShort(p)) : null;
const joinDots = parts => parts.filter(Boolean).flatMap((x, i) => i ? [' · ', x] : [x]);
function stateBadge(t, mark = true, device) {
  if (t.waiting) return h('span', { class: 'st-badge ask' }, mark ? stateIcon('ask') : null, 'Needs you');
  if (t.status === 'running') return h('span', { class: 'st-badge run' }, mark ? h('span', { class: 'spin', 'aria-hidden': 'true' }) : null, 'Working', [' ', elapsed(device, t.id, t.startedAt)]);
  return null;
}
// the leading mark in a list row is the state's symbol
const leadMark = t => h('span', { class: `lead ${stateOf(t)}`, title: STATE_WORD[stateOf(t)] }, stateIcon(stateOf(t)));
// unread reply (or an agent waiting on the owner): a dot in the accent before the title; its label puts "unread" in the row's name for screen readers
// (one inline span with the title: titles are 2-line clamps, where a separate dot would become its own column)
const renamed = new Map(); // thread id -> its new name while that is being saved: lists fetched or streamed meanwhile still carry the old one
const nameOf = t => renamed.get(t.id) ?? t.title;
const titled = t => isUnread(t) ? h('span', {}, h('span', { class: 'unread', role: 'img', 'aria-label': 'unread' }), nameOf(t)) : nameOf(t);
// the Home Screen icon's number: every machine's unread threads (iOS shows it only for a Home Screen app with notifications on)
const setBadge = list => setBadgeTo(unreadCount(list));
const setBadgeTo = n => { if (!('setAppBadge' in navigator)) return; (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {}); };
const stateClass = t => t.waiting ? ' is-ask' : t.status === 'running' ? ' is-run' : '';
// ---------- thread lists: latest first, or by project (a project with several threads is a collapsible folder) ----------
const store = { get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
// ---------- what you use: used(id) where a feature is really used adds one to today's count on the hub serving the app ----------
// Ids from status.js FEATURES and numbers, nothing else. Sent at most once a minute and when the app is hidden; a failed send is
// dropped. counting: the hub's switch (/api/version), null until it answers. Never in a /preview/ page or a test browser (unless hub.countTest is set)
let tally = {}, tallyT = 0, counting = null;
const countable = () => counting !== false && !location.pathname.startsWith('/preview/') && (!navigator.webdriver || !!store.get('hub.countTest'));
function used(id) {
  if (!countable()) return;
  tally[id] = (tally[id] ?? 0) + 1;
  tallyT ||= setTimeout(sendUsed, 60_000);
}
function dropUsed() { clearTimeout(tallyT); tallyT = 0; tally = {}; }
function sendUsed() {
  const body = JSON.stringify(tally);
  if (!counting || body === '{}') { tallyT = 0; return; }
  dropUsed();
  fetch('/api/used', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {});
}
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && sendUsed());
// a theme counts once a day on each device
function usedTheme() {
  const day = new Date().toLocaleDateString('en-CA'), k = themeKey(), [was, ...ks] = store.get('hub.themeDay', '').split(' ');
  if (!counting || !countable() || (was === day && ks.includes(k))) return;
  store.set('hub.themeDay', [day, ...(was === day ? ks : []), k].join(' ')); used(`theme:${k}`);
}
// a search counts once, when typing starts; e.isTrusted: a box the app filled again itself isn't a new search
function countSearch(q, id) {
  let on = false;
  q.addEventListener('input', e => { const now = !!q.value.trim(); if (now && !on && e.isTrusted) used(id); on = now; });
}
// By project shows the last 24 hours (plus anything working or waiting on you), grouped; History is everything, newest first
const sortMode = () => store.get('hub.sort', 'project') === 'project' ? 'project' : 'history';
const RECENT = 24 * 3600_000;
const recent = t => t.status === 'running' || t.waiting || Date.now() - t.updatedAt < RECENT;
function sortToggle(onChange, cls = 'seg sort') {
  return h('div', { class: cls, role: 'tablist', 'aria-label': 'Sort threads' }, [['project', 'By project'], ['history', 'History']].map(([m, label]) =>
    h('button', { role: 'tab', type: 'button', 'aria-selected': String(sortMode() === m), onclick: () => { store.set('hub.sort', m); if (m === 'history') used('history'); onChange(); } }, label)));
}
// the night shift's own threads stay out of every thread list until its Night chip is on (this device), as in recentFiles:
// most threads are its. One that waits on the owner, or is open, always shows. Every list repaints when the choice changes
const showNight = () => store.get('hub.showNight', '0') === '1';
const setShowNight = on => { store.set('hub.showNight', on ? '1' : '0'); dispatchEvent(new Event('shownight')); };
const onShowNight = f => { addEventListener('shownight', f); onCleanup(() => removeEventListener('shownight', f)); };
const quietNight = t => !!t.night && !t.waiting && t.id !== at.tid;
const nightHidden = t => quietNight(t) && !showNight();
// pinned threads: ids only, on this device. An id with no thread in the list (archived, or its machine is off) isn't drawn
const pinned = () => pinIds(store.get('hub.pins', '[]'));
async function togglePin(id) {
  const now = pinned(), full = now.length >= PIN_MAX && !now.includes(id);
  const next = pinToggle(now, id, full && new Set((await api('all/threads')).map(t => t.id)));
  if (!next) return toast(`${PIN_MAX} threads are pinned already. Unpin one first`);
  store.set('hub.pins', JSON.stringify(next)); dispatchEvent(new Event('pins'));
  toast(next.includes(id) ? 'Pinned to the top of Threads' : 'Unpinned');
}
const keepFocus = e => e.preventDefault(); // on mousedown: a click must not take focus from a title being renamed, which would close it
function nightChip(working) {
  return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(showNight()), 'aria-label': `Night threads${working.length ? `, ${working.length} working` : ''}`, title: 'Night-shift threads',
    onmousedown: keepFocus, onclick: () => setShowNight(!showNight()) }, icon('moon', 'sm'), 'Night',
    working.length ? h('span', { class: 'st-badge run num', style: { '--c': acctColor(working[0].provider) } }, h('span', { class: 'spin', 'aria-hidden': 'true' }), String(working.length)) : null);
}
// above every list: the sort toggle, and the Night chip on a machine that has night threads
function keptToggle(keep, threads, onChange, cls) {
  const night = threads.filter(t => t.night), working = night.filter(t => t.status === 'running' && !t.waiting);
  return setKids(keep('tools', 0, () => h('div', { class: 'list-tools' })), [keep('sort', sortMode(), () => sortToggle(onChange, cls)),
    ...(night.length ? [keep('night', [showNight(), working.length, working[0] && acctColor(working[0].provider)], () => nightChip(working))] : [])]);
}
// the end of a search that night threads match too: how many were left out, and the way to them and back
const nightRow = (keep, n, more, cls) => keep('night-more', [showNight(), n, !!more], () => h('button', { class: cls, type: 'button', onmousedown: keepFocus, onclick: () => setShowNight(!showNight()) },
  icon('moon', 'sm'), showNight() ? 'Hide night threads' : `${n} ${more ? 'more ' : ''}in night threads`));
const noMatch = (q, night) => `No ${night ? 'daytime ' : ''}thread matches “${q}”.`;
// everything a thread's row draws (the relative time as its text, so "5m" still moves): add to it when a row shows something new
const rowSig = t => [nameOf(t), isUnread(t), stateOf(t), t.status, !!t.waiting, t.quiet, t.project?.name, t.provider, acctShort(t.provider), acctColor(t.provider), t.status === 'running' || t.waiting ? t.startedAt : ago(t.updatedAt)];
function keptRow(keep, device, t, more, build) { // more: what this list's rows also depend on
  const el = keep(`${device}/${t.id}`, [rowSig(t), more], build);
  el.thread = t; // a kept row was built from an older copy; renaming edits the current one
  return el;
}
// threads arrive newest first; in project mode, groups keep that order (a group sits where its newest thread would)
function sortedThreads(keep, all, row, { current } = {}) {
  const threads = all.filter(t => !nightHidden(t));
  if (all.length && !threads.length) return [h('p', { class: 'list-note' }, 'Only night-shift threads so far. Turn on Night to see them.')];
  if (sortMode() !== 'project') return threads.map(t => row(t)); // (not .map(row): the index would read as "in a folder")
  const shown = threads.filter(t => recent(t) || t.id === current);
  if (!shown.length) return [h('p', { class: 'list-note' }, threads.length ? 'Nothing in the last 24 hours. Older threads are in History.' : 'No threads.')];
  const groups = new Map(); // clones of one repo on different machines are one folder
  for (const t of shown) { const k = t.repo ?? t.project?.name ?? ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); }
  return [...groups].map(([k, list]) => list.length === 1 ? row(list[0]) : folder(keep, k, list, row, current, list[0].project?.name ?? ''));
}
function folder(keep, key, list, row, current, name = key) {
  const working = list.filter(t => t.status === 'running' && !t.waiting), asks = list.filter(t => t.waiting);
  const active = working.length || asks.length || list.some(t => t.id === current);
  const saved = store.get(`hub.fold.${key}`, null);
  const open = saved == null ? !!active : saved === '1', unread = list.some(isUnread), color = working[0] && acctColor(working[0].provider);
  const d = keep(`folder/${key}`, 0, () => {
    const d = h('details', { class: 'tfolder' });
    // only the owner's own tap, Enter or Space is remembered (toggle also fires when a working thread opens it); the click comes before the change
    d.addEventListener('click', e => e.target.closest('summary') && store.set(`hub.fold.${key}`, d.open ? '0' : '1'));
    return d;
  });
  // it never closes around a name being typed or the row the keyboard is on
  if (d.open !== open && (open || !d.querySelector('.ren-field, .fbody :focus-visible'))) d.open = open;
  return setKids(d, [
    keep(`summary/${key}`, [name, list.length, ago(list[0].updatedAt), unread, asks.length, working.length, color], () => h('summary', {}, icon('chev', 'chev'), icon('folder', 'sm'),
      h('span', { class: 'fb' }, h('span', { class: 'fn' }, unread ? h('span', { class: 'unread', role: 'img', 'aria-label': 'unread inside' }) : null, name ? short(name) : 'No project'),
        h('span', { class: 'fm num' }, [`${list.length} threads`, name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : null, ago(list[0].updatedAt)].filter(Boolean).join(' · '))),
      asks.length ? h('span', { class: 'st-badge ask' }, stateIcon('ask'), asks.length > 1 ? `${asks.length} need you` : 'Needs you')
        : working.length ? h('span', { class: 'st-badge run', style: { '--c': color } }, h('span', { class: 'spin', 'aria-hidden': 'true' }), `${working.length} working`) : null)),
    setKids(keep(`fbody/${key}`, 0, () => h('div', { class: 'fbody' })), list.map(t => row(t, true)))]); // rows inside a folder skip the project name
}
const projTag = name => h('span', { class: 'proj' }, short(name)); // the part of a row's meta line that gives way on a phone
function threadRow(id, t, inFolder = false, where = false, machine = where) {
  const live = t.waiting || t.status === 'running';
  const name = h('div', { class: 'name' }, titled(t));
  const link = h('a', { class: `row${stateClass(t)}`, href: `#/d/${encodeURIComponent(id)}/t/${t.id}`, style: { '--c': acctColor(t.provider) } },
    leadMark(t),
    h('div', { class: 'body' },
      live ? stateBadge(t, false, id) : null,
      name,
      h('div', { class: 'meta num' }, ...joinDots([t.quiet ? h('span', { class: 'warn' }, `No output for ${t.quiet} min`) : null, machine ? onMachine(id) : null, inFolder ? null : projTag(t.project?.name), acctTag(t.provider), live ? null : ago(t.updatedAt)]))),
    where ? null : icon('chev', 'chev'));
  // the all-machines list: a pencil renames the thread right here
  return where ? h('div', { class: `trow${stateClass(t)}`, style: { '--c': acctColor(t.provider) } }, link, renameButton(t, id, name), pinButton(t)) : link;
}
function pinButton(t) {
  const on = pinned().includes(t.id), label = on ? 'Unpin' : 'Pin';
  return h('button', { class: `ren pin${on ? ' is-pinned' : ''}`, type: 'button', 'aria-label': `${label} “${nameOf(t)}”`, title: label, onclick: async e => {
    const had = document.activeElement === e.currentTarget;
    try { await togglePin(t.id); } catch (err) { toast(err.message); }
    if (had && document.activeElement === document.body) document.querySelector('.trow > .pin')?.focus({ preventScroll: true }); // its row left Pinned
  } }, icon('pin', 'sm'));
}
// a hit inside a thread's messages: title, machine, and the words around it (the matched words in full text colour)
function msgRow(x, q) {
  const words = q.split(/\s+/).filter(Boolean).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${words.join('|')})`, 'gi'), at = x.snippet.search(re);
  const text = at > 40 ? `…${x.snippet.slice(at - 30).replace(/^\S{0,29}\s/, '')}` : x.snippet; // a phone shows ~2 lines: keep the match in them
  const parts = text.split(re); // split with a capture group: odd parts are the matches
  return h('a', { class: 'row', href: `#/d/${encodeURIComponent(x.device)}/t/${x.thread.id}?turn=${encodeURIComponent(x.turnId)}` },
    leadMark(x.thread),
    h('div', { class: 'body' }, h('div', { class: 'name' }, x.thread.title),
      h('div', { class: 'meta num' }, ...joinDots([onMachine(x.device), projTag(x.thread.project?.name), ago(x.thread.updatedAt)])),
      h('div', { class: 'meta snip' }, parts.map((p, i) => i % 2 ? h('mark', {}, p) : p))),
    icon('chev', 'chev'));
}
const onMachine = id => h('span', { class: 'on-m', title: `On ${id}` }, icon('machine', 'xs'), id);
// rename in place: the title turns into a field; Enter saves, Escape or leaving it cancels when unchanged
function renameButton(t, device, nameEl) {
  return h('button', { class: 'ren', type: 'button', 'aria-label': `Rename “${t.title}”`, title: 'Rename', onclick: e => {
    e.preventDefault(); e.stopPropagation();
    const row = e.currentTarget.parentElement; t = row.thread ?? t;
    const f = h('input', { class: 'ren-field', value: t.title, 'aria-label': 'Thread name', maxlength: 120, enterkeyhint: 'done' });
    let done = false;
    const finish = async save => {
      if (done) return; done = true;
      const title = f.value.trim().replace(/\s+/g, ' ');
      t = row.thread ?? t; // lists may have been fetched again while it was being typed
      f.replaceWith(nameEl);
      if (!save || !title || title === t.title) return;
      row.keepSig = null; // edited by hand: the next paint draws it afresh
      renamed.set(t.id, title); nameEl.textContent = title;
      try {
        await api(`${dev(device)}threads/${t.id}`, { method: 'PATCH', body: { title } }); toast('Renamed');
        for (const x of [t, row.thread, ...(sideAll ?? []), ...Object.values(sideThreads).flat()]) if (x?.id === t.id) x.title = title;
        statusRevision++; // a list asked for before this still has the old name: its answer is dropped
      } catch (err) { nameEl.textContent = t.title; toast(err.message); }
      if (renamed.get(t.id) === title) renamed.delete(t.id); // not a newer rename's
      paintSide(false); machineStatus.dispatchEvent(new CustomEvent('status', { detail: { id: null } })); // null: only the lists of every machine
    };
    f.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); finish(true); } else if (ev.key === 'Escape') finish(false); });
    f.addEventListener('blur', () => finish(true));
    f.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); }); // typing inside a link mustn't open the thread
    nameEl.replaceWith(f); f.focus(); f.select();
  } }, icon('edit', 'sm'));
}
// ---------- signing in to Claude again from here (server.mjs signingIn): a button, then two steps in place ----------
// One box per account while its screen is open, so a repaint keeps the code being pasted. The code is never saved on this device;
// after a reload (iOS, back from the browser) the hub says whether a sign-in is still open. done(accounts): it worked
const signBoxes = new Map();
const signingIn = () => !!document.activeElement?.closest('.signin form'); // no poll repaints under it
function signInBox(device, account, command, done) {
  const key = `${device}/${account}`, had = signBoxes.get(key);
  if (had) { had.done = done; return had.el; }
  if (!signBoxes.size) onCleanup(() => signBoxes.clear());
  const el = h('div', { class: 'signin' }), box = { el, done }, at = `${dev(device)}accounts/${encodeURIComponent(account)}/signin`;
  function closed(why, focus) {
    const go = h('button', { class: 'btn quiet sm', type: 'button', 'aria-label': `Sign in to ${acctLabel(account)} on ${device}`, onclick: start }, 'Sign in');
    el.replaceChildren(...[go, why ? h('p', { class: 'hint bad', role: 'alert' }, why) : null, h('p', { class: 'hint' }, `Or run this on ${device}:`),
      h('div', { class: 'fix' }, h('code', {}, command), copyButton(command))].filter(Boolean));
    if (focus) go.focus({ preventScroll: true });
  }
  async function start(e) {
    const b = e.currentTarget; b.disabled = true; b.textContent = 'Getting the link…';
    try { opened((await api(at, { method: 'POST' })).url, true); } catch (err) { closed(err.message, true); }
  }
  function opened(url, focus) {
    if (!webLink(url)) return closed('Claude gave no sign-in link.', focus);
    const link = h('a', { class: 'btn sm', href: url, target: '_blank', rel: 'noopener noreferrer' }, 'Open the sign-in page');
    const code = h('input', { type: 'text', placeholder: 'Paste it here', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done' });
    const bad = h('p', { class: 'hint bad', role: 'alert' });
    const go = h('button', { class: 'btn quiet sm', type: 'submit' }, 'Finish'), again = h('button', { class: 'btn quiet sm', type: 'button', hidden: true, onclick: start }, 'Start again');
    const finish = async e => {
      e.preventDefault();
      if (go.disabled || go.hidden) return;
      if (!code.value.trim()) return code.focus();
      go.disabled = true; go.textContent = 'Checking…'; bad.textContent = '';
      try {
        const { email, accounts } = await api(`${at}-code`, { method: 'POST', body: { code: code.value } });
        signBoxes.delete(key); toast(email ? `Signed in as ${email}` : `${acctLabel(account)} is signed in`, { label: 'OK', onclick() {} }); // with a button it stays longer: time to notice a wrong account
        return box.done(accounts);
      } catch (err) { bad.textContent = err.message; go.hidden = err.status === 410; again.hidden = !go.hidden; } // 410: this link is used up
      go.disabled = false; go.textContent = 'Finish';
    };
    el.replaceChildren(h('form', { novalidate: true, onsubmit: finish }, h('ol', {},
      h('li', {}, link, h('p', { class: 'hint' }, `Sign in to ${acctLabel(account)} there. The page then shows a code.`)),
      h('li', {}, field('Code from that page', code), bad,
        h('div', { class: 'acts-row' }, go, again, h('button', { class: 'btn quiet sm', type: 'button', onclick: () => { api(at, { method: 'DELETE' }).catch(() => {}); closed(null, true); } }, 'Cancel'))))));
    if (focus) link.focus({ preventScroll: true });
  }
  signBoxes.set(key, box); closed();
  api(at).then(r => { if (r.url && signBoxes.get(key) === box && !el.querySelector('form, :disabled')) opened(r.url); }, () => {});
  return el;
}
function accountsPanel(id, info, onChange) {
  const now = info.now ?? Date.now();
  return h('div', { class: 'group' }, acctsOf(info).map(({ id: p }) => {
    const a = info.accounts?.[p] ?? {};
    const out = a.limitedUntil && a.limitedUntil > now;
    const pct = a.utilization != null ? Math.round(a.utilization * 100) : null;
    const broken = a.installed && !a.loggedIn && a.broken; // Codex can't read its settings file; the setup script repairs the main account's
    const fix = broken && p === 'codex' ? `cd "${info.hubDir}" && ./bootstrap.sh` : null;
    const state = !a.installed ? 'Not set up on this machine' : !a.loggedIn ? (broken ? `Can’t start: its settings file is broken (${broken.replace(/^Error loading configuration: (.*[\\/])?/, '')}).${fix ? ` To fix it, run this on ${id}:` : ' Correct that line on this machine'}` : a.login ? 'Signed out' : 'Logged out: run the login once on this machine')
      : out ? `Out of usage, back in ${resetIn(a.limitedUntil, now)}` : pct != null ? `${pct}% of the 5-hour window used${a.resetsAt > now ? `, resets in ${resetIn(a.resetsAt, now)}` : ''}`
      : isCodex(p) ? 'Ready. Used once every Claude account is out' : 'Ready. Usage shows after its first turn';
    return h('div', { class: `acct${out ? ' out' : ''}`, style: { '--c': acctColor(p) } },
      h('div', { class: 'who' }, h('span', { class: 'dot' }), acctLabel(p), info.next === p ? h('span', { class: 'tag' }, 'next') : null),
      out ? h('button', { class: 'btn quiet sm', onclick: async () => { try { const acc = await api(`${dev(id)}accounts/${p}/reset`, { method: 'POST' }); onChange({ ...info, accounts: acc }); toast(`${acctLabel(p)} will be tried again`); } catch (e) { toast(e.message); } } }, 'Try again') : h('span'),
      h('div', { class: 'track' }, h('div', { class: 'fill', style: { '--w': `${pct ?? 0}%` } })),
      h('div', { class: `state num${out || broken ? ' bad' : ''}` }, state),
      fix ? h('div', { class: 'fix' }, h('code', {}, fix), copyButton(fix)) : null,
      a.signIn ? h('div', { class: `state num${a.signIn.soon ? ' warn' : ''}` }, a.signIn.text, a.signIn.soon && !a.login ? `. To renew it, run this on ${id}:` : null) : null,
      a.login ? signInBox(id, p, a.login, accounts => onChange({ ...info, accounts })) // an older hub has no login: only the command
        : a.signIn?.soon ? h('div', { class: 'fix' }, h('code', {}, a.signIn.fix), copyButton(a.signIn.fix)) : null);
  }));
}
// the account picker lists that machine's accounts; fillAccounts refreshes it once the machine's /info arrives
function providerSelect(id, value = '') {
  const sel = h('select', { 'aria-label': 'Account' });
  fillAccounts(sel, id, value);
  return sel;
}
function fillAccounts(sel, id, value = sel.value) {
  sel.replaceChildren(h('option', { value: '' }, 'Auto account'), ...acctsOf(infoOf(id)).map(a => h('option', { value: a.id, selected: a.id === value }, a.label)));
}
// model applies to Claude turns (Codex keeps its own), effort to both, permissions map to Codex's sandbox
function settingSelects(t, id) {
  const sel = (label, dflt, opts, v) => h('select', { 'aria-label': label }, dflt ? h('option', { value: '' }, dflt) : null,
    Object.entries(opts).map(([k, l]) => h('option', { value: k, selected: k === v }, l)));
  // skills: Auto routes every request through stack-router; Manual uses one only when you invoke it from the / menu.
  // New threads start with whatever you last picked.
  const lastRouting = (() => { try { return localStorage.getItem('hub.routing') ?? ''; } catch { return ''; } })();
  const routing = sel('Skills', 'Auto (stack-router)', { manual: 'Manual (/ menu only)' }, t ? t.routing : lastRouting);
  routing.addEventListener('change', () => { try { localStorage.setItem('hub.routing', routing.value); } catch {} });
  // Codex accounts get Codex's own models (from that machine's ~/.codex); fillCodexModels refreshes them once /info arrives
  const codexModel = h('select', { 'aria-label': 'Codex model' });
  fillCodexModels(codexModel, id, t?.codexModel ?? '');
  // standing instructions that ride along with every turn of the thread (server caps them at 2000)
  const notes = h('textarea', { rows: 3, maxlength: 2000, placeholder: 'e.g. hints only, no full solutions; talk like a person', 'aria-label': 'Notes for the agent' });
  notes.value = t?.notes ?? '';
  // off by default; the thread screen saves it at once, the new-thread form sends it with the first message
  const untilDone = h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: !!t?.untilDone?.on, 'aria-label': 'Until it’s done' });
  untilDone.addEventListener('change', () => untilDone.checked && used('until-done'));
  notes.addEventListener('change', () => notes.value.trim() && used('agent-notes'));
  return { model: sel('Model', 'Default', MODELS, t?.model), codexModel, effort: sel('Effort', 'Default', EFFORTS, t?.effort), mode: sel('Permissions', null, MODES, t?.mode ?? 'auto'), routing, notes, untilDone };
}
// what a message carries of its pickers, and the way back into them (Edit on a waiting message)
const chosen = (prov, set) => ({ provider: prov.value || '', model: set.model.value, effort: set.effort.value, mode: set.mode.value, routing: set.routing.value, notes: set.notes.value, codexModel: set.codexModel.value });
function useChosen(prov, set, body) {
  if (body.provider !== undefined) prov.value = body.provider;
  if (body.codexModel) set.codexModel.dataset.want = body.codexModel;
  for (const k of ['model', 'effort', 'mode', 'routing', 'notes', 'codexModel']) if (body[k] !== undefined) set[k].value = body[k];
}
function fillCodexModels(sel, id, value = sel.value || sel.dataset.want || '') { // dataset.want: a value set before the list arrived
  if (value) sel.dataset.want = value;
  sel.replaceChildren(h('option', { value: '' }, 'Default (config.toml)'), ...(infoOf(id)?.codexModels ?? []).map(m => h('option', { value: m.id, selected: m.id === value }, m.label)));
}
// account/model/effort/permissions folded into one tappable line
function settingsLine(prov, set, id) {
  const sum = h('span', { class: 'sum' });
  const claudeModel = field('Model', set.model), codexModel = field('Model', set.codexModel);
  const recent = recentNotes(set.notes, id);
  const opts = h('details', { class: 'opts' }, h('summary', {}, icon('tune', 'sm'), sum, icon('chev', 'chev')),
    h('div', { class: 'grid' }, field('Account', prov), field('Permissions', set.mode), claudeModel, codexModel, field('Effort', set.effort), field('Skills', set.routing, 'span2'), h('div', { class: 'notes-f' }, field('Notes for the agent', set.notes), recent.el),
      h('label', { class: 'until-f' }, h('span', { class: 'body' }, h('span', { class: 'name' }, 'Until it’s done'), h('span', { class: 'hint' }, 'Keeps going by itself, up to 5 more turns')), set.untilDone)));
  const paint = () => {
    const cx = isCodex(prov.value); // a Codex account runs Codex's models; Auto and Claude accounts run Claude's
    claudeModel.hidden = cx; codexModel.hidden = !cx;
    const model = cx ? (set.codexModel.selectedOptions[0]?.value ? set.codexModel.selectedOptions[0].textContent : 'Default model') : MODELS[set.model.value] ?? 'Default model';
    sum.textContent = [set.untilDone.checked ? 'Until done' : null, set.notes.value.trim() ? 'Notes' : null, prov.value ? acctShort(prov.value) : 'Auto account', model, set.effort.value ? `${EFFORTS[set.effort.value]} effort` : 'Default effort',
      MODES[set.mode.value], set.routing.value === 'manual' ? 'Manual skills' : null].filter(Boolean).join(' · ');
    recent.paint(); // rows matching the box hide, however the box changed
  };
  for (const x of [prov, set.model, set.codexModel, set.effort, set.mode, set.routing, set.untilDone]) x.addEventListener('change', paint);
  set.notes.addEventListener('input', paint);
  opts.addEventListener('toggle', () => { if (opts.open) recent.load(); });
  paint();
  return { opts, paint };
}
// notes used in this machine's other threads, as rows under the box; a tap only fills the box (saving is unchanged)
function recentNotes(box, id) {
  let list = [];
  const el = h('div', { class: 'note-picks', role: 'group', 'aria-label': 'Notes used before' });
  const paint = () => {
    const rows = list.filter(n => n.text !== box.value.trim()).map(n => h('button', { type: 'button', class: 'note-pick', 'aria-label': n.text,
      onclick: () => { used('agent-notes'); box.value = n.text; box.dispatchEvent(new Event('input')); box.focus(); } }, n.text.split('\n')[0]));
    el.replaceChildren(...(rows.length ? [h('span', {}, 'Used before'), ...rows] : []));
  };
  const load = () => api(`${dev(id)}notes/recent`).then(r => { list = r; paint(); }).catch(() => {}); // an older hub without the route: no rows
  return { el, paint, load };
}
// a <select> gets the picker's look (a <div>, as pickField); the hidden select stays the source of truth for .value and change
const field = (label, el, cls = '') => el.tagName === 'SELECT' ? h('div', { class: `field ${cls}` }, h('span', {}, label), selectPicker(el).el)
  : h('label', { class: `field ${cls}` }, h('span', {}, label), el);
function selectPicker(sel) {
  const opts = () => [...sel.options].map(o => ({ value: o.value, label: o.textContent }));
  const pk = picker({ label: sel.getAttribute('aria-label'), options: opts(), value: sel.value, onPick: v => {
    if (v !== sel.value) { sel.value = v; sel.dispatchEvent(new Event('change')); }
  } });
  const sync = () => { pk.setOptions(opts()); pk.value = sel.value; };
  new MutationObserver(sync).observe(sel, { childList: true, subtree: true }); // fillAccounts/fillCodexModels refill it later
  // code sets sel.value directly (a thread's saved settings) without a change event: repaint on that too
  const { get, set } = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  Object.defineProperty(sel, 'value', { get() { return get.call(sel); }, set(v) { set.call(sel, v); pk.value = get.call(sel); } });
  sel.hidden = true;
  pk.el.append(sel);
  return pk;
}
// ---------- picker: a field that opens a list, searchable when long; every dropdown in the app uses it (projects, time zones, settings) ----------
// options: [{ value, label, group?, find? (extra text to match), recent? (left out of search results) }]. Enter takes the first match.
function picker({ label, options = [], all, value = '', onPick = () => {}, placeholder = 'Search' }) { // all: () => the full list, asked when it first opens
  let cur = value, opts = options, onDoc = null;
  const shown = h('span', { class: 'pk-v' });
  const btn = h('button', { type: 'button', class: 'pk-btn', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': label }, shown, icon('chev', 'pk-ch'));
  const q = h('input', { type: 'search', placeholder, 'aria-label': placeholder, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go' });
  const list = h('div', { class: 'pk-list', role: 'listbox', 'aria-label': label });
  const panel = h('div', { class: 'pk-panel', hidden: true }, q, list);
  const el = h('div', { class: 'pk' }, btn, panel);
  const paint = () => { shown.textContent = opts.find(o => o.value === cur)?.label ?? cur; };
  const close = refocus => {
    panel.hidden = true; btn.setAttribute('aria-expanded', 'false');
    if (onDoc) document.removeEventListener('pointerdown', onDoc, true);
    onDoc = null; if (refocus) btn.focus();
  };
  const pick = o => { cur = o.value; paint(); close(true); onPick(o.value); };
  const fill = () => {
    const s = q.value.trim().toLowerCase();
    const hits = s ? opts.filter(o => !o.recent && `${o.label}\n${o.group ?? ''}\n${o.find ?? ''}`.toLowerCase().includes(s)) : opts;
    let group;
    list.replaceChildren(...(hits.length ? hits.flatMap(o => {
      const head = o.group && o.group !== group ? h('div', { class: 'pk-g' }, o.group) : null;
      group = o.group;
      return [head, h('button', { type: 'button', class: 'pk-o', role: 'option', 'aria-selected': String(o.value === cur), onclick: () => pick(o) }, o.label)];
    }).filter(Boolean) : [h('p', { class: 'pk-none' }, `Nothing matches “${q.value.trim()}”.`)]));
  };
  const open = () => {
    if (all) { opts = all(); all = null; }
    // short lists skip the search box: focusing it would raise the phone keyboard over three options
    panel.hidden = false; btn.setAttribute('aria-expanded', 'true'); q.value = ''; q.hidden = opts.length <= 8; fill();
    (q.hidden ? list.querySelector('[aria-selected="true"]') ?? list.querySelector('.pk-o') : q)?.focus();
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    onDoc = e => { if (!el.contains(e.target)) close(false); };
    document.addEventListener('pointerdown', onDoc, true);
  };
  btn.addEventListener('click', () => (panel.hidden ? open() : close(true)));
  q.addEventListener('input', fill);
  q.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); close(true); }
    else if (e.key === 'Enter') { e.preventDefault(); list.querySelector('.pk-o')?.click(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); list.querySelector('.pk-o')?.focus(); }
  });
  list.addEventListener('keydown', e => {
    const all = [...list.querySelectorAll('.pk-o')], i = all.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); all[i + 1]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); (all[i - 1] ?? q).focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); close(true); }
  });
  paint();
  return { el, get value() { return cur; }, set value(v) { cur = v; paint(); }, setOptions(o) { opts = o; paint(); if (!panel.hidden) fill(); } };
}
// a picker in a form field (a <div>, not a <label>: a label would re-open the list on every tap inside it)
const pickField = (label, pk) => h('div', { class: 'field' }, h('span', {}, label), pk.el);
// a machine's projects as picker options: short names under their folder; search matches the whole path
const projectOptions = projects => {
  const parent = n => n.includes('/') ? n.slice(0, n.lastIndexOf('/')) : 'Home';
  return [...projects].sort((a, b) => (parent(a.name) === 'Home') - (parent(b.name) === 'Home') || parent(a.name).localeCompare(parent(b.name)) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))
    .map(p => ({ value: p.name, label: short(p.name), group: parent(p.name), find: p.name }));
};
function newThreadForm(id, projects, project, onClose, recent = []) {
  // short names under their folder, recent ones first; typing searches every path
  const base = [{ value: '', label: 'Auto: from your message' },
    ...recent.map(n => projects.find(p => p.name === n)).filter(Boolean).map(p => ({ value: p.name, label: short(p.name), group: 'Recent', recent: true })), ...projectOptions(projects)];
  const more = [{ value: '\u0000new', label: 'New project from a folder…', group: 'More' }];
  const proj = picker({ label: 'Project', placeholder: 'Search projects', value: project ?? '', options: [...base, ...more], onPick: v => {
    if (v === '\u0000new') location.hash = `#/d/${encodeURIComponent(id)}/new-project`;
    else if (v.startsWith('\u0001')) { const [, d, name] = v.split('\u0001'); saved.set(`${d}/new`, text.value); saved.set(dkey, ''); location.hash = `#/d/${encodeURIComponent(d)}?new=${encodeURIComponent(name)}`; }
    else sc.load(projects.find(p => p.name === v)?.path);
  } });
  // projects this machine doesn't have: picking one moves the draft to the machine that does
  let allProjects = null;
  api('all/projects').then(all => {
    allProjects = all;
    const elsewhere = all.filter(r => !r.copies.some(c => c.device === id) && r.copies.some(c => c.online));
    proj.setOptions([...base, ...elsewhere.map(r => { const c = r.copies.find(x => x.online); return { value: `\u0001${c.device}\u0001${c.name}`, label: `${short(r.name)} · ${c.device}`, group: 'On other machines', find: r.name }; }), ...more]);
  }).catch(() => {});
  // which machine runs it: switching moves the draft there, keeping the project when that machine has the same repo
  const mach = h('select', { 'aria-label': 'Machine', onchange: () => {
    const d = mach.value;
    if (d === id) return;
    const r = allProjects?.find(x => x.copies.some(c => c.device === id && c.name === proj.value));
    const there = r?.copies.find(c => c.device === d)?.name ?? '';
    saved.set(`${d}/new`, text.value); saved.set(dkey, '');
    if (att.count()) toast('Attachments stay on the form you left; add them again here');
    location.hash = `#/d/${encodeURIComponent(d)}?new=${encodeURIComponent(there)}`;
  } }, h('option', { value: id }, id));
  const machField = field('Machine', mach);
  machField.hidden = true; // until another machine is on
  api('devices').then(ds => {
    const on = ds.filter(d => d.hub).sort((a, b) => b.self - a.self || a.id.localeCompare(b.id));
    mach.replaceChildren(...on.map(d => h('option', { value: d.id, selected: d.id === id }, `${d.id}${d.info?.running ? ` · ${d.info.running} running` : ''}`)));
    machField.hidden = on.length < 2;
  }).catch(() => {});
  const prov = providerSelect(id);
  const set = settingSelects(null, id);
  const text = h('textarea', { placeholder: project ? `What should happen in ${short(project)}?` : 'e.g. fix the camera jitter in battlefield', rows: 4, 'aria-label': 'Message' });
  const dkey = `${id}/new`;
  text.value = saved.get(dkey);
  queueMicrotask(() => att.bind(text, f));
  text.addEventListener('input', () => saved.set(dkey, text.value));
  const sc = shortcuts(id, text);
  sc.load(projects.find(p => p.name === project)?.path);
  const send = h('button', { class: 'btn', type: 'submit' }, icon('send', 'sm'), 'Start');
  const att = attacher();
  const mic = dictation(text);
  if (putBack?.device === id) { useChosen(prov, set, putBack.body); set.untilDone.checked = !!putBack.body.untilDone; putBack = null; }
  const { opts, paint: paintOpts } = settingsLine(prov, set, id);
  const held = {};
  if (!infoOf(id)?.providers) api(`${dev(id)}info`).then(i => { noteInfo(id, i); fillAccounts(prov, id); fillCodexModels(set.codexModel, id); paintOpts(); }).catch(() => {});
  const f = h('form', { class: 'new', onsubmit: async e => {
    e.preventDefault();
    mic.cancel(); // what's in the box is what gets sent
    if (!text.value.trim() && !att.count()) return text.focus();
    send.disabled = true;
    try {
      const t = await sendOrWait(id, null, { text: text.value, project: proj.value || undefined, ...chosen(prov, set), untilDone: set.untilDone.checked }, att.take(), held);
      saved.set(dkey, ''); used('new-thread');
      if (!t) { if (f.isConnected) location.hash = '#/threads'; return; } // it waits at the top of Threads
      location.hash = `#/d/${encodeURIComponent(id)}/t/${t.id}`;
    } catch (err) { toast(err.message); send.disabled = false; }
  } },
  machField,
  pickField('Project', proj),
  text, sc.el, att.strip, att.input, opts,
  h('div', { class: 'new-acts' }, h('button', { class: 'attach', type: 'button', 'aria-label': 'Attach images', onclick: att.open }, icon('image')), mic.btn, h('span', { class: 'grow' }),
    h('div', { class: 'new-end' }, h('button', { class: 'btn quiet', type: 'button', onclick: () => { mic.cancel(); onClose(); } }, 'Cancel'), send)));
  text.addEventListener('keydown', e => sendKey(e, f));
  return f;
}

// a project's saved starters as chips under the new-thread box. A tap only fills the box, with the first <placeholder> selected
// so typing replaces it; long-press (touch) or the hover x (desktop) removes one, with Undo. GET/POST /api/shortcuts
function shortcuts(id, box) {
  let at = null, list = [];
  const chips = h('div', { class: 'sc-chips', role: 'group', 'aria-label': 'Shortcuts' });
  const save = h('button', { type: 'button', class: 'sc-save', onclick: () => edit({ text: box.value }).then(() => toast('Saved as a shortcut')) }, 'Save as shortcut');
  const el = h('div', { class: 'shortcuts' }, chips, save);
  const edit = body => api(`${dev(id)}shortcuts`, { method: 'POST', body: { project: at, ...body } }).then(r => { list = r; paint(); }, e => toast(e.message));
  const remove = s => edit({ text: s.text, remove: true }).then(() => toast('Shortcut removed', { label: 'Undo', onclick: () => edit({ text: s.text }) }));
  const fill = s => {
    used('shortcut');
    box.value = s.text; box.dispatchEvent(new Event('input')); box.focus();
    const r = placeholderAt(s.text) ?? [s.text.length, s.text.length];
    box.setSelectionRange(...r);
  };
  const chip = s => {
    let timer = 0, held = false;
    const b = h('button', { type: 'button', class: 'chip', title: s.text, onclick: () => held ? (held = false) : fill(s), oncontextmenu: e => e.preventDefault() }, s.text.split('\n')[0]);
    const stop = () => clearTimeout(timer);
    b.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') { held = false; timer = setTimeout(() => { held = true; navigator.vibrate?.(10); remove(s); }, 550); } });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, stop);
    return h('span', { class: 'sc' }, b, h('button', { type: 'button', class: 'sc-x', 'aria-label': `Remove shortcut: ${s.text}`, title: 'Remove', onclick: () => remove(s) }, icon('x', 'xs')));
  };
  const paint = () => {
    chips.replaceChildren(...list.map(chip));
    chips.hidden = !list.length;
    save.hidden = !at || !box.value.trim() || list.some(s => s.text === box.value.trim());
    el.hidden = chips.hidden && save.hidden;
  };
  box.addEventListener('input', paint);
  const load = p => { at = p ?? null; list = []; paint(); if (at) api(`${dev(id)}shortcuts?project=${encodeURIComponent(at)}`).then(r => { if (at === p) { list = r; paint(); } }).catch(() => {}); }; // an older hub: none
  return { el, load };
}

// ---------- dictation: a mic button that types what you say into the box ----------
// The browser's own speech recognition where it works; elsewhere (Helium, Firefox) a recording the hub's local Whisper transcribes.
let hubTranscribes = null; // promise: does the hub serving this page have a Whisper (its /api/info says)
function dictation(field, { placeholder = field.placeholder, onText = () => {} } = {}) {
  const speech = speechSupported();
  const btn = h('button', { class: 'attach mic', type: 'button', 'aria-label': 'Dictate', 'aria-pressed': 'false', title: 'Dictate', hidden: !speech }, icon('mic'));
  if (!speech && recorderSupported()) (hubTranscribes ??= api('info').then(i => !!i.transcribe, () => false)).then(ok => { btn.hidden = !ok; });
  const opts = {
    onText: () => { field.dispatchEvent(new Event('input')); onText(); }, // the field's own input handler saves the draft and resizes
    onState: on => { btn.classList.toggle('on', on); btn.setAttribute('aria-pressed', String(on)); btn.setAttribute('aria-label', on ? 'Stop dictation' : 'Dictate'); field.placeholder = on ? (speech ? 'Listening…' : 'Recording…') : placeholder; },
    onBusy: b => { btn.disabled = b; btn.setAttribute('aria-busy', String(b)); btn.replaceChildren(b ? h('span', { class: 'spin', role: 'img', 'aria-label': 'Transcribing' }) : icon('mic')); field.placeholder = b ? 'Transcribing…' : placeholder; },
    onError: toast,
  };
  const d = speech ? createDictation(field, opts) : createRecorder(field, opts);
  btn.addEventListener('click', () => { if (d.listening) return d.stop(); used('dictation'); d.start(); });
  field.addEventListener('input', e => { if (e.isTrusted && d.listening) d.stop(); }); // typing takes over from the mic
  const away = () => document.visibilityState === 'hidden' && d.stop();
  document.addEventListener('visibilitychange', away);
  onCleanup(() => { d.cancel(); document.removeEventListener('visibilitychange', away); });
  return { btn, stop: d.stop, cancel: d.cancel };
}

// ---------- image attachments: downscaled on the phone, sent as base64 ----------
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height)); // a 12 MP photo becomes a few hundred KB; screenshots stay readable
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.86));
  const data = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
  return { type: 'image/jpeg', data, url: URL.createObjectURL(blob) };
}
function attacher(onChange = () => {}) {
  const files = []; let taken = []; // taken: what the last take() handed over to be sent
  // images are downscaled on the phone; anything else (PDF, CSV, code, zip...) goes as-is, up to 20 MB each
  async function add(list) {
    for (const f of list) {
      if (files.length >= 10) { toast('Up to ten attachments'); break; }
      if (f.size > 20_000_000) { toast(`${f.name} is over 20 MB`); continue; }
      const img = /^image\/(jpeg|png|webp|gif|heic|heif)$/.test(f.type);
      try { files.push(img ? { ...(await shrink(f)), name: f.name } : await raw(f)); }
      catch { if (img) try { files.push(await raw(f)); } catch { toast(`Couldn’t read ${f.name || 'that file'}`); } else toast(`Couldn’t read ${f.name || 'that file'}`); }
    }
    paint();
  }
  const raw = f => new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok({ type: f.type || 'application/octet-stream', name: f.name, size: f.size, data: String(fr.result).split(',')[1] }); fr.onerror = no; fr.readAsDataURL(f); });
  const input = h('input', { type: 'file', multiple: true, hidden: true, onchange: async () => { await add([...input.files]); input.value = ''; } });
  const strip = h('div', { class: 'thumbs', hidden: true });
  function paint() {
    strip.hidden = !files.length;
    strip.replaceChildren(...files.map((f, i) => h('div', { class: `thumb${f.url ? '' : ' file'}` }, f.url ? h('img', { src: f.url, alt: `Attachment ${i + 1}` })
        : h('div', { class: 'fchip', title: f.name }, icon('file', 'sm'), h('span', {}, f.name), h('small', { class: 'num' }, size(f.size))),
      h('button', { type: 'button', class: 'rm', 'aria-label': `Remove attachment ${i + 1}`, onclick: () => { URL.revokeObjectURL(f.url); files.splice(i, 1); paint(); } }, icon('x', 'xs')))));
    onChange();
  }
  // paste a screenshot into the text box, or drop image files anywhere on the form
  function bind(field, zone) {
    field.addEventListener('paste', e => {
      const imgs = [...(e.clipboardData?.files ?? [])];
      if (!imgs.length) return;
      if (!e.clipboardData.getData('text/plain')) e.preventDefault(); // a bare image: don't also paste its file name
      add(imgs);
    });
    const hasFiles = e => [...(e.dataTransfer?.types ?? [])].includes('Files');
    zone.addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); zone.classList.add('dropping'); });
    zone.addEventListener('dragleave', e => { if (!zone.contains(e.relatedTarget)) zone.classList.remove('dropping'); });
    zone.addEventListener('drop', e => { if (!hasFiles(e)) return; e.preventDefault(); zone.classList.remove('dropping'); add([...e.dataTransfer.files]); });
  }
  return { input, strip, bind, open: () => input.click(), count: () => files.length,
    take: () => (taken = [...files]).map(f => ({ type: f.type, name: f.name, data: f.data })), clear: () => drop([...files]), clearTaken: () => drop(taken) };
  function drop(list) { for (const f of list) { const i = files.indexOf(f); if (i >= 0) { URL.revokeObjectURL(f.url); files.splice(i, 1); } } paint(); }
}

// ---------- tool calls ----------
const TOOL = { Bash: 'Run', Shell: 'Run', Read: 'Read', Edit: 'Edit', MultiEdit: 'Edit', Write: 'Write', NotebookEdit: 'Edit notebook', Grep: 'Search', Glob: 'Find files',
  WebFetch: 'Fetch', WebSearch: 'Web search', Search: 'Web search', Agent: 'Subagent', Task: 'Subagent', ToolSearch: 'Load tools' };
const toolLabel = n => TOOL[n] ?? (n.startsWith('mcp__') ? n.slice(5).replace('__', ' · ') : n);
const stepIcon = n => /bash|shell/i.test(n) ? 'term' : /edit|write/i.test(n) ? 'edit' : /read/i.test(n) ? 'file' : /grep|glob|search/i.test(n) ? 'search' : /web|fetch/i.test(n) ? 'globe' : /agent|task/i.test(n) ? 'graph' : 'step';
const base = p => (p ?? '').split('/').pop();
// a changed block: shared lines at either end become context, the middle shows as removed then added
function diffLines(old, neu) {
  const a = old ? old.split('\n') : [], b = neu ? neu.split('\n') : [];
  let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0; while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const ctx = l => ({ k: 'ctx', l });
  return [...a.slice(Math.max(0, s - 2), s).map(ctx), ...a.slice(s, a.length - e).map(l => ({ k: 'del', l })),
    ...b.slice(s, b.length - e).map(l => ({ k: 'add', l })), ...a.slice(a.length - e, a.length - e + 2).map(ctx)];
}
function diffView(edits) {
  const rows = edits.flatMap((x, i) => [...(i ? [{ k: 'gap', l: '' }] : []), ...diffLines(x.old, x.new)]);
  const shown = rows.slice(0, 120);
  return h('div', { class: 'diff', role: 'figure', 'aria-label': 'Changes' }, shown.map(r => h('div', { class: r.k }, h('span', { class: 'sg', 'aria-hidden': 'true' }, { add: '+', del: '−' }[r.k] ?? ''), r.l || ' ')),
    rows.length > shown.length ? h('div', { class: 'more' }, `${rows.length - shown.length} more lines`) : null);
}
function stepDetail(it) { // a dotted name is a Codex connector (notion.read_page): its detail is progress text, not a path
  if (it.view?.edits) {
    const rows = it.view.edits.flatMap(x => diffLines(x.old, x.new));
    const add = rows.filter(r => r.k === 'add').length, del = rows.filter(r => r.k === 'del').length;
    return [base(it.view.path), ' ', add ? h('span', { class: 'plus num' }, `+${add}`) : null, del ? h('span', { class: 'minus num' }, ` −${del}`) : null];
  }
  if (it.view?.desc) return it.view.desc;
  return !it.name.includes('.') && /read|write|edit/i.test(it.name) ? base(it.detail) || it.detail : it.detail;
}
function toolBody(it) {
  const v = it.view ?? {}, parts = [];
  if (v.cmd) parts.push(h('pre', { class: 'term' }, h('span', { class: 'ps' }, '$ '), v.cmd, it.output ? h('span', { class: 'o' }, `\n${it.output}`) : null));
  else if (v.edits) { parts.push(h('div', { class: 'path' }, v.path)); parts.push(diffView(v.edits)); if (it.failed && it.output) parts.push(h('pre', { class: 'term bad' }, it.output)); }
  else if (it.output && (it.failed || !/^read$/i.test(it.name))) parts.push(h('pre', { class: `term${it.failed ? ' bad' : ''}` }, it.detail ? h('span', { class: 'ps' }, `${it.detail}\n`) : null, it.output));
  return parts.length ? h('div', { class: 'body' }, parts) : null;
}
function toolStep(it, busy) {
  const head = [icon(stepIcon(it.name), 'sm'), h('span', { class: 'n' }, toolLabel(it.name)), h('span', { class: 'd' }, stepDetail(it)),
    busy ? h('span', { class: 'spin', role: 'img', 'aria-label': 'Running' }) : it.failed ? h('span', { class: 'flag' }, 'failed') : null];
  const body = toolBody(it);
  const cls = `step${it.failed ? ' failed' : ''}`;
  const k = it.id ? `s:${it.id}` : undefined;
  return body ? h('details', { class: cls, 'data-k': k }, h('summary', {}, head), body) : h('div', { class: `${cls} flat`, 'data-k': k }, head);
}
function stepHead(list, busy) {
  const failed = list.filter(i => i.failed).length;
  const names = [...new Set(list.map(i => toolLabel(i.name)))].slice(0, 3).join(', ');
  return h('summary', {}, icon('chev', 'chev'), h('span', { class: 'sum' }, `${list.length} ${list.length === 1 ? 'step' : 'steps'} · ${names}`),
    failed ? h('span', { class: 'flag' }, `${failed} failed`) : null, busy ? h('span', { class: 'spin', role: 'img', 'aria-label': 'Running' }) : null);
}
function stepGroup(list, live) {
  const busy = live && list.at(-1).output == null;
  return h('details', { class: 'steps', open: live, 'data-k': list[0].id ? `g:${list[0].id}` : undefined }, stepHead(list, busy),
    h('div', { class: 'list' }, list.map((it, i) => toolStep(it, busy && i === list.length - 1))));
}
function todoCard(todos) {
  const done = todos.filter(x => x.status === 'completed').length;
  return h('div', { class: 'todo' }, h('div', { class: 'hd num' }, h('b', {}, 'Plan'), ` · ${done} of ${todos.length} done`),
    h('ul', {}, todos.map(x => h('li', { class: x.status }, h('span', { class: 'box', 'aria-hidden': 'true' }, x.status === 'completed' ? icon('check', 'xs') : null),
      h('span', {}, x.text), x.status !== 'pending' ? h('span', { class: 'vh' }, x.status === 'completed' ? ' (done)' : ' (in progress)') : null))));
}
function copyButton(text) {
  const b = h('button', { class: 'act', type: 'button', onclick: async () => {
    try { await navigator.clipboard.writeText(text); b.replaceChildren(icon('check', 'sm'), 'Copied'); setTimeout(() => b.replaceChildren(icon('copy', 'sm'), 'Copy'), 1600); } catch { toast('Couldn’t copy'); }
  } }, icon('copy', 'sm'), 'Copy');
  return b;
}
// what the turn changed in its repo, and whether hub push got it to GitHub
const retrying = new Set(); // 'device\npath' of each Try again in flight, so a repaint keeps the button busy
function changesCard(it, device, repaint) {
  const n = it.files.length + (it.more ?? 0);
  const push = { pending: [h('span', { class: 'spin', 'aria-hidden': 'true' }), 'Pushing'], pushed: [icon('check', 'sm'), it.side ? `Pushed to ${it.branch}` : `Pushed${it.head ? ` ${it.head}` : ''}`],
    unpushed: ['Not pushed'], local: [it.saved ? 'Saved on this PC, not on GitHub' : it.saved === false ? 'Not committed' : 'Local only'] }[it.push] ?? [];
  const dir = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '';
  const card = h('details', { class: 'changes', open: it.files.length <= 4 },
    h('summary', {}, icon('chev', 'chev'), h('span', { class: 'sum num' }, `${n} ${n === 1 ? 'file' : 'files'} changed `,
      it.add ? h('span', { class: 'plus' }, `+${it.add}`) : null, it.del ? h('span', { class: 'minus' }, ` −${it.del}`) : null),
      h('span', { class: `ps ${it.push}${it.saved === false ? ' unpushed' : ''}${it.side ? ' side' : ''}` }, push)),
    it.removed?.map(x => h('p', { class: 'removed' }, `Removed ${x.count} rows from ${x.path}`)),
    h('div', { class: 'files' }, it.files.map(f => h('div', { class: 'f' },
      h('span', { class: 'p' }, h('span', { class: 'dir' }, dir(f.path)), base(f.path)),
      f.new ? h('span', { class: 'fresh' }, 'new') : null,
      h('span', { class: 'num c' }, f.add ? h('span', { class: 'plus' }, `+${f.add}`) : null, f.del ? h('span', { class: 'minus' }, ` −${f.del}`) : null))),
      it.more ? h('div', { class: 'f more' }, `${it.more} more`) : null));
  if (!(it.pushError || it.pushTo)) return card; // no reason and nothing to retry (or saved by an older hub): just "Not pushed"
  const to = it.pushTo, k = `${device}\n${to?.path}`, busy = retrying.has(k);
  return h('div', { class: 'unpushed-card' }, card,
    it.pushError ? h('p', {}, pushWhy(it.pushError)) : null,
    to ? h('div', { class: 'acts-row' },
      h('button', { class: 'btn quiet sm', type: 'button', disabled: busy, onclick: async () => {
        retrying.add(k); repaint();
        try { // the hub saves the new state on the thread and sends it to every open screen
          const { state, error } = await api(`${dev(device)}sync/push`, { method: 'POST', body: { path: to.path } });
          toast(error ? 'Still not pushed' : state?.ahead || state?.changed ? 'Some work is still not pushed' : `Pushed ${short(to.name)}`);
        } catch (e) { toast(e.message); }
        retrying.delete(k); repaint();
      } }, busy ? 'Pushing…' : 'Try again'),
      fixPush(device, to, it.pushError, 'btn quiet sm')) : null);
}
const HIDDEN = new Set(['Skill', 'TodoWrite', 'AskUserQuestion', 'mcp__hub__attach_file', 'hub.attach_file', 'mcp__hub__add_deadline', 'hub.add_deadline', 'mcp__hub__mark_done', 'hub.mark_done', 'mcp__hub__add_night_task', 'hub.add_night_task']); // drawn as labels, the plan card, question cards, file cards, deadline, ticked and night task lines // drawn as the skill labels and the plan card instead

// ---------- thread ----------
function thread(id, tid, jumpTo) { // jumpTo: a message to open at (from search) instead of the latest
  let t = null, live = '', liveTurn = null, settingsShown = false, archived = false;
  // new things ease in once; everything on screen at first paint just appears
  const seen = new Set(); let primed = false;
  const markNew = root => {
    for (const n of [root, ...root.querySelectorAll('[data-k]')]) {
      const k = n.dataset.k; if (!k) continue;
      if (primed && !seen.has(k)) n.classList.add('enter');
      seen.add(k);
    }
    return root;
  };
  const drafts = new Map(); // question id -> answers being picked, so a repaint keeps them
  const unfolded = new Set(); // long pasted messages the owner opened, so a repaint keeps them open
  const turnsEl = h('div', { class: 'turns' }), outEl = h('div', { class: 'turns' });
  const bandWhat = h('div', { class: 'what num' }, 'Loading…');
  const band = h('div', { class: 'band', role: 'status' }, bandWhat);
  const connection = h('p', { class: 'connection', role: 'status', hidden: true }, 'Reconnecting… updates may be delayed.');
  const titleEl = h('h1', { class: 't1' }, ''), where = h('span', { class: 't2' }, '');
  // tap the title to rename the thread
  const titleBtn = h('button', { class: 'tt-btn', type: 'button', 'aria-label': 'Rename thread', title: 'Rename', onclick: () => {
    if (!t) return;
    const f = h('input', { class: 'tt-edit', value: t.title, 'aria-label': 'Thread name', maxlength: 120, enterkeyhint: 'done' });
    let done = false;
    const finish = async save => {
      if (done) return; done = true;
      const name = f.value.trim().replace(/\s+/g, ' ');
      f.replaceWith(titleBtn);
      if (!save || !name || name === t.title) return;
      titleEl.textContent = name;
      try { const r = await api(`${dev(id)}threads/${tid}`, { method: 'PATCH', body: { title: name } }); t = { ...t, ...r, turns: t.turns }; } catch (e) { titleEl.textContent = t.title; toast(e.message); }
    };
    f.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') finish(false); });
    f.addEventListener('blur', () => finish(true));
    titleBtn.replaceWith(f); f.focus(); f.select();
  } }, titleEl);
  const stopTurn = async () => { stop.disabled = true; try { await api(`${dev(id)}threads/${tid}/stop`, { method: 'POST' }); } catch (e) { toast(e.message); stop.disabled = false; } };
  const archive = navIcon('archive', 'Archive thread', async () => {
    try { await api(`${dev(id)}threads/${tid}`, { method: 'DELETE' }); location.hash = '#/threads'; } catch (e) { toast(e.message); }
  });

  // composer: settings, queue, input, send (which turns into Stop while a turn runs and nothing is typed)
  const prov = providerSelect(id);
  const set = settingSelects(null, id);
  const { opts, paint: paintOpts } = settingsLine(prov, set, id);
  // "Until it's done" is saved at once, and the hub switches it off by itself (Stop, your own message, the job ending), so it always shows the record
  const untilRow = set.untilDone.closest('.until-f');
  set.untilDone.addEventListener('change', async () => {
    const on = set.untilDone.checked;
    try { const r = await api(`${dev(id)}threads/${tid}`, { method: 'PATCH', body: { untilDone: on } }); if (t) { t.untilDone = r.untilDone; paintBand(); } }
    catch (e) { toast(e.message); set.untilDone.checked = !on; paintOpts(); }
  });
  // opened straight from a link or notification: get this machine's accounts and Codex models for the pickers
  if (!infoOf(id)?.providers) api(`${dev(id)}info`).then(i => { noteInfo(id, i); fillAccounts(prov, id); fillCodexModels(set.codexModel, id); paintOpts(); if (t) paintAll(); }).catch(() => {}); // redraw: names and colours
  const queueEl = h('div', { class: 'queue', hidden: true });
  const input = h('textarea', { rows: 1, placeholder: 'Follow up…', 'aria-label': 'Message' });
  const send = h('button', { class: 'round send', type: 'submit', 'aria-label': 'Send' }, icon('send'));
  const stop = h('button', { class: 'round stop', type: 'button', 'aria-label': 'Stop this turn', hidden: true, onclick: stopTurn }, icon('stop'));
  const att = attacher(() => paintSend());
  const attach = h('button', { class: 'attach', type: 'button', 'aria-label': 'Attach images', onclick: att.open }, icon('image'));
  const mic = dictation(input);
  // commands: "/" (button or typed) opens quick actions plus every skill and command this machine's Claude reported
  const cmdsEl = h('div', { class: 'cmds', hidden: true, role: 'listbox', 'aria-label': 'Commands' });
  const cmdBtn = h('button', { class: 'attach', type: 'button', 'aria-label': 'Commands', title: 'Commands', onclick: () => {
    if (!cmdsEl.hidden) return closeCmds();
    if (!input.value.trim()) { input.value = '/'; grow(); }
    paintCmds(true); input.focus();
  } }, icon('slash'));
  // before the thread has loaded (opened offline) the pickers only show defaults: send just the ones touched, or the defaults would replace the thread's own
  const untouched = chosen(prov, set);
  const sendText = async (text, more, images, held) => {
    const starts = t?.status !== 'running'; // a queued one shows over the box: the reader stays where they are
    await sendOrWait(id, tid, { text, ...Object.fromEntries(Object.entries(chosen(prov, set)).filter(([k, v]) => settingsShown || v !== untouched[k])), ...more }, images, held);
    if (starts) toEnd();
  };
  const QUICK = [['Compact', '/compact', true], ['Context', '/context', true], ['Usage', '/usage', true], ['Review', '/code-review'], ['Fork thread', null], ['Ask about this thread', null], ['Report a problem with this screen', null], ['Do it tonight', null], ['Save as notes', null]];
  async function askAbout() { used('ask-thread'); if (t) await askInHubRepo(id, askAboutThread(t, id)); }
  // take what was sent out of the box; on a slow line more was typed by now, and that stays
  function emptyBox(sent) {
    const now = input.value.trim();
    input.value = now.startsWith(sent) ? now.slice(sent.length).trimStart() : now; saved.set(dkey, input.value); grow();
  }
  // the box's text (or "carry on") joins Up next on the machine that works at night, in this thread's project
  async function doTonight() {
    const text = input.value.trim(), night = (await api('devices')).find(d => d.hub && d.info?.night?.enabled);
    if (!night) return toast('Night shift is off; turn it on in the Night tab');
    const task = await api(`${dev(night.id)}night/tasks`, { method: 'POST', body: { text, thread: { id: tid, title: t?.title ?? '', project: t?.project } } });
    used('tonight');
    if (text) { emptyBox(text); paintSend(); }
    toast(`Added to tonight · ${task.missing ? `hub (${short(task.missing)} isn’t on ${night.id})` : short(task.project)}`, { label: 'Undo', onclick: () =>
      api(`${dev(night.id)}night/tasks/${task.id}`, { method: 'DELETE' }).then(() => toast('Taken off tonight’s list'), e => toast(e.message)) });
  }
  function closeCmds() { cmdsEl.hidden = true; if (input.value.trim() === '/') { input.value = ''; grow(); paintSend(); } }
  async function paintCmds(force) {
    const m = /^\/(\S*)$/.exec(input.value); // only while the command name is being typed
    if (!m && !force) return void (cmdsEl.hidden = true);
    cmdsEl.hidden = false;
    commandsCache[id] ??= api(`${dev(id)}commands`).catch(() => []);
    const list = await commandsCache[id], q = (m?.[1] ?? '').toLowerCase();
    const codex = t?.provider === 'codex';
    const hits = list.filter(c => c.name.toLowerCase().includes(q) && !(codex && c.kind === 'builtin')).sort((a, b) => b.name.startsWith(q) - a.name.startsWith(q)).slice(0, 60);
    cmdsEl.replaceChildren(
      ...(q ? [] : [h('div', { class: 'chips' }, [...QUICK.filter(([label]) => label !== 'Save as notes' || showNextSteps(t)), [pinned().includes(tid) ? 'Unpin thread' : 'Pin thread', null]].map(([label, cmd, claudeOnly]) => h('button', { class: 'chip', type: 'button', disabled: claudeOnly && codex, title: claudeOnly && codex ? 'Claude only' : cmd ?? { 'Fork thread': 'A new thread with this conversation so far', 'Ask about this thread': 'A new thread in the hub repo, with this thread’s id and record already typed', 'Report a problem with this screen': 'A new thread in the hub repo, with this screen, theme, window size, browser and recent errors already typed', 'Do it tonight': 'Add what’s typed (or “carry on”) to tonight’s Up next, in this project', 'Pin thread': 'Keep it at the top of the Threads tab, on this device', 'Save as notes': 'A dated notes folder with a plain summary, the exact numbers and every file you attached here' }[label],
        onclick: async () => {
          closeCmds(); used('quick-actions');
          try {
            if (cmd) await sendText(cmd);
            else if (label === 'Ask about this thread') await askAbout();
            else if (label === 'Report a problem with this screen') await reportProblem();
            else if (label === 'Do it tonight') await doTonight();
            else if (/^(P|Unp)in thread$/.test(label)) await togglePin(tid);
            else if (label === 'Save as notes') { used('save-notes'); await sendText(saveNotesText(tid)); }
            else { const f = await api(`${dev(id)}threads/${tid}/fork`, { method: 'POST' }); used('fork'); location.hash = `#/d/${encodeURIComponent(id)}/t/${f.id}`; toast('Forked into a new thread'); }
          } catch (e) { toast(e.message); }
        } }, label)))]),
      ...(hits.length ? hits.map(c => h('button', { class: 'cmd', type: 'button', role: 'option', onclick: () => {
          input.value = `/${c.name} `; grow(); paintSend(); cmdsEl.hidden = true; input.focus();
        } }, h('span', { class: 'n' }, `/${c.name}`), c.desc ? h('span', { class: 'd' }, c.desc) : null))
        : [h('p', { class: 'cmd-empty' }, list.length ? `No command matches “/${q}”.` : 'No commands yet.')]));
  }
  // editing a sent message: sending replaces it and everything after it
  let editing = null;
  const editBar = h('div', { class: 'editing', hidden: true }, icon('edit', 'sm'), h('span', {}, 'Editing. The replies after this message will be replaced.'),
    h('button', { type: 'button', class: 'qb', 'aria-label': 'Cancel editing', onclick: () => endEdit() }, icon('x', 'sm')));
  const dkey = `${id}/${tid}`;
  function startEdit(turn) {
    mic.cancel(); editing = turn; editBar.hidden = false; attach.hidden = true; cmdBtn.hidden = true; cmdsEl.hidden = true; att.clear();
    input.value = turn.text; grow(); paintSend(); input.focus();
  }
  function endEdit() { mic.cancel(); editing = null; editBar.hidden = true; attach.hidden = false; cmdBtn.hidden = false; input.value = saved.get(dkey); grow(); paintSend(); } // back to the draft
  const rewind = async (turnId, text) => {
    try { await api(`${dev(id)}threads/${tid}/rewind`, { method: 'POST', body: { turnId, text, ...chosen(prov, set) } }); return true; }
    catch (e) { toast(e.message); return false; }
  };
  let busy = false;
  const held = {};
  // the hub refused an exact repeat of the last message (409): say so here, keep the text, and let the owner send it anyway
  const dupText = h('span', {}, '');
  const dupBar = h('div', { class: 'editing', role: 'status', hidden: true }, dupText,
    h('button', { type: 'button', class: 'btn sm quiet', onclick: () => submit(true) }, 'Send again'));
  // LeetCode typed in a thread that isn't the practice one: offer to move it (Send still sends here, the note never blocks)
  let lcDone = false;
  const lcBar = h('div', { class: 'editing', role: 'status', hidden: true }, h('span', {}, 'Looks like LeetCode. Send it to your practice thread?'),
    h('button', { type: 'button', class: 'btn sm quiet', onclick: () => { lcDone = true; lcBar.hidden = true; moveToPractice().catch(e => toast(e.message)); } }, 'Move it'),
    h('button', { type: 'button', class: 'btn sm quiet', onclick: () => { lcDone = true; lcBar.hidden = true; submit(false); } }, 'Send here'));
  const paintLc = () => { lcBar.hidden = lcDone || !!editing || t?.project?.name === 'leetcode' || !looksLikeLeetCode(input.value); };
  // the newest ~/leetcode thread on this machine with the text in its box, else the new-thread form there (Auto routes LeetCode to it)
  async function moveToPractice() {
    const text = input.value, [list, projs] = await Promise.all([api(`${dev(id)}threads`), api(`${dev(id)}projects`).catch(() => [])]);
    const home = list.filter(x => x.project?.name === 'leetcode' && x.id !== tid).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (att.count()) toast('Attachments stay here; add them again there');
    input.value = ''; saved.set(dkey, ''); grow(); paintSend();
    const k = `${id}/${home?.id ?? 'new'}`, was = saved.get(k).trimEnd(); // under what was already typed there
    saved.set(k, was ? `${was}\n${text}` : text);
    location.hash = `#/d/${encodeURIComponent(id)}${home ? `/t/${home.id}` : `?new=${projs.some(p => p.name === 'leetcode') ? 'leetcode' : ''}`}`;
  }
  async function submit(again) {
    if (busy) return;
    mic.cancel(); // what's in the box is what gets sent
    const text = input.value.trim();
    if (!text && !att.count()) return input.focus();
    busy = true; send.disabled = true; dupBar.hidden = true;
    if (editing) { if (text && await rewind(editing.id, text)) { endEdit(); toEnd(); } }
    else try {
      await sendText(text, again ? { again: true } : {}, att.take(), held);
      cmdsEl.hidden = true; emptyBox(text); att.clearTaken(); paintOpts(); opts.open = false;
      if (picking) endPick();
    } catch (err) { if (err.status === 409) { dupText.textContent = err.message; dupBar.hidden = false; } else toast(err.message); }
    busy = false; send.disabled = false; paintSend();
  }
  // one tap fills the box and sends it the Send button's way, so the duplicate guard and the queue still apply
  const nextEl = h('div', { class: 'next-steps', role: 'group', 'aria-label': 'Quick follow-ups', hidden: true },
    NEXT_STEPS.map(([label, text]) => h('button', { class: 'chip', type: 'button', title: text, onclick: () => { used('follow-up'); input.value = text; grow(); submit(false); } }, label)));
  // the last reply claims something nobody checked: name it under the reply, and one tap asks the agent to check it (a Stop hook could loop and burn usage)
  let doubts = [];
  const doubtEl = h('p', { class: 'note doubt', role: 'status', hidden: true });
  const finishBtn = h('button', { class: 'chip', type: 'button', hidden: true, onclick: () => {
    used('follow-up');
    input.value = `Your last reply said: ${doubts.join('; ')}. Check these now with your tools and report what you saw; if something truly can't be checked, say why and what it needs.`; grow(); submit(false);
  } }, 'Finish it');
  nextEl.prepend(finishBtn);
  // picking rows of the last reply (a table or numbered list): each button adds a line naming the picked rows to the box, unsent, so several groups go in one message
  let picking = null; // id of the turn whose rows are tappable
  const picked = new Set(); // positions in pickRows of that turn
  const pickCount = h('span', { class: 'num' });
  const pickBar = h('div', { class: 'pickbar', role: 'group', 'aria-label': 'Picked rows', hidden: true }, pickCount, pickButtons(v => usePicks(v)));
  let retag = false; // this reply's rows already have tags: its Pick rows changes those, as in a file
  function paintPick() { pickCount.textContent = `${picked.size} picked`; pickBar.hidden = !picked.size; pickBar.querySelector('.closed').hidden = !tags.jobs; paintSend(); }
  function endPick() {
    const was = t?.turns.find(x => x.id === picking);
    picking = null; picked.clear();
    if (was) drawTurn(was);
    paintPick();
  }
  function togglePick(turn) {
    if (picking === turn.id) endPick(); else { endPick(); tags.stop(); retag = tags.rows?.some(r => tags.marks[r.label]); picking = turn.id; drawTurn(turn); }
    turnsEl.querySelector(`[data-id="${CSS.escape(turn.id)}"] .act[aria-pressed]`)?.focus({ preventScroll: true });
  }
  function usePicks(verb) {
    used('pick-rows');
    const box = turnsEl.querySelector(`[data-id="${CSS.escape(picking)}"]`);
    if (retag && verb !== 'Ask') tags.set(markRows(tags.marks, tags.rows.filter((_, i) => picked.has(i)).map(r => r.label), verb));
    else addLine(pickedLine(verb, pickRows(box).filter((_, i) => picked.has(i)).map(r => rowLabel(r.cells, r.n))));
    unpick(box, picked);
    paintPick();
    if (verb === 'Ask') { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }
  function addLine(line) { // under what's already typed, unsent
    input.value = input.value.trim() ? `${input.value.trimEnd()}\n${line}` : line;
    if (!editing) saved.set(dkey, input.value);
    grow();
  }
  // the last reply's rows, tagged by going through its job links. The marks outlive that reply, so an answer never gets lost under a new one
  const tags = rowTags({ key: `${dkey}/marks`, cls: 'act', gone: 'Not in the last reply', says: u => listed.get(u), around: f => stick(f), changed: () => paintSend(),
    onstart: () => { if (picking) endPick(); },
    onanswer: r => { const mine = myJobs(), rest = mine.filter(j => !r.links.includes(j.url)); if (rest.length < mine.length) keepJobs(rest); }, // answered here: "did you apply?" doesn't ask again
    send: e => {
      addLine(markedText('your reply', tags.marks, [], linkOf([...turnsEl.querySelectorAll('.turn.ended')].flatMap(x => namedRows(x)))));
      tags.set({});
      if (!e.detail) input.focus(); // from the keyboard: the button it was on is gone
    } });
  tags.goBtn.dataset.last = ''; // data-last: only the last turn has it, so addTurn takes it off when a new one starts
  let tagging = null; // id of the turn those rows are in
  // job links opened from a reply wait here for "did you apply?", newest first. Kept on this device only ('hub.jobs': { t: thread, url, name, at }),
  // 20 a thread, for a day. Read again on every paint, so a second tab's answers count
  const jobsKept = () => { try { return JSON.parse(store.get('hub.jobs', '[]')).filter(j => Date.now() - j.at < OUT_DAY); } catch { return []; } };
  const myJobs = () => jobsKept().filter(j => j.t === dkey);
  const keepJobs = mine => { store.set('hub.jobs', JSON.stringify([...jobsKept().filter(j => j.t !== dkey), ...mine.slice(-20)])); paintSend(); };
  const jobNameEl = h('span', { class: 'jn' }), jobMore = h('span', { class: 'num' });
  const jobX = h('button', { class: 'qb', type: 'button', onclick: e => answerJob(null, e) }, icon('x', 'sm'));
  const jobBar = h('div', { class: 'jobbar', role: 'group', 'aria-label': 'Job link you opened', hidden: true },
    h('div', { class: 'jl', role: 'status' }, jobNameEl, h('span', {}, ': did you apply?'), jobMore),
    h('div', { class: 'jb' }, ['I applied', 'Later', 'Skip'].map(v => h('button', { class: 'chip', type: 'button', onclick: e => answerJob(v, e) }, v)), jobX));
  function answerJob(verb, e) {
    const mine = myJobs(), j = mine.pop();
    if (verb) used('job-link');
    if (j && verb) { const what = `${j.name} ${j.url}`.trim(); addLine(verb === 'I applied' ? `I applied to ${what}` : pickedLine(verb, [what])); }
    keepJobs(mine);
    if (jobBar.hidden && !e.detail) input.focus(); // answered from the keyboard: the button it was on is gone
  }
  // drawn at the tap, not on coming back: an iPhone Home Screen app opens links in a sheet and may never be hidden. The link itself opens as always
  const onLink = e => {
    const a = e.button < 2 && e.target.closest('.prose a[target="_blank"]');
    if (!a || !looksLikeJob(a.href)) return;
    const cells = [...a.closest('tr')?.cells ?? []].map(ownText);
    keepJobs([...myJobs().filter(j => j.url !== a.href), { t: dkey, url: a.href, name: jobName(a.textContent, cells), at: Date.now() }]);
  };
  turnsEl.addEventListener('click', onLink); turnsEl.addEventListener('auxclick', onLink); // auxclick: a middle click opens it too
  function paintJobs() {
    const mine = editing || !pickBar.hidden || tags.going ? [] : myJobs(), j = mine.at(-1);
    jobBar.hidden = !j;
    if (j) {
      const name = j.name || new URL(j.url).hostname, more = mine.length > 1 ? `${mine.length - 1} more` : '';
      if (jobNameEl.title !== name) { jobNameEl.title = name; jobNameEl.textContent = name.length > 60 ? `${name.slice(0, 59).trimEnd()}…` : name; jobX.setAttribute('aria-label', `Don’t ask about ${name}`); }
      if (jobMore.textContent !== more) jobMore.textContent = more;
    }
    const only = input.value.trim();
    linkEl.hidden = !!editing || /\s/.test(only) || !looksLikeJob(only);
    const link = linkEl.hidden ? '' : only;
    if (link !== pasted) { pasted = link; listed.delete(link); if (link) lookUp(); }
    const says = listed.get(link) === '' ? 'Not on this project’s list' : listed.get(link) ?? ''; // never "you haven't applied": the list can be behind
    if (saysEl.textContent !== says) saysEl.textContent = says;
    saysEl.hidden = !says;
  }
  // the box holds one job link and nothing else: the two things usually said about it, added after the link, unsent
  const linkEl = h('div', { class: 'next-steps job-words', role: 'group', 'aria-label': 'About this job link', hidden: true }, ['I applied to this', 'Did I apply to this?'].map(v =>
    h('button', { class: 'chip', type: 'button', onclick: () => { used('job-link'); input.value = `${input.value.trim()} ${v}`; saved.set(dkey, input.value); grow(); paintSend(); input.focus(); } }, v)));
  // what the project's own list (.hub/links.txt) says about the job links in finished replies and the one in the box. link → its label,
  // '' not on the list, null nothing to say (no list, lines that disagree, no answer); not there: not asked yet
  const listed = new Map();
  let pasted = '', again = false, askTimer = 0, asking = Promise.resolve();
  const saysEl = h('p', { class: 'note says', role: 'status', hidden: true });
  function lookUp(all) { // all: ask about every link again. The wait makes a burst one call: a link typed by hand, a turn's last events
    again ||= !!all;
    clearTimeout(askTimer); askTimer = setTimeout(() => { asking = asking.then(askList).catch(() => {}); }, 180);
  }
  onCleanup(() => clearTimeout(askTimer));
  async function askList() { // one at a time, so an older answer never lands on a newer one
    const project = t?.project?.path, all = again; again = false;
    const urls = [...new Set([...[...turnsEl.querySelectorAll('.turn.ended')].flatMap(jobLinks).map(a => a.href), pasted])].filter(u => u && (all || !listed.has(u)));
    if (!project || !urls.length) return;
    const got = await linkLabels(id, project, urls);
    if (left) return;
    if (all) listed.clear();
    for (const [u, l] of got) listed.set(u, l);
    steady(() => turnsEl.querySelectorAll('.turn.ended').forEach(tagLinks));
    tags.paint(); // paintSend too
  }
  function tagLinks(root) {
    if (!t.project) return;
    for (const a of jobLinks(root)) { if (!listed.has(a.href)) lookUp(); tagLink(a, listed.get(a.href)); }
  }
  const form = h('form', { class: 'composer', 'aria-label': 'Thread message', onsubmit: e => { e.preventDefault(); submit(false); } },
    h('div', { class: 'wrap' }, opts, queueEl, editBar, cmdsEl, att.strip, att.input, doubtEl, nextEl, pickBar, jobBar, tags.el, saysEl, linkEl, lcBar, h('div', { class: 'box' }, attach, cmdBtn, input, mic.btn, stop, send), dupBar));
  // one line is exactly button height, so the text and the image/send buttons share a centre line
  const grow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, innerHeight * 0.4)}px`; };
  input.addEventListener('input', () => { dupBar.hidden = true; if (!editing) { saved.set(dkey, input.value); paintCmds(); } grow(); paintSend(); });
  input.addEventListener('keydown', e => { if (e.key === 'Escape' && !cmdsEl.hidden) return void closeCmds(); sendKey(e, form); });
  // jump back to the newest message after scrolling up
  const jump = h('button', { class: 'jump', type: 'button', 'aria-label': 'Jump to latest', hidden: true, onclick: () => { follow = true; page.scrollTo({ top: page.scrollHeight, behavior: 'smooth' }); } }, icon('chev', 'sm'));
  mount(h('main', { class: 'screen has-composer thread' }, bar({ back: { href: '#/threads', label: 'Threads' }, mid: h('div', { class: 'tt' }, titleBtn, where), end: [archive], always: true }), band, connection, turnsEl, outEl), jump, form);
  let follow = true, stickFrame = 0, pinNext = false, lastY = page.scrollTop; // lastY: where the page was at the last scroll event or pin()
  const onScroll = () => {
    const y = page.scrollTop, gap = toBottom();
    // any move up is the reader leaving, however small: a reply being written would pull them back before they got far. Ending up at the very
    // end is the page getting shorter, not them. route()'s own jump to the top reports here too, after the thread is drawn: no move up
    if (y < lastY) { if (gap > 4) follow = false; }
    else if (y > lastY && gap < 40) follow = true;
    lastY = y;
    jump.hidden = nearBottom();
  };
  addEventListener('scroll', onScroll, { passive: true, capture: true });
  onCleanup(() => { removeEventListener('scroll', onScroll, true); cancelAnimationFrame(stickFrame); });
  input.value = saved.get(dkey); grow();
  att.bind(input, form);
  const ro = new ResizeObserver(() => {
    document.documentElement.style.setProperty('--composer-h', `${form.offsetHeight}px`);
    if (follow && t) pin(); // the suggestions row appearing makes the page taller: stay on the latest message
  });
  ro.observe(form); if (shell) ro.observe(page); // the keyboard makes .page shorter
  onCleanup(() => ro.disconnect());

  const toBottom = () => page.scrollHeight - page.clientHeight - page.scrollTop, nearBottom = () => toBottom() <= 140;
  const pin = () => { page.scrollTo({ top: page.scrollHeight }); lastY = page.scrollTop; };
  const toEnd = () => { if (left) return; follow = true; pin(); }; // sending shows the newest message, also to someone who had scrolled up; not on the next screen, if they left before the hub answered
  const stick = f => {
    onScroll(); // a move the browser hasn't reported yet: once f has made the page longer, a page that got shorter looks like the reader moving up
    const was = follow && (nearBottom() || !primed); // opening a thread always lands on the latest message
    f();
    if (was) lastY = page.scrollTop;
    pinNext ||= was;
    stickFrame ||= requestAnimationFrame(() => { // once a frame, and the only one there is to cancel
      stickFrame = 0; const down = pinNext && follow; pinNext = false;
      if (down) pin(); else jump.hidden = nearBottom(); // text added below someone who left moves nothing, so no scroll event shows the arrow
    });
  };
  // the reader stays on the line they were on, whatever f did to the page above it. When f drew its turn again, that is the same line of the new copy
  const linesIn = el => [...el.querySelectorAll('.msg-user, .prose :is(p, li, tr, pre, h1, h2, h3, h4)')];
  const steady = f => {
    const top = band.getBoundingClientRect().bottom, line = follow && nearBottom() ? null : linesIn(turnsEl).find(n => n.getBoundingClientRect().top >= top);
    const y = line?.getBoundingClientRect().top, turn = line?.closest('[data-id]'), nth = turn ? linesIn(turn).indexOf(line) : -1;
    stick(f);
    const again = turn && !line.isConnected && turnsEl.querySelector(`[data-id="${CSS.escape(turn.dataset.id)}"]`), now = line?.isConnected ? line : again && linesIn(again)[nth];
    const moved = now && now.getBoundingClientRect().top - y;
    if (moved) page.scrollBy({ top: moved, behavior: 'instant' }); // only then: a scroll call can stop a flick on a phone
  };
  // images load lazily and push the page taller after the jump; stay on the latest message unless the reader scrolled up
  turnsEl.addEventListener('load', () => { if (follow) pin(); }, true);

  // messages waiting for a connection sit under the last turn, in the place the real one takes; both change in one paint
  const outSeen = new Set(); let outKey = '[]';
  function paintOut() {
    const there = new Set([...(t?.turns ?? []), ...(t?.queue ?? [])].map(x => x.clientId).filter(Boolean));
    const latest = new Set([t?.turns.findLast(x => x.role === 'user'), ...(t?.queue ?? [])].map(x => x?.text)); // a hub on older code doesn't keep the clientId
    const isHere = e => there.has(e.clientId) || (e.sent && latest.has(e.body.text.trim()));
    const mine = outbox.list().filter(e => e.device === id && e.tid === tid), left = mine.filter(e => !isHere(e)), key = JSON.stringify(left);
    if (key !== outKey) {
      outKey = key;
      stick(() => outEl.replaceChildren(...left.map(e => h('div', { class: `msg-user-wrap${primed && !outSeen.has(e.clientId) ? ' enter' : ''}` },
        h('div', { class: `msg-user${looksLikeCode(e.body.text) ? ' code' : ''}` }, e.body.text), outLine(e), outActs(e, editWaiting)))));
      for (const e of left) outSeen.add(e.clientId);
    }
    for (const e of mine) if (isHere(e)) outbox.drop(e.clientId);
  }
  async function editWaiting(e) {
    if (e.gone) return editInNewForm(e);
    if (!(await takeBack(e))) return;
    if (editing) endEdit();
    useChosen(prov, set, e.body); paintOpts();
    input.value = input.value.trim() ? `${input.value}\n${e.body.text}` : e.body.text;
    saved.set(dkey, input.value); grow(); paintSend(); input.focus();
  }
  paintOut(); onOutbox(paintOut);
  tags.paint(); // before any reply has finished nothing else paints the tray: it showed as an empty box

  // while a turn runs, Stop is always there; Send joins it (as "queue") once there's something to send
  function paintSend() {
    const running = t?.status === 'running', has = !!input.value.trim() || att.count() > 0;
    stop.hidden = !running || !!editing; if (!running) stop.disabled = false;
    send.hidden = running && !has && !editing;
    send.disabled = busy || !has;
    paintLc(); paintJobs(); tags.el.hidden = !!editing;
    send.setAttribute('aria-busy', String(busy));
    send.setAttribute('aria-label', editing ? 'Send edited message' : running ? 'Queue message' : 'Send');
    input.placeholder = editing ? 'Edit your message' : running ? 'Queue a follow-up…' : 'Follow up…';
    if (picking && (t?.status !== 'idle' || t.turns.at(-1)?.id !== picking)) return endPick(); // a new turn started: the old reply's rows are done
    if (tagging && (t?.status !== 'idle' || t.turns.at(-1)?.id !== tagging)) { tagging = null; return tags.show(null, null); }
    nextEl.hidden = busy || !!editing || !pickBar.hidden || !jobBar.hidden || tags.going || !showNextSteps(t, has);
    doubts = nextEl.hidden ? [] : unchecked(t.turns.at(-1).items?.findLast(i => i.kind === 'text')?.text);
    doubtEl.textContent = doubts.join(' · '); doubtEl.hidden = finishBtn.hidden = !doubts.length;
  }
  function paintQueue() {
    const q = t?.queue ?? [];
    queueEl.hidden = !q.length;
    queueEl.replaceChildren(...q.map((m, i) => h('div', { class: 'q' },
      h('span', { class: 'k' }, i ? 'Then' : 'Next'),
      h('span', { class: 't' }, m.text),
      h('button', { class: 'qb', type: 'button', 'aria-label': 'Edit queued message', onclick: async () => {
        try { await api(`${dev(id)}threads/${tid}/queue/${m.id}`, { method: 'DELETE' }); input.value = input.value.trim() ? `${input.value}\n${m.text}` : m.text; if (!editing) saved.set(dkey, input.value); grow(); paintSend(); input.focus(); } catch (e) { toast(e.message); }
      } }, icon('edit', 'sm')),
      h('button', { class: 'qb', type: 'button', 'aria-label': 'Remove queued message', onclick: async () => {
        try { await api(`${dev(id)}threads/${tid}/queue/${m.id}`, { method: 'DELETE' }); } catch (e) { toast(e.message); }
      } }, icon('x', 'sm')))));
  }
  function paintBand() {
    if (!t || archived) return;
    const last = t.turns.at(-1);
    const reported = sideThreads[id]?.find(x => x.id === tid);
    const view = reported && reported.serverNow >= (t.serverNow ?? 0) ? reported : t;
    const provider = providerOf(view), kind = stateOf(view);
    const running = view.status === 'running';
    band.style.setProperty('--c', acctColor(provider));
    band.className = `band${kind === 'ask' ? ' ask' : running ? ' running' : kind === 'failed' ? ' failed' : kind === 'stopped' ? ' stopped' : ''}`;
    const word = STATE_WORD[kind];
    // while a turn runs the band shows its elapsed time; otherwise the final word and when
    const time = running ? null : last?.endedAt ? since(last.endedAt) : '';
    band.classList.toggle('quiet', kind === 'done' || kind === 'stopped'); // finished: the only state drawn greyed out
    bandWhat.replaceChildren(...[stateIcon(kind), h('b', {}, word),
      running ? elapsed(id, t.id, view.startedAt ?? last?.startedAt) : null,
      provider || time ? h('span', { class: 'band-meta' }, ...joinDots([acctTag(provider), time])) : null,
      view.quiet ? h('span', { class: 'band-quiet num' }, `No output for ${view.quiet} min`) : null,
      t.queue?.length ? h('span', { class: 'deck num' }, `${t.queue.length} queued`) : null,
      t.untilDone?.on ? h('span', { class: 'deck num' }, `Until done · ${t.untilDone.left} left`) : null].filter(Boolean));
    archive.disabled = running;
    paintSend();
  }
  onMachineStatus(id, paintBand);
  // Codex's sandbox refused the work; the button flips this thread to Bypass (as the settings panel would) and asks again
  function sandboxCard(it) {
    const retry = it.retry && t.mode !== 'bypassPermissions' ? h('button', { class: 'btn sm', type: 'button', onclick: async e => {
      const b = e.currentTarget; b.disabled = true;
      set.mode.value = 'bypassPermissions'; set.mode.dispatchEvent(new Event('change'));
      try { await sendText('Try that again: you now have full access.'); } catch (err) { b.disabled = false; toast(err.message); }
    } }, 'Run again with full access') : null;
    return h('div', { class: 'note-card sandbox', role: 'note' }, icon('shield', 'sm'), h('div', {}, h('p', {}, it.text), retry));
  }
  function renderTurn(turn) {
    if (turn.role === 'user') return userBubble(turn);
    const el = h('div', { class: `turn${turn.status === 'running' ? '' : ' ended'}`, 'data-id': turn.id, 'data-k': turn.id, style: { '--c': acctColor(turn.items.find(i => i.kind === 'seam')?.to ?? turn.provider) } });
    // name whoever started the turn and how it ran; each handoff seam names who took over after that
    const first = turn.items.find(i => i.kind === 'seam')?.from ?? turn.provider;
    const how = [modelOf(turn, first), turn.effort ? `${EFFORTS[turn.effort]} effort` : null, turn.mode && turn.mode !== 'auto' ? MODES[turn.mode] : null].filter(Boolean);
    if (first) el.append(h('div', { class: 'who-line', style: { '--c': acctColor(first) } }, h('span', { class: 'dot' }), acctLabel(first), how.length ? h('span', { class: 'how' }, ` · ${how.join(' · ')}`) : null));
    const skills = [...new Set(turn.items.filter(i => i.kind === 'tool' && i.name === 'Skill' && i.detail).map(i => i.detail))];
    if (skills.length) el.append(h('div', { class: 'skills' }, icon('step', 'sm'), h('span', {}, `Skills: ${skills.join(', ')}`)));
    const plan = turn.items.findLast(i => i.kind === 'tool' && i.name === 'TodoWrite' && i.view?.todos?.length);
    if (plan) el.append(todoCard(plan.view.todos));
    const running = turn.status === 'running';
    let group = null;
    const flush = liveGroup => { if (group) el.append(stepGroup(group, liveGroup)); group = null; };
    const said = x => turn.untilDone ? replyStatus(x)?.rest ?? x : x; // "Until it's done": the STATUS line stays in the record, off the screen
    turn.items.forEach((it, idx) => {
      if (it.kind === 'tool') { if (!HIDDEN.has(it.name)) (group ??= []).push(it); return; }
      flush(false);
      const at = el.childElementCount;
      if (it.kind === 'text') { if (said(it.text)) el.append(linkPaths(prose(said(it.text)))); }
      else if (it.kind === 'seam') el.append(h('div', { class: 'seam', role: 'note' }, h('span', { class: 'lab' },
        h('span', { class: 'dot from', style: { '--cf': acctColor(it.from) } }), '→', h('span', { class: 'dot to', style: { '--ct': acctColor(it.to) } }),
        ` ${acctLabel(it.to)} took over · ${it.reason}`, it.until > Date.now() ? h('span', { class: 'num' }, ` · back in ${countdown(it.until - Date.now())}`) : null)));
      else if (it.kind === 'approval') el.append(approvalCard(it));
      else if (it.kind === 'question') el.append(questionCard(it));
      else if (it.kind === 'changes') el.append(changesCard(it, id, () => repaintTurn(turn)));
      else if (it.kind === 'file') el.append(fileCard(it));
      else if (it.kind === 'deadline') el.append(deadlineLine(it));
      else if (it.kind === 'ticked') el.append(tickedLine(it));
      else if (it.kind === 'nighttask') el.append(nightTaskLine(it));
      else if (it.kind === 'note' && it.sandbox) el.append(sandboxCard(it));
      else if (it.kind === 'note') el.append(it.tone === 'error' ? h('div', {}, h('span', { class: 'stamp bad' }, 'Failed'), h('div', { class: 'note bad' }, it.text)) : h('p', { class: 'note' }, it.text));
      // streamed text was already on screen, so only cards and notes ease in
      if (it.kind !== 'text') el.children[at]?.setAttribute('data-k', `${turn.id}:${idx}`);
    });
    flush(running);
    if (running && liveTurn === turn.id && live) el.append(prose(live, 'prose live'));
    else if (running && !turn.items.some(i => (i.kind === 'approval' || i.kind === 'question') && i.status === 'pending')) el.append(h('p', { class: 'note live' }, 'Working'));
    if (turn.status === 'stopped') el.append(h('span', { class: 'stamp muted' }, 'Stopped'));
    if (turn.status === 'interrupted') el.append(h('div', {}, h('span', { class: 'stamp muted' }, 'Interrupted'), h('p', { class: 'note' }, 'The hub restarted during this turn.'),
      !archived && t.turns.at(-1) === turn && t.status === 'idle' ? h('button', { class: 'btn sm', type: 'button', 'data-last': '', onclick: async e => {
        const b = e.currentTarget; b.disabled = true;
        try { await sendText('Continue where you left off. The hub restarted during your last turn, so first check what was already done (git status, files) before redoing anything.'); } catch (err) { b.disabled = false; toast(err.message); }
      } }, 'Continue') : null));
    if (!running) tagLinks(el);
    const text = turn.items.filter(i => i.kind === 'text').map(i => said(i.text)).filter(Boolean).join('\n\n');
    const isLast = !archived && t.turns.at(-1) === turn, asked = t.turns[t.turns.indexOf(turn) - 1];
    const settled = !running && isLast && t.status === 'idle', canPick = settled && pickRows(el).length > 0;
    if (settled) { tagging = turn.id; tags.show(el, namedRows(el)); }
    if (canPick && picking === turn.id) markPickable(el, pickRows(el), picked, paintPick);
    if (!running && (text || (isLast && asked))) el.append(h('div', { class: 'acts' }, text ? copyButton(text) : null,
      isLast && asked ? h('button', { class: 'act', type: 'button', 'data-last': '', onclick: async e => { e.currentTarget.disabled = true; await rewind(asked.id); } }, icon('refresh', 'sm'), 'Retry') : null,
      canPick ? h('button', { class: 'act', type: 'button', 'data-last': '', 'aria-pressed': String(picking === turn.id), title: 'Tap rows, then say what happened to them', onclick: () => togglePick(turn) }, icon('check', 'sm'), 'Pick rows') : null, canPick ? tags.goBtn : null));
    return el;
  }
  // file paths in a reply open the file viewer on this machine: inline `code` that is a path, and bare absolute paths in the text.
  // Relative ones resolve against the thread's project (no project: the hub repo, where Auto threads run)
  function linkPaths(el) {
    const hubDir = infoOf(id)?.hubDir, base = t.project?.path ?? hubDir, home = homeOf(base) ?? homeOf(hubDir) ?? undefined;
    const link = (f, kid) => h('a', { class: 'pathlink', href: `#/d/${encodeURIComponent(id)}/file?path=${encodeURIComponent(f.path)}${f.line ? `&line=${f.line}` : ''}&back=${encodeURIComponent(location.hash)}`, title: f.path }, kid);
    for (const c of el.querySelectorAll('code')) {
      const f = !c.closest('pre, a') && filePathIn(c.textContent, base, home);
      if (f) c.replaceWith(link(f, c.cloneNode(true)));
    }
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: n => n.parentElement.closest('code, a, pre') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    const texts = []; while (walk.nextNode()) if (walk.currentNode.data.search(PATH_IN_TEXT) > -1) texts.push(walk.currentNode);
    for (const n of texts) {
      const parts = []; let from = 0;
      for (const m of n.data.matchAll(PATH_IN_TEXT)) {
        const f = filePathIn(m[0], base, home);
        if (!f) continue;
        parts.push(n.data.slice(from, m.index), link(f, m[0])); from = m.index + m[0].length;
      }
      if (parts.length) n.replaceWith(...parts, n.data.slice(from));
    }
    return el;
  }
  const imgUrl = n => `/api/${dev(id)}threads/${tid}/images/${n}`;
  // a file kept with this thread opens in the file viewer; Back comes here
  const viewHref = (stored, from, extra = '') => `#/d/${encodeURIComponent(id)}/file?path=${encodeURIComponent(stored)}&from=${encodeURIComponent(from ?? '')}${extra}&back=${encodeURIComponent(location.hash)}`;
  // the agent put a date in Coming up, ticked an item off, or put a task on the night list; Undo takes back only what this very line did
  function undoLine(it, said, name, list, draw) {
    return h('p', { class: 'note dl-line' }, said,
      it.added && !it.undone ? h('button', { class: 'act', type: 'button', 'aria-label': `Undo: ${name}`, onclick: async e => {
        const b = e.currentTarget; b.disabled = true;
        try { Object.assign(it, await api(`${dev(id)}threads/${tid}/${list}/${it.id}`, { method: 'DELETE' })); b.closest('.dl-line')?.replaceWith(draw(it)); } catch (err) { toast(err.message); b.disabled = false; }
      } }, 'Undo') : null);
  }
  function deadlineLine(it) {
    const say = it.undone ? 'Removed from Coming up' : it.added ? 'Added to Coming up' : 'Already in Coming up';
    return undoLine(it, h('span', {}, `${say}: ${it.action}, due ${dueDay(it.due, new Date().toLocaleDateString('en-CA'))}`), it.action, 'deadlines', deadlineLine);
  }
  function tickedLine(it) {
    const say = it.undone ? 'Open again' : it.added ? 'Ticked off' : 'Already ticked off';
    return undoLine(it, h('span', {}, `${say}: ${it.action}`), it.action, 'ticks', tickedLine);
  }
  function nightTaskLine(it) {
    const say = it.undone ? 'Taken off the night shift' : it.added ? 'Added to the night shift' : 'Already on the night shift';
    const old = it.replaced && (it.undone ? 'the one-off task is back' : 'replaces the one-off task');
    return undoLine(it, h('a', { href: `#/d/${encodeURIComponent(id)}/night` }, [`${say}: ${it.title}`, it.when, short(it.project), old].filter(Boolean).join(' · '), icon('chev', 'xs')), it.title, 'nighttasks', nightTaskLine);
  }
  function fileCard(it) {
    const raw = `/api/${dev(id)}fs/raw?path=${encodeURIComponent(it.stored)}`, ver = t.versions?.[it.id]; // the agent sent this name before
    return h('div', { class: 'file-card' },
      it.image ? h('a', { class: 'fc-img', href: viewHref(it.stored, it.src), 'aria-label': `Open ${it.name}` }, h('img', { src: raw, alt: it.caption ?? it.name, loading: 'lazy' })) : null,
      h('a', { class: 'fc-row', href: viewHref(it.stored, it.src) }, icon(it.image ? 'image' : 'file', 'sm'),
        h('span', { class: 'fc-b' }, h('span', { class: 'fc-nl' }, h('span', { class: 'fc-n' }, it.name), ver ? h('span', { class: 'tag num' }, `v${ver.v}`) : null),
          h('span', { class: 'fc-m num' }, [size(it.size), it.caption].filter(Boolean).join(' · '))),
        icon('chev', 'chev')),
      h('div', { class: 'fc-acts' }, h('a', { class: 'act', href: `${raw}&download=1`, download: it.name }, icon('download', 'sm'), 'Download'),
        ver ? h('a', { class: 'act', href: viewHref(it.stored, it.src, `&diff=${encodeURIComponent(ver.prev)}&v=${ver.v}&was=${ver.was}`) }, icon('eye', 'sm'), 'What changed') : null,
        /\.(md|markdown)$/i.test(it.name) ? h('button', { class: 'act', type: 'button', onclick: e => openAsPdf(id, it.stored, e.currentTarget) }, icon('file', 'sm'), 'PDF') : null,
        ...locate(id, it.src, it.stored)));
  }
  // a long paste shows its first 8 lines; the newest message always shows in full
  const folds = turn => looksLikeCode(turn.text) && turn.text.split('\n').length > 12 && !unfolded.has(turn.id);
  function userBubble(turn) {
    const wrap = h('div', { class: 'msg-user-wrap', 'data-id': turn.id, 'data-k': turn.id });
    if (turn.images?.length) wrap.append(h('div', { class: 'imgs' }, turn.images.map((n, i) =>
      h('a', { href: imgUrl(n), target: '_blank', rel: 'noopener', 'aria-label': `Attached image ${i + 1}` }, h('img', { src: imgUrl(n), alt: '', loading: 'lazy',
        // an upload that was cleaned up (or a state copy without uploads/) gets a plain tile, not a broken-image box
        onerror: e => e.currentTarget.parentElement.replaceWith(h('div', { class: 'gone' }, 'Image no longer available')) })))));
    if (turn.files?.length) wrap.append(h('div', { class: 'files' }, turn.files.map(f =>
      h('a', f.stored ? { class: 'fchip', href: viewHref(f.stored, f.name), title: `Open ${f.name}` } : { class: 'fchip', href: `/api/${dev(id)}threads/${tid}/files/${f.id}/${encodeURIComponent(f.name)}`, download: f.name, title: `Download ${f.name}` },
        icon('file', 'sm'), h('span', {}, f.name), h('small', { class: 'num' }, size(f.size))))));
    const lastUser = t.turns.findLast(x => x.role === 'user') === turn;
    // the newest message shows its actions; tap an older one to reveal them
    const code = looksLikeCode(turn.text), lines = turn.text.split('\n');
    const fold = !lastUser && folds(turn);
    const bubble = h('div', { class: `msg-user${code ? ' code' : ''}`, role: 'button', tabindex: 0, 'aria-expanded': String(lastUser), onclick: () => { if (!wrap.querySelector('.acts.always')) wrap.classList.toggle('show'); } }, fold ? lines.slice(0, 8).join('\n') : turn.text);
    const more = fold ? h('button', { class: 'act more', type: 'button', onclick: () => { unfolded.add(turn.id); bubble.textContent = turn.text; more.remove(); } }, `Show all ${lines.length} lines`) : null;
    wrap.append(bubble, ...(more ? [more] : []),
      h('div', { class: `acts end${lastUser ? ' always' : ''}` }, copyButton(turn.text),
        archived ? null : h('button', { class: 'act', type: 'button', 'data-edit-turn': '', onclick: () => startEdit(turn) }, icon('edit', 'sm'), 'Edit')));
    return wrap;
  }
  // Claude's AskUserQuestion: pick options (or write your own), then send; Skip lets it decide
  function questionCard(it) {
    const done = it.status !== 'pending';
    if (done) return h('div', { class: `qcard ${it.status}` },
      h('div', { class: 'hd' }, icon(it.status === 'answered' ? 'check' : 'x', 'sm'), h('b', {}, it.status === 'answered' ? 'You answered' : it.status === 'denied' ? 'Skipped' : 'No answer')),
      it.questions.map(q => h('div', { class: 'qa' }, h('div', { class: 'qq' }, q.question), it.answers?.[q.question] ? h('div', { class: 'aa' }, it.answers[q.question]) : null)));
    const d = drafts.get(it.id) ?? drafts.set(it.id, it.questions.map(() => ({ picked: new Set(), other: '' }))).get(it.id);
    const ready = () => d.every(x => x.picked.size || x.other.trim());
    const submit = h('button', { class: 'btn', type: 'button', disabled: !ready(), onclick: async e => {
      e.currentTarget.disabled = true;
      const answers = Object.fromEntries(it.questions.map((q, i) => [q.question, [...d[i].picked, d[i].other.trim()].filter(Boolean).join(', ')]));
      try { await api(`${dev(id)}threads/${tid}/approvals/${it.id}`, { method: 'POST', body: { answers } }); drafts.delete(it.id); } catch (err) { toast(err.message); submit.disabled = !ready(); }
    } }, 'Send answer');
    const skip = h('button', { class: 'btn quiet', type: 'button', onclick: async () => {
      try { await api(`${dev(id)}threads/${tid}/approvals/${it.id}`, { method: 'POST', body: { allow: false } }); drafts.delete(it.id); } catch (err) { toast(err.message); }
    } }, 'Skip');
    return h('div', { class: 'qcard pending', role: 'group', 'aria-label': 'Claude asks' },
      h('div', { class: 'hd' }, icon('ask', 'sm'), h('b', {}, it.questions.length > 1 ? `Claude has ${it.questions.length} questions` : 'Claude asks')),
      it.questions.map((q, i) => {
        // an option's preview (a mock-up or code sketch) shows under the list for the option last tapped or focused; text only
        const pv = q.options.some(o => o.preview) ? h('pre', { class: 'qpreview', tabindex: '0', 'aria-label': 'Preview' }) : null;
        const preview = o => { if (pv) { pv.textContent = o.preview ?? ''; pv.hidden = !o.preview; } };
        const opts = q.options.map(o => {
          const b = h('button', { class: 'opt', type: 'button', 'aria-pressed': String(d[i].picked.has(o.label)), onfocus: () => preview(o), onclick: () => {
            preview(o);
            if (q.multiSelect) d[i].picked.has(o.label) ? d[i].picked.delete(o.label) : d[i].picked.add(o.label);
            else { d[i].picked.clear(); d[i].picked.add(o.label); d[i].other = ''; other.value = ''; }
            for (const x of opts) x.setAttribute('aria-pressed', String(d[i].picked.has(x.dataset.v)));
            submit.disabled = !ready();
          } }, h('span', { class: 'mark', 'aria-hidden': 'true' }, icon('check', 'xs')), h('span', { class: 'ol' }, h('b', {}, o.label), o.description ? h('span', {}, o.description) : null));
          b.dataset.v = o.label;
          return b;
        });
        if (q.options.length) preview(q.options.find(o => d[i].picked.has(o.label)) ?? q.options[0]);
        const other = h('input', { type: 'text', class: 'other', placeholder: q.options.length ? 'Or write your own…' : 'Your answer', value: d[i].other, 'aria-label': `Your own answer to: ${q.question}`,
          oninput: () => { d[i].other = other.value; if (!q.multiSelect && other.value.trim()) { d[i].picked.clear(); for (const x of opts) x.setAttribute('aria-pressed', 'false'); } submit.disabled = !ready(); } });
        return h('fieldset', { class: `qq-set${q.multiSelect ? ' multi' : ''}` }, h('legend', {}, q.header ? h('span', { class: 'qh' }, q.header) : null, h('span', { class: 'qt' }, q.question),
          q.multiSelect ? h('span', { class: 'qm' }, 'Pick any') : null), h('div', { class: 'opts-list' }, opts), pv, other);
      }),
      h('div', { class: 'btns' }, skip, submit));
  }
  function approvalCard(it) {
    const pending = it.status === 'pending';
    const answer = allow => async e => {
      const btns = [...e.currentTarget.parentNode.children];
      btns.forEach(b => (b.disabled = true));
      try { await api(`${dev(id)}threads/${tid}/approvals/${it.id}`, { method: 'POST', body: { allow } }); } catch (err) { toast(err.message); btns.forEach(b => (b.disabled = false)); }
    };
    const verdict = { allowed: 'Allowed', denied: 'Denied', expired: 'No answer' }[it.status];
    return h('div', { class: `approval ${it.status}`, role: pending ? 'group' : 'note', 'aria-label': `Permission request: ${toolLabel(it.name)}` },
      h('div', { class: 'hd' }, icon(pending ? 'shield' : it.status === 'allowed' ? 'check' : 'x', 'sm'), h('b', {}, pending ? `Allow ${toolLabel(it.name).toLowerCase()}?` : verdict),
        !pending ? h('span', { class: 'what' }, toolLabel(it.name)) : null),
      toolBody(it) ?? (it.detail ? h('pre', { class: 'term' }, it.detail) : null),
      pending ? h('div', { class: 'btns' }, h('button', { class: 'btn quiet', type: 'button', onclick: answer(false) }, 'Deny'), h('button', { class: 'btn', type: 'button', onclick: answer(true) }, 'Allow')) : null);
  }
  const modelOf = (turn, p) => p && p !== 'codex' && turn.model ? MODELS[turn.model] : null;
  // a streaming turn sends dozens of events a second and a long turn takes tens of ms to draw: draw each turn at most once a frame
  const dirty = new Map(); // turn id -> what changed: 'live' (its streamed text), the index of a step, 'all'
  let dirtyFrame = 0;
  onCleanup(() => cancelAnimationFrame(dirtyFrame));
  function repaintTurn(turn, what = 'all') {
    dirty.set(turn.id, (dirty.get(turn.id) ?? new Set()).add(what));
    dirtyFrame ||= requestAnimationFrame(() => {
      dirtyFrame = 0;
      for (const [k, what] of dirty) {
        const box = what.size === 1 && what.has('live') && turnsEl.querySelector(`[data-id="${CSS.escape(k)}"] > .prose.live`);
        if (box) { stick(() => box.replaceWith(prose(live, 'prose live'))); continue; }
        const x = t.turns.find(y => y.id === k); if (x && !drawSteps(x, what)) drawTurn(x); // by id: a snapshot may have replaced t since
      }
      dirty.clear();
    });
  }
  // only steps of the group at the end changed: draw just those, the rest keeps its elements. false: the whole turn has to be drawn
  function drawSteps(turn, what) {
    if (turn.status !== 'running') return false;
    const list = turn.items.slice(turn.items.findLastIndex(i => i.kind !== 'tool') + 1).filter(i => !HIDDEN.has(i.name)); // the group renderTurn ends with
    const at = [...what].map(i => list.indexOf(turn.items[i])).sort((a, b) => a - b); // -1: not a step of that group, or 'live' or 'all'
    const end = turnsEl.querySelector(`[data-id="${CSS.escape(turn.id)}"]`)?.lastElementChild, group = end?.matches('.live') ? end.previousElementSibling : end;
    if (at[0] < 0 || !list[0].id || !group?.matches('details.steps') || group.dataset.k !== `g:${list[0].id}`) return false;
    const [head, rows] = group.children, busy = list.at(-1).output == null;
    stick(() => {
      head.replaceChildren(...stepHead(list, busy).childNodes);
      for (const i of at) {
        const old = rows.children[i], fresh = markNew(toolStep(list[i], busy && i === list.length - 1));
        if (old) { if (old.open) fresh.open = true; old.replaceWith(fresh); }
        else { rows.lastElementChild.querySelector('.spin')?.remove(); rows.append(fresh); } // only the last step spins
      }
    });
    return true;
  }
  // keep whatever the reader opened or closed; new groups take their own default
  const refold = (fresh, old) => {
    const keepOpen = [...(old?.querySelectorAll('details') ?? [])].map(d => d.open);
    fresh.querySelectorAll('details').forEach((d, i) => { if (i < keepOpen.length) d.open = keepOpen[i]; });
    return fresh;
  };
  function drawTurn(turn) {
    const old = turnsEl.querySelector(`[data-id="${turn.id}"]`);
    if (!old && t.turns.indexOf(turn) < startOf()) return; // still behind "Show earlier messages": drawn when that's tapped
    const fresh = refold(markNew(renderTurn(turn)), old);
    stick(() => (old ? old.replaceWith(fresh) : turnsEl.append(fresh)));
  }
  // a long thread opens on its last few turns (drawing all of a 58-turn thread blocks a phone for hundreds of ms); older ones wait behind a button
  const FIRST = 12;
  let from = null; // id of the oldest turn on screen
  const startOf = () => { const i = t.turns.findIndex(x => x.id === from); return i < 0 ? Math.max(0, t.turns.length - FIRST) : i; };
  const earlier = h('button', { class: 'btn quiet earlier', type: 'button', onclick: () => {
    const first = turnsEl.querySelector('[data-id]'), top = first.getBoundingClientRect().top;
    primed = false; // old turns just appear, like a first paint
    earlier.replaceWith(...t.turns.slice(0, startOf()).map(x => markNew(renderTurn(x))));
    primed = true;
    from = t.turns[0].id;
    page.scrollBy(0, first.getBoundingClientRect().top - top); // keep the reader on the turn they were looking at
  } }, 'Show earlier messages');
  const whereText = () => `${t.project?.name ?? (t.auto ? 'Auto project' : 'hub')} · ${id}`;
  const noEntrance = turns => { for (const x of turns) if (outSeen.has(x.clientId)) seen.add(x.id); }; // it was already here as a waiting row
  function paintAll() {
    const at = jumpTo ? t.turns.findIndex(x => x.id === jumpTo) : -1, hit = at >= 0;
    if (hit) follow = false; // once: land on the message, not the bottom
    const start = hit ? Math.min(at, startOf()) : startOf(); // a search hit older than the window: draw from it onward
    from = t.turns[start]?.id ?? null;
    dirty.clear(); // every turn is drawn fresh just below
    noEntrance(t.turns);
    const old = new Map([...turnsEl.querySelectorAll('[data-id]')].map(x => [x.dataset.id, x])); // drawn before: a connection that came back, or a turn that was dropped
    steady(() => turnsEl.replaceChildren(...(start ? [earlier] : []), ...t.turns.slice(start).map(x => refold(markNew(renderTurn(x)), old.get(x.id)))));
    if (hit) { const el = turnsEl.querySelector(`[data-id="${CSS.escape(jumpTo)}"]`); el.scrollIntoView({ block: 'center' }); el.classList.add('found'); jumpTo = null; }
    primed = true;
    if (!settingsShown) { prov.value = t.providerChoice ?? ''; set.model.value = t.model ?? ''; set.effort.value = t.effort ?? ''; set.mode.value = t.mode ?? 'auto'; set.routing.value = t.routing ?? ''; set.notes.value = t.notes ?? ''; set.codexModel.dataset.want = t.codexModel ?? ''; set.codexModel.value = t.codexModel ?? ''; paintOpts(); settingsShown = true; } // later snapshots mustn't undo an unsent pick
    paintAround();
  }
  // everything but the turns
  function paintAround() {
    titleEl.textContent = t.title;
    where.textContent = whereText();
    set.untilDone.checked = !!t.untilDone?.on; untilRow.hidden = !!t.night; // night threads have their own plan
    paintOpts(); paintQueue(); paintBand(); paintOut(); lookUp(true);
  }
  // a new turn right after the last one here: only its message and its empty reply are drawn, so folds, a selection and pictures above stay
  function addTurn(ev) {
    const was = t, { turns, versions } = was, before = turns.findLast(x => x.role === 'user'), full = x => x.mode === 'bypassPermissions';
    t = { ...ev.thread, turns, versions }; turns.push(...ev.turns); // files come with their own events, which carry the versions
    live = ''; liveTurn = turns.at(-1).id;
    // file links and "Run again with full access" in older turns follow the thread's project and mode
    if (was.project?.path !== t.project?.path || (full(was) !== full(t) && turns.some(x => x.items?.some(i => i.sandbox)))) return paintAll();
    from ??= turns[0].id;
    noEntrance(ev.turns);
    steady(() => {
      // what was last until now loses what only the last one has
      for (const x of turnsEl.querySelectorAll('[data-last], .mark-tag')) { const row = x.parentElement; x.remove(); if (row.matches('.acts:empty')) row.remove(); }
      turnsEl.querySelectorAll('.marking').forEach(x => x.classList.remove('marking'));
      for (const x of turnsEl.querySelectorAll('.acts.always')) {
        const wrap = x.parentElement, r = wrap.getBoundingClientRect(), keep = !follow && r.bottom > 0 && r.top < innerHeight;
        x.classList.remove('always'); wrap.classList.toggle('show', keep); // on screen for someone who scrolled up: as if they had tapped it open, or the lines under it would jump
        wrap.querySelector('.msg-user').setAttribute('aria-expanded', String(keep));
      }
      const el = before && turnsEl.querySelector(`[data-id="${CSS.escape(before.id)}"]`), sel = getSelection();
      if (el && follow && folds(before) && (sel.isCollapsed || !sel.containsNode(el, true))) drawTurn(before); // folds a long paste, never under someone reading or selecting it
      turnsEl.append(...ev.turns.map(x => markNew(renderTurn(x))));
    });
    paintAround();
  }

  let es, retry = 0, left = false;
  // read state (every device): opening the thread, a reply finishing while it's on screen, or coming back to it
  const markSeen = () => {
    if (left || !t || document.visibilityState !== 'visible') return;
    api(`${dev(id)}threads/${tid}/seen`, { method: 'POST', body: { here: ownerHere() } }).then(r => {
      if (t && r?.seenAt) t.seenAt = r.seenAt;
      if (!wide.matches && 'setAppBadge' in navigator) return api('all/unread').then(r => setBadgeTo(r.n), e => { if (e.status === 404) return api('all/threads').then(setBadge); }); // 404: an older hub. No push may come to set the icon's number (a wide window's sidebar already does)
    }).catch(() => {});
  };
  const back = () => isUnread(t) && markSeen();
  document.addEventListener('visibilitychange', back);
  const drop = () => { clearTimeout(retry); es.close(); loading.cancel(); };
  onCleanup(() => { left = true; drop(); letGo(); document.removeEventListener('visibilitychange', back); });
  const offline = on => { if (connection.hidden === on) steady(() => { connection.hidden = !on; }); }; // the note sits above the messages: showing it mustn't push the text down
  const connect = () => {
    clearTimeout(retry); es?.close(); loading.cancel(); // a retry from before the page was left may still be on its way
    es = new EventSource(`/api/${dev(id)}threads/${tid}/events?snap=0&newturn=1`);
    es.onmessage = e => { const ev = JSON.parse(e.data); offline(false); syncClock(id, ev.now); loading.event(ev); };
    es.onopen = () => offline(false);
    es.onerror = () => {
      offline(true);
      if (!t) bandWhat.textContent = 'Can’t reach this thread. Retrying…';
      if (left || es.readyState !== EventSource.CLOSED) return; // a dropped connection: the browser retries by itself
      // an HTTP error ends the stream for good (a 502 while the hub restarts, a 503 while its machine is off, a 404 once
      // the thread is archived or deleted): try again in a few seconds, unless the thread is gone
      api(`${dev(id)}threads`).then(l => l.some(x => x.id === tid), () => true).then(here => {
        if (left) return;
        if (here) { retry = setTimeout(connect, 3000); return; }
        archived = true;
        titleBtn.disabled = true;
        connection.hidden = form.hidden = archive.hidden = true; // nothing to send to or archive
        for (const action of turnsEl.querySelectorAll('[data-last], [data-edit-turn]')) action.remove();
        bandWhat.replaceChildren('This thread was archived or deleted.', h('a', { href: '#/threads' }, 'Back to threads'));
      });
    };
  };
  let rev; // the thread's revision on screen
  const onEvent = ev => {
    syncClock(id, ev.thread?.serverNow);
    const at = rev; rev = ev.rev ?? ev.thread?.rev;
    if (ev.type === 'newTurn') {
      // it must be the very next event, and follow the last turn here. If not (Edit and Retry drop turns), fetch everything as opening does
      if (ev.rev !== at + 1 || (t?.turns.at(-1)?.id ?? null) !== ev.after) { rev = null; return void loading.event({ type: 'ready' }); } // null: what is on screen is behind, whatever the copy's revision
      addTurn(ev); if (isUnread(t)) markSeen(); return;
    }
    // the connection came back and nothing had happened: what is on screen stays, with its folds, its selection and the reader's place
    if (ev.type === 'snapshot' && t && ev.rev != null && ev.rev === at && ev.thread.project?.path === t.project?.path && ev.thread.mode === t.mode) { t = { ...ev.thread, turns: t.turns }; paintAround(); if (isUnread(t)) markSeen(); return; }
    if (ev.type === 'snapshot') { const first = !t; t = ev.thread; live = t.live ?? ''; liveTurn = t.turns.at(-1)?.id ?? null; paintAll(); if (first || isUnread(t)) markSeen(); return; }
    if (!t) return;
    if (ev.type === 'title') { t.title = titleEl.textContent = ev.title; return; } // renamed here, elsewhere or by autoName: just the header
    if (ev.type === 'queue') { t.queue = ev.queue; paintQueue(); paintBand(); paintOut(); return; }
    if (ev.type === 'untilDone') { t.untilDone = ev.untilDone; set.untilDone.checked = !!ev.untilDone.on; paintOpts(); paintBand(); return; }
    if (ev.type === 'turn') {
      const turn = t.turns.find(x => x.id === ev.turnId || x.id === ev.turn?.id);
      if (turn) {
        if (turn.status === 'running' && ev.turn?.status !== 'running') lookUp(true); // the agent may have just updated the list
        Object.assign(turn, ev.turn, { items: turn.items });
        if (turn.status !== 'running') live = '';
        repaintTurn(turn);
      }
      const was = t.status;
      Object.assign(t, ev.thread, { turns: t.turns });
      if (was === 'running' && t.status !== 'running') markSeen();
      paintBand();
      where.textContent = whereText();
      return;
    }
    const turn = t.turns.find(x => x.id === ev.turnId || x.id === ev.turn?.id);
    if (!turn) return;
    if (ev.type === 'item') { turn.items.push(ev.item); if (ev.versions) t.versions = ev.versions; if (ev.item.kind === 'text') live = ''; repaintTurn(turn, turn.items.length - 1); }
    else if (ev.type === 'patch') { turn.items[ev.index] = ev.item; repaintTurn(turn, ev.index); }
    else if (ev.type === 'delta') { if (liveTurn !== turn.id) { liveTurn = turn.id; live = ''; } live += ev.text; repaintTurn(turn, 'live'); }
    if ((ev.type === 'item' || ev.type === 'patch') && (ev.item.kind === 'approval' || ev.item.kind === 'question')) paintBand();
  };
  const loading = firstLoad(signal => api(`${dev(id)}threads/${tid}`, { signal }).then(thread => ({ type: 'snapshot', thread, rev: thread.rev })), onEvent, () => { es.close(); es.onerror(); });
  connect();
  const letGo = whileShown(drop, () => { if (es.readyState === EventSource.CLOSED) connect(); });
}

const size = b => b == null ? '' : b < 1024 ? `${b} B` : b < 1048576 ? `${Math.round(b / 1024)} KB` : `${(b / 1048576).toFixed(1)} MB`;

// ---------- folder browser: pick a folder for a new project, or explore files (read-only) ----------
const kind = name => { const e = name.split('.').pop().toLowerCase(); return /^(png|jpe?g|gif|webp|svg|heic|avif)$/.test(e) ? 'image' : /^(js|mjs|ts|py|sh|json|log|txt|html|css)$/.test(e) ? 'term' : 'file'; };
// the Files tab's finder: 3+ characters (250 ms after the last key) ask every machine shown for files in its projects (GET /files/find).
// While it has a search, the rest of the tab (hide) steps aside; a file opens in the viewer, and back returns to the same search.
function fileFinder(id, start, here, hide) {
  let on = [id], timer = 0, closed = false;
  onCleanup(() => { closed = true; clearTimeout(timer); });
  const out = h('div', { hidden: true });
  const key = () => { const s = tb.q.value.trim(); return s.length >= 3 ? `${tb.machine()}\n${s}` : null; };
  const tb = toolbar('Find a file in your projects', on, () => {
    clearTimeout(timer);
    const k = key();
    tb.el.lastChild.hidden = on.length < 2 || !tb.q.value.trim(); // machine chips only while searching: an empty box leaves the tab as it was
    out.hidden = !k; for (const el of hide) el.hidden = !!k;
    if (!k) return out.replaceChildren();
    out.replaceChildren(h('div', { class: 'skel' }), h('div', { class: 'skel' }));
    timer = setTimeout(async () => {
      const [m, s] = k.split('\n');
      const per = await Promise.all((m ? [m] : on).map(d => api(`${dev(d)}files/find?q=${encodeURIComponent(s)}`).then(r => r.map(x => ({ ...x, device: d })), () => []))); // an older hub: none
      if (closed || key() !== k) return; // typed on meanwhile
      const words = s.toLowerCase().split(/\s+/), named = f => words.every(w => f.rel.slice(f.rel.lastIndexOf('/') + 1).toLowerCase().includes(w));
      const hits = per.flat().sort((a, b) => named(b) - named(a) || b.mtime - a.mtime).slice(0, 30); // each machine's list is already in this order
      const many = new Set(hits.map(f => f.device)).size > 1;
      const back = encodeURIComponent(`#/d/${encodeURIComponent(id)}/files?path=${encodeURIComponent(here())}&find=${encodeURIComponent(s)}`);
      out.replaceChildren(hits.length ? h('div', { class: 'group' }, hits.map(f => {
        const name = f.rel.slice(f.rel.lastIndexOf('/') + 1), dir = f.rel.slice(0, -name.length - 1);
        return h('div', { class: 'row file rf' }, h('a', { class: 'rf-open', href: `#/d/${encodeURIComponent(f.device)}/file?path=${encodeURIComponent(f.path)}&back=${back}` }, icon(kind(name), 'sm'),
          h('div', { class: 'body' }, h('div', { class: 'name' }, name), h('div', { class: 'meta num' }, ...joinDots([f.project, dir && h('bdi', {}, dir), many ? f.device : null, since(f.mtime)])))));
      })) : h('p', { class: 'list-note' }, `No file in your projects matches “${s}”.`));
    }, 250);
  });
  tb.el.lastChild.hidden = true;
  countSearch(tb.q, 'file-search');
  onlineHubs().catch(() => []).then(o => {
    if (closed) return;
    if (o.length) { on = o; tb.paintChips(o); }
    if (start) tb.q.value = start; // back from a file it opened
    tb.q.dispatchEvent(new Event('input'));
  });
  return h('div', {}, tb.el, out);
}
// the Files tab's "Recent from your threads": every file an agent attached, so the owner doesn't have to remember which thread it was in.
// Night files are hidden until asked for: night screenshots are most of them and would bury the owner's own documents.
function recentFiles(id) {
  let list = null, night = false, n = 20;
  const q = h('input', { type: 'search', placeholder: 'Search attached files', 'aria-label': 'Search attached files', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', oninput: () => { n = 20; paint(); } });
  const nightChip = h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false', onclick: () => { night = !night; nightChip.setAttribute('aria-pressed', String(night)); n = 20; paint(); } }, icon('moon', 'sm'), 'Night files');
  const out = h('div', {}, h('div', { class: 'skel' }));
  function paint() {
    const s = q.value.trim().toLowerCase();
    const hits = list.filter(f => (night || !f.night) && (!s || `${f.name}\n${f.caption ?? ''}\n${f.title}`.toLowerCase().includes(s)));
    const row = f => h('div', { class: 'row file rf' },
      h('a', { class: 'rf-open', href: `#/d/${encodeURIComponent(id)}/file?path=${encodeURIComponent(f.path)}&back=${encodeURIComponent(location.hash)}` }, icon(kind(f.name), 'sm'),
        h('div', { class: 'body' }, h('div', { class: 'name' }, f.name, f.v ? h('span', { class: 'tag num' }, `v${f.v}`) : null), f.caption ? h('div', { class: 'meta' }, f.caption) : null,
          h('div', { class: 'meta num' }, ...joinDots([ago(f.at), f.title])))),
      h('a', { class: 'btn quiet sm', href: `#/d/${encodeURIComponent(id)}/t/${f.thread}`, 'aria-label': `Open the thread ${f.title}` }, 'Thread'));
    out.replaceChildren(hits.length ? h('div', { class: 'group' }, hits.slice(0, n).map(row),
      hits.length > n ? h('button', { class: 'row', type: 'button', onclick: () => { n += 40; paint(); } }, `Show more (${hits.length - n})`) : null)
      : h('div', { class: 'empty' }, h('p', {}, s ? `No attached file matches “${q.value.trim()}”.` : list.length ? 'Only night-shift files so far; turn on Night files to see them.' : 'Files agents attach in your threads will show up here.')));
  }
  api(`${dev(id)}files/recent`).then(r => { list = r; paint(); }, e => out.replaceChildren(h('div', { class: 'error' }, e.message)));
  return h('section', { class: 'recent-files' }, h('h2', { class: 'section' }, 'Recent from your threads'),
    h('div', { class: 'toolbar' }, q, h('div', { class: 'mfilter' }, nightChip)), out, h('h2', { class: 'section' }, 'Browse folders'));
}
// the Files tab's "Starred": files the owner starred in the viewer, newest first. A star whose file moved or was deleted
// stays, greyed, until it's removed, so it doesn't vanish without a word.
function starredFiles(id) {
  const out = h('div', {}, h('div', { class: 'skel' }));
  const href = f => `#/d/${encodeURIComponent(id)}/file?path=${encodeURIComponent(f.path)}&back=${encodeURIComponent(location.hash)}`;
  const dir = f => f.path.slice(0, -f.name.length - 1);
  function paint(list) {
    out.replaceChildren(list.length ? h('div', { class: 'group' }, list.map(f => f.gone
      ? h('div', { class: 'row file rf dim' }, h('div', { class: 'rf-open gone' }, icon('star', 'sm star-ic'), h('div', { class: 'body' }, h('div', { class: 'name' }, f.name), h('div', { class: 'meta' }, 'moved or deleted'))),
        h('button', { class: 'btn quiet sm', type: 'button', 'aria-label': `Remove ${f.name} from Starred`, onclick: e => { const b = e.currentTarget; b.disabled = true; api(`${dev(id)}stars`, { method: 'POST', body: { path: f.path, remove: true } }).then(load, err => { toast(err.message); b.disabled = false; }); } }, 'Remove'))
      : h('div', { class: 'row file rf' }, h('a', { class: 'rf-open', href: href(f) }, icon('star', 'sm star-ic'), h('div', { class: 'body' }, h('div', { class: 'name' }, f.name), h('div', { class: 'meta' }, h('bdi', {}, dir(f))))))))
      : h('p', { class: 'list-note' }, 'Star a file in its viewer to keep it here.'));
  }
  const load = () => api(`${dev(id)}stars`).then(paint, e => out.replaceChildren(h('div', { class: 'error' }, e.message)));
  load();
  return h('section', { class: 'starred-files' }, h('h2', { class: 'section' }, 'Starred'), out);
}
function newProject(id, params) { return browse(id, params, 'project'); }
function browse(id, params, mode) {
  const files = mode === 'files', learn = !files && params.has('learn'); // learn: the folder becomes a Learning topic
  const key = `hub.browse.${id}`;
  let cur = params.get('path') || (() => { try { return localStorage.getItem(key); } catch { return null; } })() || '', listing = null, hidden = false, busy = false;
  const crumbs = h('nav', { class: 'crumbs', 'aria-label': 'Folder path' });
  const list = h('div', {}, h('div', { class: 'skel' }), h('div', { class: 'skel' }));
  const sub = h('p', { class: 'subtitle' }, files ? `On ${id}. Read-only: open any file to view it.` : learn ? `On ${id}. The folder you're in becomes a learning topic. Your files stay; CLAUDE.md and AGENTS.md get one line at the top.` : `On ${id}. Use a folder as it is, or make a new one inside it.`);
  const filter = h('input', { type: 'search', placeholder: 'Filter this folder', 'aria-label': 'Filter this folder', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', oninput: () => paint() });
  const mkRow = h('form', { class: 'mkdir', hidden: true, onsubmit: async e => {
    e.preventDefault();
    const name = mkName.value.trim(); if (!name) return mkName.focus();
    try { const r = await api(`${dev(id)}fs/mkdir`, { method: 'POST', body: { path: listing.path, name } }); mkRow.hidden = true; mkName.value = ''; go(r.path); }
    catch (err) { toast(err.message); }
  } });
  const mkName = h('input', { type: 'text', placeholder: 'New folder name', 'aria-label': 'New folder name', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
  mkRow.append(icon('folder', 'sm'), mkName, h('button', { class: 'btn sm', type: 'submit' }, 'Create'), h('button', { class: 'qb', type: 'button', 'aria-label': 'Cancel', onclick: () => { mkRow.hidden = true; } }, icon('x', 'sm')));
  const tools = h('div', { class: 'fs-tools' },
    h('button', { class: 'btn quiet sm', type: 'button', onclick: () => go(listing?.home ?? '') }, 'Home'),
    files ? null : h('button', { class: 'btn quiet sm', type: 'button', onclick: () => { mkRow.hidden = false; mkName.focus(); } }, icon('plus', 'sm'), 'New folder'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: e => { hidden = e.target.checked; go(cur); } }), files ? 'Hidden files' : 'Hidden folders'));
  // the action bar at the bottom: what happens to the folder you're in (projects only)
  const where = h('div', { class: 'here' });
  const github = h('input', { type: 'checkbox', checked: true });
  const ghRow = h('label', { class: 'check' }, github, 'Private GitHub repo');
  const start = h('button', { class: 'btn', type: 'button', onclick: () => setup() }, 'Start project here');
  const bar2 = files ? null : h('div', { class: 'composer fs-bar', role: 'region', 'aria-label': 'Project actions' }, h('div', { class: 'wrap' }, where, h('div', { class: 'fs-actions' }, ghRow, start)));
  const rest = files ? [starredFiles(id), recentFiles(id), crumbs, tools, h('div', { class: 'fs-filter' }, filter), list] : [];
  const finder = files ? fileFinder(id, params.get('find') ?? '', () => cur, rest) : null;
  mount(h('main', { class: `screen${files ? '' : ' has-composer'}` }, bar({ back: files ? null : learn ? { href: '#/learn', label: 'Learning' } : { href: `#/d/${encodeURIComponent(id)}?tab=projects`, label: 'Projects' }, mid: files ? 'Files' : learn ? 'New topic' : 'New project' }),
    h('h1', { class: 'title' }, files ? 'Files' : 'Pick a folder'), sub, ...(files ? [finder, ...rest] : [crumbs, tools, mkRow, list])), ...(bar2 ? [bar2] : []));
  if (bar2) { const ro = new ResizeObserver(() => document.documentElement.style.setProperty('--composer-h', `${bar2.offsetHeight}px`)); ro.observe(bar2); onCleanup(() => ro.disconnect()); }

  async function go(p) {
    try {
      listing = await api(`${dev(id)}fs?path=${encodeURIComponent(p)}${hidden ? '&hidden=1' : ''}${files ? '&files=1' : ''}`);
      cur = listing.path; try { localStorage.setItem(key, cur); } catch {}
      filter.value = '';
      if (files && location.hash.startsWith(`#/d/${encodeURIComponent(id)}/files`)) history.replaceState(null, '', `#/d/${encodeURIComponent(id)}/files?path=${encodeURIComponent(cur)}`); // back from a file returns here; a late answer never pulls the address back from the next screen
      paint();
    } catch (e) { toast(e.message); if (!listing) list.replaceChildren(h('div', { class: 'error' }, e.message)); }
  }
  function paint() {
    // (replaceChildren takes nodes, not arrays or nulls: flatten and drop the gaps)
    crumbs.replaceChildren(...listing.crumbs.flatMap((c, i) => [i && listing.crumbs[i - 1].name !== '/' ? h('span', { class: 'sep', 'aria-hidden': 'true' }, '/') : null,
      i === listing.crumbs.length - 1 ? h('span', { class: 'cur', 'aria-current': 'location' }, c.name) : h('button', { type: 'button', onclick: () => go(c.path) }, c.name)]).filter(Boolean));
    requestAnimationFrame(() => { crumbs.scrollLeft = crumbs.scrollWidth; });
    const f = filter.value.trim().toLowerCase(), match = n => !f || n.toLowerCase().includes(f);
    const rows = listing.entries.filter(e => match(e.name)).map(e => h('button', { class: 'row', type: 'button', onclick: () => go(e.path) },
      icon(e.project ? 'graph' : 'folder', 'sm'), h('div', { class: 'body' }, h('div', { class: 'name' }, e.name)),
      e.project ? h('span', { class: 'tag' }, 'project') : e.git ? h('span', { class: 'tag' }, 'git') : null, icon('chev', 'chev')));
    const frows = (listing.fileList ?? []).filter(x => match(x.name)).map(x => h('a', { class: 'row file', href: `#/d/${encodeURIComponent(id)}/file?path=${encodeURIComponent(x.path)}` },
      icon('file', 'sm'), h('div', { class: 'body' }, h('div', { class: 'name' }, x.name), h('div', { class: 'meta num' }, [size(x.size), x.mtime ? ago(x.mtime) : null].filter(Boolean).join(' · ')))));
    const all = [...rows, ...frows];
    list.replaceChildren(...[listing.parent ? h('div', { class: 'group up' }, h('button', { class: 'row', type: 'button', onclick: () => go(listing.parent) }, icon('back', 'sm'), h('div', { class: 'body' }, h('div', { class: 'name' }, 'Up one level')))) : null,
      all.length ? h('div', { class: 'group' }, all) : h('div', { class: 'empty' }, h('p', {}, f ? `Nothing here matches “${filter.value}”.` : files ? 'This folder is empty.' : listing.files ? `No folders here, ${listing.files} ${listing.files === 1 ? 'file' : 'files'}.` : 'This folder is empty.'))].filter(Boolean));
    if (files) return;
    const drives = listing.path === 'drives', whole = learn && listing.path === listing.home; // home: its CLAUDE.md would steer every project in it
    // long paths lose their start, not their end: rtl box, with the path itself isolated so its slashes stay put
    where.replaceChildren(...[icon(listing.project ? 'graph' : 'folder', 'sm'), h('span', { class: 'p' }, h('bdi', {}, drives ? 'Pick a drive' : whole ? 'Pick a folder inside your home folder' : listing.path)),
      listing.project ? h('span', { class: 'tag' }, 'already a project') : null].filter(Boolean));
    ghRow.hidden = !!listing.project || listing.git;
    start.disabled = drives || whole;
    start.textContent = learn ? 'Learn here' : listing.project ? 'Open this project' : listing.git ? 'Add this repo' : 'Start project here';
  }
  async function setup() {
    if (busy || !listing) return;
    if (listing.project && !learn) return void (location.hash = `#/d/${encodeURIComponent(id)}?new=${encodeURIComponent(listing.project)}`);
    busy = true; start.disabled = true; start.replaceChildren(h('span', { class: 'spin', 'aria-hidden': 'true' }), 'Setting up…');
    try {
      if (learn) { await api(`${dev(id)}learn`, { method: 'POST', body: { path: listing.path, github: github.checked }, timeout: 0 }); toast('Added to Learning'); return void (location.hash = '#/learn'); }
      const r = await api(`${dev(id)}projects`, { method: 'POST', body: { path: listing.path, github: github.checked } });
      toast(r.steps.filter(x => !/^Building/.test(x)).at(-1) ?? 'Project ready');
      location.hash = `#/d/${encodeURIComponent(id)}?new=${encodeURIComponent(r.name)}`;
    } catch (e) { toast(e.message); busy = false; paint(); start.disabled = false; }
  }
  go(cur);
}

// where a file lives: in the app's own Files browser, and in the computer's file manager (Files/Explorer/Finder).
// `src` is where the agent had it; `stored` is the hub's kept copy, used when the original has moved.
function locate(id, src, stored, cls = 'act') {
  const dirOf = f => f.replace(/[\\/][^\\/]*$/, '') || '/';
  const files = h('a', { class: cls, href: `#/d/${encodeURIComponent(id)}/files?path=${encodeURIComponent(dirOf(src || stored))}` }, icon('folder', 'sm'), 'Show in Files');
  const os = h('button', { class: cls, type: 'button', title: `Opens the folder on ${id}'s screen`, onclick: async () => {
    os.disabled = true;
    try { await api(`${dev(id)}fs/reveal`, { method: 'POST', body: { path: src } }); toast(`Opened in the file manager on ${id}`); }
    catch { try { await api(`${dev(id)}fs/reveal`, { method: 'POST', body: { path: stored } }); toast(`The original moved; opened the hub's copy on ${id}`); } catch (e) { toast(e.message); } }
    os.disabled = false;
  } }, icon('folder', 'sm'), `Open folder on ${id}`);
  return [files, os];
}

// ---------- file viewer (read-only for now; editing will add a Save to this screen) ----------
function csvRows(text, sep) { // quoted fields, doubled quotes, newlines inside quotes
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true; else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; if (rows.length > 500) break; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
// a markdown file printed as a PDF on its machine (the morning report's page style), then opened in the PDF viewer
async function openAsPdf(id, p, btn, reveal = false) {
  used('pdf'); btn.disabled = true; toast('Making the PDF…');
  try {
    const r = await api(`${dev(id)}fs/pdf`, { method: 'POST', body: { path: p, reveal } });
    document.querySelector('.toast')?.remove();
    location.hash = `#/d/${encodeURIComponent(id)}/file?path=${encodeURIComponent(r.path)}&back=${encodeURIComponent(location.hash)}`;
  } catch (e) { toast(e.message); } finally { btn.disabled = false; }
}
function fileView(id, params) {
  const p = params.get('path') ?? '', shown = params.get('from') || p; // a chat attachment opens its kept copy but shows where it came from
  const was = params.get('diff'); // an earlier version: show what changed
  const line = +params.get('line') || 0; // a path:line link from a reply lands on that line
  const raw = (extra = '') => `/api/${dev(id)}fs/raw?path=${encodeURIComponent(p)}${extra}`;
  const body = h('div', { class: 'viewer' }, h('div', { class: 'skel' }));
  const sub = h('p', { class: 'subtitle fpath' }, h('bdi', {}, shown));
  const back = params.get('back') || `#/d/${encodeURIComponent(id)}/files?path=${encodeURIComponent(p.replace(/[\\/][^\\/]*$/, '') || '/')}`;
  const wrapBtn = h('button', { class: 'btn quiet sm', type: 'button', hidden: true, 'aria-pressed': 'false', onclick: () => { const on = body.classList.toggle('wrap'); wrapBtn.setAttribute('aria-pressed', String(on)); } }, 'Wrap lines');
  const srcBtn = h('button', { class: 'btn quiet sm', type: 'button', hidden: true, 'aria-pressed': 'false' }, 'Source');
  const pdfBtn = h('button', { class: 'btn quiet sm', type: 'button', hidden: true }, 'PDF');
  const pickBtn = h('button', { class: 'btn quiet sm', type: 'button', hidden: true, 'aria-pressed': 'false', title: 'Tap rows, then say what happened to them' }, icon('check', 'sm'), 'Pick rows');
  const wholeBtn = h('button', { class: 'btn quiet sm', type: 'button', hidden: true, onclick: () => { params.delete('diff'); location.hash = location.hash.replace(/\?.*$/, `?${params}`); } }, 'Whole file');
  const pageBtn = h('button', { class: 'btn quiet sm', type: 'button', hidden: true, onclick: () => openNote(null) }, icon('ask', 'sm'), 'Note on page'); // a PDF's text sits in an iframe the page can't read
  // a PDF as a column of page pictures (the default on a phone): page numbers, Go to page, and pinch-zoom that works on iPhone
  const pagesBtn = h('button', { class: 'btn quiet sm', type: 'button', hidden: true, 'aria-pressed': 'false' }, 'Pages');
  const goIn = h('input', { type: 'text', inputmode: 'numeric', class: 'cmt-page', placeholder: 'Page', 'aria-label': 'Page number', onkeydown: e => { if (e.key === 'Escape') closeGo(); } });
  const goBtn = h('button', { class: 'btn quiet sm', type: 'button', hidden: true, onclick: () => { goBtn.hidden = true; goForm.hidden = false; goIn.value = ''; goIn.focus(); } }, 'Go to page');
  const goForm = h('form', { class: 'pdf-go', hidden: true, onsubmit: e => { e.preventDefault(); goTo(Number(goIn.value.trim())); } }, goIn, h('button', { class: 'btn sm', type: 'submit' }, 'Go'));
  const closeGo = () => { goForm.hidden = true; goBtn.hidden = false; };
  // a star keeps this file one tap away (the Files tab's Starred, and its project's row); it flips at once and flips back if the hub says no
  const starBtn = h('button', { class: 'btn quiet sm star', type: 'button', 'aria-pressed': 'false', onclick: async () => {
    const on = starBtn.getAttribute('aria-pressed') !== 'true';
    starBtn.setAttribute('aria-pressed', String(on));
    try { await api(`${dev(id)}stars`, { method: 'POST', body: { path: p, remove: !on } }); if (on) used('star'); toast(on ? 'Starred' : 'Unstarred'); }
    catch (e) { starBtn.setAttribute('aria-pressed', String(!on)); toast(e.message); }
  } }, icon('star', 'sm'), 'Star');
  api(`${dev(id)}stars`).then(l => starBtn.setAttribute('aria-pressed', String(l.some(x => x.path === p))), () => {});
  const fmeta = h('span', { class: 'meta num', id: 'fmeta' }), tools = h('div', { class: 'fs-tools' }, starBtn, wholeBtn, wrapBtn, srcBtn, pdfBtn, pickBtn, pagesBtn, goBtn, goForm, pageBtn, fmeta);
  let atPage = 0, goTo = () => {};
  // comments: picked passages (or PDF pages) with a note each, kept per file until they're handed to the agent
  const ckey = `${id}/comments/${shown}`;
  let comments = []; try { comments = JSON.parse(saved.get(ckey) || '[]'); } catch {}
  const cBox = h('div', {}), known = new Map(); // known: job link → what the project's list says about it
  // rows of its tables and lists the owner tagged, kept the same way
  const tags = rowTags({ key: `${id}/marks/${shown}`, cls: 'btn quiet sm', gone: 'No longer in this file', says: u => known.get(u), send: () => sendComments(),
    onstart: () => { if (picking) pickBtn.click(); }, changed: () => { fileActs.hidden = tags.going; },
    notes: { count: () => comments.length, box: cBox, items: () => comments.map((c, i) => h('li', {}, h('div', { class: 'body' }, h('div', { class: 'q' }, c.page ? `Page ${c.page}` : `“${c.quote}”`), h('div', { class: 'n' }, c.note)),
      h('button', { class: 'qb', type: 'button', 'aria-label': `Remove comment ${i + 1}`, onclick: () => { comments.splice(i, 1); saved.set(ckey, comments.length ? JSON.stringify(comments) : ''); tags.paint(); } }, icon('x', 'sm')))) } });
  tools.insertBefore(tags.goBtn, pagesBtn);
  let picking = false; // whether the rows are tappable
  const chosen = new Set(); // positions in tags.rows
  const pickCount = h('span', { class: 'num' });
  const pickBar = h('div', { class: 'pickbar', role: 'group', 'aria-label': 'Picked rows', hidden: true }, pickCount, pickButtons(v => usePicks(v)));
  // dragging over a row's words to comment on them ends in a click: that one isn't a tap on the row
  body.addEventListener('click', e => { const s = getSelection(); if (picking && !s.isCollapsed && e.target.closest('.pickable')?.contains(s.anchorNode)) e.stopPropagation(); }, true);
  // on the phone everything but Download and Ask the agent folds behind More; on desktop .acts-more is laid out as if it weren't there
  const more = h('div', { class: 'acts-more', id: 'acts-more', onclick: e => { if (e.target.closest('.btn')) fold(true); } },
    navigator.share ? h('button', { class: 'btn quiet sm', type: 'button', onclick: () => shareFile() }, 'Share') : null,
    h('button', { class: 'btn quiet sm', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(shown); toast('Path copied'); } catch { toast('Couldn’t copy'); } } }, 'Copy path'),
    h('span', { class: 'grow' }),
    ...locate(id, shown, p, 'btn quiet sm'));
  const moreBtn = h('button', { class: 'btn quiet sm acts-more-btn', type: 'button', 'aria-expanded': 'false', 'aria-controls': 'acts-more', onclick: () => moreBtn.setAttribute('aria-expanded', String(more.classList.toggle('open'))) }, 'More', icon('chev', 'pk-ch'));
  const fold = refocus => { if (!more.classList.contains('open')) return; more.classList.remove('open'); moreBtn.setAttribute('aria-expanded', 'false'); if (refocus) moreBtn.focus(); };
  const fileActs = h('div', { class: 'file-acts', onkeydown: e => { if (e.key === 'Escape') fold(true); } },
    h('a', { class: 'btn quiet sm', href: raw('&download=1'), download: '' }, 'Download'), moreBtn, more,
    h('button', { class: 'btn sm ask', type: 'button', onclick: () => askAgent() }, 'Ask the agent'));
  const onOutside = e => { if (!fileActs.contains(e.target)) fold(false); };
  document.addEventListener('pointerdown', onOutside, true); onCleanup(() => document.removeEventListener('pointerdown', onOutside, true));
  const acts = h('div', { class: 'composer fs-bar' }, h('div', { class: 'wrap' }, tags.el, pickBar, fileActs));
  const name = p.split(/[\\/]/).pop();
  mount(h('main', { class: 'screen has-composer' }, bar({ back: { href: back, label: params.get('back') ? (params.get('back').includes('/file?') ? 'File' : params.get('back').includes('/files') ? 'Files' : 'Chat') : 'Files' }, mid: name }), h('h1', { class: 'title clamp file-title' }, name), sub,
    tools, body), acts);
  const ro = new ResizeObserver(() => document.documentElement.style.setProperty('--composer-h', `${acts.offsetHeight}px`)); ro.observe(acts); onCleanup(() => ro.disconnect());

  function paintPick() {
    pickBar.hidden = !picking; pickCount.textContent = chosen.size ? `${chosen.size} picked` : 'Tap rows';
    for (const b of pickBar.querySelectorAll('button')) b.disabled = !chosen.size;
    pickBar.querySelector('.closed').hidden = !tags.jobs;
  }
  // the document was drawn again: find its rows, name them, show their marks. on: it's rendered, not source
  function drawRows(on) {
    chosen.clear(); body.classList.remove('picking', 'marking');
    const rows = on ? namedRows(body, 1) : null;
    pickBtn.hidden = !rows?.length; picking &&= !pickBtn.hidden;
    pickBtn.setAttribute('aria-pressed', String(picking));
    if (picking) { body.classList.add('marking'); markPickable(body, rows, chosen, paintPick); }
    tags.show(body, rows); paintPick();
    if (on) labelJobs();
  }
  // what the list of this file's project says about its job links, after each of them
  async function labelJobs() {
    const urls = [...new Set(jobLinks(body).map(a => a.href))].filter(u => !known.has(u));
    if (urls.length) {
      const project = fileProject(await api(`${dev(id)}projects`).catch(() => []), shown, params.get('repo'))?.path;
      if (!project) return;
      for (const [u, l] of await linkLabels(id, project, urls)) known.set(u, l);
    }
    for (const a of jobLinks(body)) tagLink(a, known.get(a.href));
    tags.paint();
  }
  function usePicks(verb) {
    used('pick-rows');
    const mine = tags.rows.filter((_, i) => chosen.has(i)), labels = mine.map(r => r.label);
    if (verb === 'Ask') return handOver(file => pickedLine('Ask', [`${labels.join(', ')} in ${file}`])); // marks and comments stay for later
    tags.set(markRows(tags.marks, labels, verb));
    unpick(body, chosen); paintPick();
    mine[0].el.focus({ preventScroll: true }); // the button just switched off: the keyboard carries on from the row
  }
  function openNote(quote) { // quote null: a PDF page note
    const page = quote == null ? h('input', { type: 'text', inputmode: 'numeric', class: 'cmt-page', placeholder: 'Page', 'aria-label': 'Page number', value: atPage || null }) : null;
    const note = h('textarea', { rows: 2, placeholder: 'Your note', 'aria-label': 'Note' });
    const close = () => { cBox.replaceChildren(); tags.paint(); };
    const add = () => {
      const n = Number(page?.value.trim());
      if (page && !(Number.isInteger(n) && n > 0)) { toast('Type a page number'); return page.focus(); }
      if (!note.value.trim()) { toast('Type a note first'); return note.focus(); }
      comments.push(page ? { page: n, note: note.value.trim() } : { quote, note: note.value.trim() });
      used('comment'); saved.set(ckey, JSON.stringify(comments)); getSelection()?.removeAllRanges(); close();
    };
    cBox.replaceChildren(h('form', { class: 'cmt-box', onsubmit: e => { e.preventDefault(); add(); } }, page ?? h('div', { class: 'q' }, `“${quote}”`), note,
      h('div', { class: 'cmt-acts' }, h('button', { class: 'btn quiet sm', type: 'button', onclick: close }, 'Cancel'), h('button', { class: 'btn sm', type: 'submit' }, 'Add comment'))));
    tags.paint(); (page ?? note).focus();
  }
  function sendComments() { // marks too: into the thread this file was opened from (typed, not sent), else a new thread in its project
    const was = [tags.marks, comments, linkOf(tags.rows ?? [])];
    comments = []; saved.set(ckey, ''); tags.set({});
    handOver(file => markedText(file, ...was));
  }
  function handOver(say) {
    const t = /^#\/d\/([^/?]+)\/t\/([^/?]+)/.exec(back), text = say(t ? name : `\`${shown}\``);
    if (!t) return askAgent(text);
    const k = `${decodeURIComponent(t[1])}/${decodeURIComponent(t[2])}`, was = saved.get(k).trim();
    saved.set(k, was ? `${was}\n\n${text}` : text);
    location.hash = back;
  }
  // the Comment button: follows the selection (selectionchange, so iPhone's handles work too), only inside the document
  let picked = '', hideT = 0;
  const fab = h('button', { class: 'btn sm cmt-fab', type: 'button', hidden: true, onmousedown: e => e.preventDefault(), onclick: () => { fab.hidden = true; openNote(picked); } }, icon('ask', 'sm'), 'Comment');
  (shell ? page : document.body).append(fab); // it scrolls with the document
  const onSel = () => {
    const s = getSelection(), r = s?.rangeCount && !s.isCollapsed ? s.getRangeAt(0) : null;
    const q = r && body.contains(r.commonAncestorContainer) ? commentQuote(s.toString()) : '';
    clearTimeout(hideT);
    if (!q) { hideT = setTimeout(() => { fab.hidden = true; }, 400); return; } // late: a tap on the button can drop the selection before its click lands
    picked = q; fab.hidden = false;
    const rs = r.getClientRects(), end = rs[rs.length - 1] ?? r.getBoundingClientRect(), w = fab.offsetWidth, hh = fab.offsetHeight;
    const x = Math.min(Math.max(8, end.right - w), innerWidth - w - 8);
    let y = end.bottom + 14; // below the end, clear of iOS's own menu above the selection
    if (y + hh > acts.getBoundingClientRect().top - 8) y = Math.max(8, r.getBoundingClientRect().top - hh - 14);
    fab.style.translate = `${x + scrollX}px ${y + page.scrollTop}px`;
  };
  document.addEventListener('selectionchange', onSel);
  onCleanup(() => { document.removeEventListener('selectionchange', onSel); clearTimeout(hideT); fab.remove(); });
  tags.paint();

  async function shareFile() {
    try {
      const blob = await (await fetch(raw('&download=1'))).blob();
      const file = new File([blob], name, { type: blob.type });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: name }); else toast('This browser can’t share files');
    } catch (e) { if (e.name !== 'AbortError') toast(e.message); }
  }
  async function askAgent(text = `About \`${shown}\`: `) { // a new thread in the project that holds this file, with its path already typed
    const projects = await api(`${dev(id)}projects`).catch(() => []);
    prepare(id, text);
    location.hash = `#/d/${encodeURIComponent(id)}?new=${encodeURIComponent(fileProject(projects, shown, params.get('repo'))?.name ?? '')}`;
  }
  async function pdfView(f) {
    const meta = fmeta.textContent, url = n => `/api/${dev(id)}fs/pdfpage?path=${encodeURIComponent(p)}&page=${n}&w=${w}&v=${f.mtime}`;
    let info, obs, w;
    onCleanup(() => obs?.disconnect());
    const show = paged => {
      obs?.disconnect(); atPage = 0; fmeta.textContent = meta;
      pagesBtn.setAttribute('aria-pressed', String(paged)); goBtn.hidden = !paged; goForm.hidden = true; tools.classList.toggle('paged', paged);
      if (!paged) return body.replaceChildren(h('iframe', { class: 'pdf-view', src: raw(), title: f.name }));
      w = Math.round((body.clientWidth || innerWidth) * devicePixelRatio); // sharp text: one picture pixel per screen pixel (the server clamps it)
      const figs = Array.from({ length: info.pages }, (_, i) => h('figure', { class: 'pdf-page', 'data-n': i + 1 },
        // width/height hold each page's place before it loads, so lazy loading fetches only the pages near the screen
        h('img', { src: url(i + 1), width: info.width, height: info.height, loading: 'lazy', decoding: 'async', alt: `Page ${i + 1}`,
          onerror: e => e.currentTarget.replaceWith(h('div', { class: 'pdf-miss' }, 'This page couldn’t be drawn.')) }),
        h('figcaption', { class: 'num' }, `Page ${i + 1}`)));
      const mark = n => { atPage = n; fmeta.textContent = `Page ${n} of ${info.pages}`; };
      obs = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) mark(+e.target.dataset.n); }, { rootMargin: '-45% 0px -55% 0px' }); // the page across the middle of the screen
      for (const x of figs) obs.observe(x);
      goTo = n => {
        if (!(Number.isInteger(n) && n >= 1 && n <= info.pages)) { toast(`Type a page from 1 to ${info.pages}`); return goIn.focus(); }
        closeGo(); figs[n - 1].scrollIntoView({ block: 'start' }); mark(n);
      };
      mark(1);
      body.replaceChildren(h('div', { class: 'pdf-pages' }, figs));
    };
    pageBtn.hidden = false;
    pagesBtn.onclick = () => show(pagesBtn.getAttribute('aria-pressed') !== 'true');
    // no poppler on that machine (501), or a PDF it can't read: the browser's own viewer, as before
    const ask = api(`${dev(id)}fs/pdfinfo?path=${encodeURIComponent(p)}`).then(x => { info = x; return x.pages > 0; }, () => false);
    if (wide.matches) { show(false); pagesBtn.hidden = !(await ask); return; } // desktop: the browser's viewer first, Pages one tap away
    const ok = await ask;
    pagesBtn.hidden = !ok; show(ok);
  }
  // "What changed": this version against the one before (?diff=<its path>), removed and added lines only, the rest folded
  async function diffView(reveal) {
    let r;
    try { r = await api(`${dev(id)}fs/diff?a=${encodeURIComponent(was)}&b=${encodeURIComponent(p)}${reveal ? '&reveal=1' : ''}`); }
    catch (e) { return body.replaceChildren(h('div', { class: 'error' }, e.message)); }
    const add = r.lines.filter(x => x.op === '+').length, del = r.lines.filter(x => x.op === '-').length;
    const plural = (n, w) => `${n} ${n === 1 ? w : `${w}s`}`;
    if (params.get('was')) fmeta.textContent = `v${params.get('v')} against v${params.get('was')}`;
    wholeBtn.hidden = false;
    body.classList.add('wrap'); wrapBtn.hidden = false; wrapBtn.setAttribute('aria-pressed', 'true');
    body.replaceChildren(h('p', { class: 'diff-sum num' }, add || del ? `${plural(add, 'line')} added, ${del} removed` : 'No changes in the text.'),
      /\.pdf$/i.test(p) ? h('p', { class: 'note' }, 'PDFs are compared by their text; pictures and layout aren’t.') : '', // not null: replaceChildren would print the word
      h('div', { class: 'diff fdiff', role: 'figure', 'aria-label': 'What changed' }, r.lines.map(x => x.op === '…'
        ? h('div', { class: 'fold' }, `… ${plural(x.count, 'line')} the same`)
        : h('div', { class: { '+': 'add', '-': 'del', ' ': 'ctx' }[x.op] }, h('span', { class: 'sg', 'aria-hidden': 'true' }, { '+': '+', '-': '−' }[x.op] ?? ''),
          h(x.op === '-' ? 'del' : x.op === '+' ? 'ins' : 'span', {}, x.text || '\u200b'))))); // \u200b: a blank line stays blank, no struck-through space
  }
  async function load(reveal = false) {
    if (was) return diffView(reveal);
    let f;
    try { f = await api(`${dev(id)}fs/read?path=${encodeURIComponent(p)}${reveal ? '&reveal=1' : ''}`); }
    catch (e) { return body.replaceChildren(h('div', { class: 'error' }, e.message)); }
    fmeta.textContent = [size(f.size), f.mtime ? `changed ${since(f.mtime)}` : null].filter(Boolean).join(' · ');
    if (f.kind === 'secret') return body.replaceChildren(h('div', { class: 'note-card' }, icon('shield', 'sm'),
      h('div', {}, h('b', {}, 'This looks like a secret'), h('p', {}, 'Keys, tokens and .env files stay hidden until you ask. Anyone looking at your screen will see it.')),
      h('button', { class: 'btn sm', type: 'button', onclick: () => load(true) }, 'Reveal')));
    if (f.kind === 'image') return body.replaceChildren(h('button', { class: 'img-view', type: 'button', 'aria-label': 'Toggle actual size', onclick: e => e.currentTarget.classList.toggle('actual') }, h('img', { src: raw(reveal ? '&reveal=1' : ''), alt: f.name })));
    if (f.kind === 'pdf') return pdfView(f);
    if (f.kind === 'binary') return body.replaceChildren(h('div', { class: 'note-card' }, icon('file', 'sm'), h('div', {}, h('b', {}, 'No preview for this file'), h('p', {}, `${f.ext ? `.${f.ext} file, ` : ''}${size(f.size)}. Download it to open it in another app.`))));
    const code = () => {
      const lines = f.text.split('\n'); if (lines.at(-1) === '') lines.pop();
      return h('pre', { class: 'code-view', style: { '--gw': `${String(lines.length).length + 1}ch` } }, h('code', {}, lines.map((l, i) => h('span', i === line - 1 ? { class: 'hit' } : {}, l || '​'))));
    };
    const more = f.truncated ? h('p', { class: 'note' }, `Showing the first ${size(1_000_000)} of ${size(f.size)}. Download for the rest.`) : null;
    wrapBtn.hidden = false;
    if (f.kind === 'markdown' || f.kind === 'csv') {
      srcBtn.hidden = false;
      if (f.kind === 'markdown') { pdfBtn.hidden = false; pdfBtn.onclick = () => openAsPdf(id, p, pdfBtn, reveal); }
      const pretty = () => f.kind === 'markdown' ? prose(f.text) : (() => {
        const rows = csvRows(f.text, f.ext === 'tsv' ? '\t' : ',');
        return h('div', { class: 'prose' }, h('div', { class: 'tbl' }, h('table', {}, h('thead', {}, h('tr', {}, (rows[0] ?? []).map(c => h('th', {}, c)))),
          h('tbody', {}, rows.slice(1, 500).map(r => h('tr', {}, r.map(c => h('td', {}, c))))))), rows.length > 500 ? h('p', { class: 'note' }, 'First 500 rows.') : null);
      })();
      let src = !!line;
      const show = () => { body.replaceChildren(...[src ? code() : pretty(), more].filter(Boolean)); srcBtn.setAttribute('aria-pressed', String(src)); wrapBtn.hidden = !src; drawRows(!src); toLine(); };
      srcBtn.onclick = () => { src = !src; show(); };
      pickBtn.onclick = () => { tags.stop(); picking = !picking; show(); };
      return show();
    }
    body.replaceChildren(...[code(), more].filter(Boolean)); toLine();
  }
  const toLine = () => body.querySelector('.hit')?.scrollIntoView({ block: 'center' });
  load();
}

// ---------- desktop: machines and threads in a sidebar beside whichever screen is open ----------
const wide = matchMedia('(min-width: 1000px)');
const side = document.getElementById('side');
const at = { dev: null, tid: null }; // what the main pane shows
const sideThreads = {}; // device -> its threads, as last fetched
// every machine's accounts as one board: an account is the same account on any machine, so it's listed once,
// with its freshest usage, usable if it's logged in anywhere, and running if any machine is running it
function allAccounts(hubs) {
  const infos = hubs.map(d => infoOf(d.id) ?? d.info).filter(Boolean);
  if (!infos.length) return null;
  const providers = [], accounts = {}, live = new Set();
  for (const info of infos) {
    for (const p of acctsOf(info)) if (!providers.some(x => x.id === p.id)) providers.push(p);
    for (const [id, a] of Object.entries(info.accounts ?? {})) {
      const b = accounts[id];
      accounts[id] = !b ? { ...a } : { ...((a.seenAt ?? 0) > (b.seenAt ?? 0) ? a : b), installed: a.installed || b.installed, loggedIn: (a.installed && a.loggedIn) || (b.installed && b.loggedIn), broken: a.broken ?? b.broken,
        limitedUntil: Math.max(a.limitedUntil ?? 0, b.limitedUntil ?? 0) || undefined };
      // each machine has its own sign-in: the one that ends first, and where
      accounts[id].signIn = [b?.signIn, a.signIn && { ...a.signIn, on: info.id }].filter(Boolean).sort((x, y) => x.at - y.at)[0];
    }
    for (const p of info.live ?? []) live.add(p);
  }
  return { now: Math.max(...infos.map(i => i.now ?? 0)) || Date.now(), providers, accounts, live: [...live] };
}
let sideAll = null; // every machine's threads, for the sidebar
// the sidebar repaints on every status change; the search box stays put between repaints so typing and focus survive
const sideTop = h('div', { class: 'side-top' }), sideList = h('div', { class: 'side-threads' });
const sideQ = h('input', { type: 'search', class: 'side-q', placeholder: 'Search threads', 'aria-label': 'Search threads', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
  oninput: () => paintSide(false), onkeydown: e => { if (e.key === 'Escape' && sideQ.value) { sideQ.value = ''; paintSide(false); } } });
// Keep the search node mounted permanently; repaints only replace the areas around it.
side.replaceChildren(sideTop, sideQ, sideList);
countSearch(sideQ, 'search');
const drawTop = keptList(sideTop), drawSide = keptList(sideList);
// mid-rename (sidebar or Threads tab): lists don't repaint under the field, or it vanishes mid-word (and iOS never saves it)
const renaming = () => !!document.activeElement?.matches?.('.ren-field');
async function paintSide(fetch = true, force = false) { // force: also mid-rename (the Night chip); that row is left alone
  document.body.classList.toggle('wide', wide.matches);
  side.hidden = !wide.matches;
  if (!wide.matches) return syncSideStreams();
  if (renaming() && !force) return;
  const revision = statusRevision;
  try {
    if (fetch || !devicesCache) {
      const ds = await api('devices');
      if (revision !== statusRevision) return;
      devicesCache = ds; for (const d of devicesCache) noteInfo(d.id, d.info ?? d.lastInfo); tabTitle();
      syncSideStreams();
    }
    if (fetch || !sideAll) {
      const all = await api('all/threads').catch(() => null);
      if (all && (revision === statusRevision || !sideAll)) sideAll = all; // a stream that spoke meanwhile is newer
      sideAll ??= [];
    }
    if (renaming() && !force) return;
    setBadge(sideAll);
    const hubs = devicesCache.filter(d => d.hub), board = allAccounts(hubs), home = navDev() ?? hubs[0]?.id;
    const build = (t, inFolder) => {
      const title = h('span', { class: 't' }, titled(t)), on = t.id === at.tid;
      return h('div', { class: `side-t${on ? ' on' : ''}${stateClass(t)}`, style: { '--c': acctColor(t.provider) } },
        h('a', { class: 'side-tl', href: `#/d/${encodeURIComponent(t.device)}/t/${t.id}`, 'aria-current': on ? 'page' : null },
          leadMark(t),
          h('span', { class: 'b' }, stateBadge(t, false, t.device), title,
            h('span', { class: 'm num' }, ...joinDots([t.quiet ? h('span', { class: 'warn' }, `No output for ${t.quiet} min`) : null, onMachine(t.device), inFolder ? null : short(t.project?.name), acctTag(t.provider), t.status === 'running' || t.waiting ? null : ago(t.updatedAt)])))),
        renameButton(t, t.device, title));
    };
    drawTop(keep => [
      keep('head', [home], () => h('div', { class: 'side-head' }, h('div', { class: 'brand' }, logoButton(), h('a', { href: '#/' }, 'Hub')),
        home ? h('a', { class: 'navbtn', href: `#/d/${encodeURIComponent(home)}?new`, 'aria-label': 'New thread', title: 'New thread' }, icon('plus')) : null)),
      board && meters(board),
      board?.providers.some(p => board.accounts[p.id]?.signIn) ? h('div', { class: 'signins' }, board.providers.map(p => [p, board.accounts[p.id]?.signIn]).filter(([, s]) => s)
        .map(([p, s]) => h('div', { class: `num${s.soon ? ' warn' : ''}` }, `${acctShort(p.id)}: ${s.text.replace(/^S/, 's')} on ${s.on}`))) : null].filter(Boolean));
    // searching: every match across machines and dates, newest first (the 24-hour By project view would hide older ones)
    const q = sideQ.value.trim().toLowerCase();
    const match = q ? sideAll.filter(t => `${t.title}\n${t.project?.name ?? ''}\n${t.device}`.toLowerCase().includes(q)) : null;
    const hits = match?.filter(t => !nightHidden(t)), night = match?.filter(quietNight).length;
    drawSide(keep => {
      const row = (t, inFolder = false) => keptRow(keep, t.device, t, [inFolder, t.id === at.tid], () => build(t, inFolder));
      return !sideAll.length ? [h('p', { class: 'side-empty' }, hubs.length ? 'No threads yet.' : 'No machine is on.')]
      : hits ? [...(hits.length ? hits.map(t => row(t)) : [h('p', { class: 'side-empty' }, noMatch(sideQ.value.trim(), night))]), ...(night ? [nightRow(keep, night, hits.length, 'act')] : [])]
      : [keptToggle(keep, sideAll, () => paintSide(false), 'side-sort'), ...sortedThreads(keep, sideAll, row, { current: at.tid })];
    });
    refreshElapsed();
  } catch (e) { if (revision === statusRevision) sideList.replaceChildren(h('div', { class: 'error' }, `Couldn’t reach the hub: ${e.message}`)); }
}
// on desktop the sidebar keeps every online machine's status stream open and repaints from it the moment a thread changes;
// a slow poll still catches machines coming and going, and reopens a stream that dropped
const sideStreams = new Map(); // machine -> release
function syncSideStreams() {
  const on = new Set(wide.matches ? (devicesCache ?? []).filter(d => d.hub).map(d => d.id) : []);
  for (const [id, release] of sideStreams) if (!on.has(id)) { release(); sideStreams.delete(id); }
  for (const id of on) if (sideStreams.has(id)) streams.get(id).revive(); else sideStreams.set(id, watchMachine(id, true));
}
addEventListener('focusout', e => e.target.matches?.('.ren-field') && setTimeout(() => paintSide(false))); // catch up on what a rename held back
addEventListener('shownight', () => paintSide(false, true));
wide.addEventListener('change', () => paintSide());
setInterval(() => document.visibilityState === 'visible' && wide.matches && paintSide(), 45_000);
// desktop keyboards: Enter sends, Shift+Enter is a new line (on a phone, Return stays a new line)
const enterSends = matchMedia('(hover: hover) and (pointer: fine)').matches;
const sendKey = (e, form) => { if (e.key === 'Enter' && !e.isComposing && (e.metaKey || e.ctrlKey || (enterSends && !e.shiftKey))) { e.preventDefault(); form.requestSubmit(); } };

// ---------- settings: this device only (localStorage), so a phone and a laptop can each have their own ----------
// a new theme:
// 1. a row in THEMES (status.js, which also makes it countable), and a pair in TWINS below if it has a light and a dark one
// 2. its top-edge colour in index.html TOPS (theme-color and the window-controls strip)
// 3. its --bg, --panel, --accent and --logo-* in app.css, in the list under Default light. Only there, not again in its own file
// 4. everything else in themes/<name>.css under :root[data-theme="<name>"], @keyframes included. A -dark (or -day) shade shares that file
// 5. that file in FILES in sw.js
// 6. a light one: its key in acctColor's list, so the account colours stay readable
// Nothing else: its Settings swatch is read from 3 (themeSwatches), it's marked New once on each device, and smoke.test.mjs checks 1 to 5
// Motion: the system's reduce-motion setting (Windows "Animation effects" off, iOS Reduce Motion) quiets the app unless this device says Full
const calm = () => document.documentElement.dataset.motion !== 'full' && matchMedia('(prefers-reduced-motion: reduce)').matches;
// Match this device ('auto', resolved by hubPick in index.html) shows one theme in light mode and another in dark mode
const TWINS = { light: 'dark', sumi: 'sumi-dark', dorfic: 'dorfic-dark', riso: 'riso-dark', kintsugi: 'kintsugi-dark', 'borealis-day': 'borealis', doodle: 'doodle-dark', banknote: 'banknote-dark', vitrail: 'vitrail-dark', metro: 'metro-dark', koi: 'koi-dark', calibre: 'calibre-dark', jacquard: 'jacquard-dark', papercut: 'papercut-dark', contour: 'contour-dark', fresnel: 'fresnel-dark' };
// its two themes: the ones picked, else this device's theme and its twin, else Default light and dark
function themePair() {
  const cur = store.get('hub.theme'), l = Object.keys(TWINS).find(l => l === cur || TWINS[l] === cur) ?? 'light';
  return [store.get('hub.themeLight', l), store.get('hub.themeDark', TWINS[l])];
}
// A theme's file loads first, then everything switches at once. If it can't load, nothing changes and a toast says so
let picking = 0; // the newest pick wins, whichever file arrives first
async function showTheme(k, look = hubPick(k), save) { // look: the theme k comes down to; save: runs only when it could load
  const n = ++picking, ok = await hubLoad(look);
  if (n !== picking) return;
  if (!ok) return toast(`${THEMES[look]?.[0] ?? look} couldn’t load, so the theme stays as it is. Check your connection and try again.`);
  save?.(); hubTheme(k); paintFavicon();
}
function setTheme(k, half) { // half: for 'auto', the light or dark theme just picked, as { 'hub.themeLight': … }
  if (k !== 'auto') return showTheme(k, k, () => store.set('hub.theme', k));
  const [l, d] = themePair(), set = { 'hub.theme': k, 'hub.themeLight': l, 'hub.themeDark': d, ...half };
  return showTheme(k, set[darkMode.matches ? 'hub.themeDark' : 'hub.themeLight'], () => { for (const x in set) store.set(x, set[x]); });
}
const darkMode = matchMedia('(prefers-color-scheme: dark)');
darkMode.addEventListener('change', () => { if (store.get('hub.theme', 'auto') === 'auto') showTheme('auto').then(() => paintSide(false)); });
if (window.hubThemeLost) showTheme(store.get('hub.theme', 'auto')).then(() => paintSide(false)); // index.html fell back to the default look
// the browser tab icon wears this theme's logo: the #i-hub mark with its --logo-* values filled in, plus the gradients and filters it points at
// shortcut: browser tabs only; an installed app's home-screen/taskbar icon comes from icon-180.png and the manifest, read once at install
// the #i-hub mark's markup with the --logo-* values of a computed style filled in
const logoMark = (logo, css) => logo.innerHTML.replace(/var\((--logo-[a-z]+)(?:,\s*([^)]+))?\)/g, (_, v, fb) => css.getPropertyValue(v).trim() || fb || 'none');
function paintFavicon() {
  const logo = document.getElementById('i-hub'), css = getComputedStyle(document.documentElement);
  if (!logo || !css.getPropertyValue('--logo-tile')) return; // no stylesheet: keep icon.svg
  const defs = [...logo.parentNode.children].filter(n => n.localName !== 'symbol').map(n => n.outerHTML).join('');
  const mark = logoMark(logo, css);
  document.querySelector('link[rel="icon"]').href = 'data:image/svg+xml,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><defs>${defs}</defs>${mark}</svg>`);
}
paintFavicon();
// each theme's page, panel, accent and logo, read from app.css, which has these few for every theme (no theme file is needed): every theme is put on <html> in turn and read back in one
// synchronous pass (the browser can't paint in between), with transitions held off so nothing animates when the real theme returns.
// Once per session; a theme without tokens gets an empty tile (the neutral look in .swatch)
let swatchCache = null;
function themeSwatches() {
  if (swatchCache) return swatchCache;
  const root = document.documentElement, { theme, shade } = root.dataset, logo = document.getElementById('i-hub');
  const hold = document.head.appendChild(h('style', {}, '*, *::before, *::after { transition: none !important; }'));
  const put = (t, s) => { t ? root.dataset.theme = t : delete root.dataset.theme; s ? root.dataset.shade = s : delete root.dataset.shade; };
  swatchCache = {};
  for (const k of Object.keys(THEMES)) {
    const [t, s] = TOPS[k] ? k.split('-') : []; // the same mapping hubTheme uses
    put(t, s);
    const css = getComputedStyle(root), v = n => css.getPropertyValue(n).trim();
    swatchCache[k] = { bg: v('--bg'), panel: v('--panel'), accent: v('--accent'), mark: logo && v('--logo-tile') ? logoMark(logo, css) : '' };
  }
  put(theme, shade);
  getComputedStyle(root).getPropertyValue('--bg'); // settle on the real theme before transitions come back
  hold.remove();
  return swatchCache;
}
const swatch = (sw = {}) => h('span', { class: 'swatch', 'aria-hidden': 'true', style: { '--sw-bg': sw.bg || null, '--sw-panel': sw.panel || null, '--sw-accent': sw.accent || null },
  html: sw.mark ? `<i></i><svg viewBox="0 0 256 256">${sw.mark}</svg>` : '<i></i>' });
// Texture: how strong the paper grain is on themes that draw one (any theme whose file sets --grain); Normal leaves data-grain off
const GRAIN = { subtle: ['Subtle', 'A faint tooth, barely there'], normal: ['Normal', 'The paper as the theme was made'], strong: ['Strong', 'More tooth you can see, still quiet behind the text'] };
function setGrain(k) { store.set('hub.grain', k); k === 'normal' ? delete document.documentElement.dataset.grain : document.documentElement.dataset.grain = k; }
function setMotion(k) { store.set('hub.motion', k); k === 'full' ? document.documentElement.dataset.motion = 'full' : delete document.documentElement.dataset.motion; }
// 'What you use': this hub's own counts, for every device that opens the app through it. Closed until tapped; hidden on an older hub
function usageSection() {
  const meta = h('div', { class: 'meta wrap num' }), list = h('div');
  const load = () => api('used').then(paint, () => {});
  const sw = h('input', { type: 'checkbox', role: 'switch', class: 'switch', 'aria-label': 'Count what I use', onchange: async () => {
    const on = sw.checked;
    try { paint(await api('used', { method: 'PUT', body: { on } })); counting = on; if (!on) dropUsed(); } catch (e) { sw.checked = !on; toast(e.message); }
  } });
  let arming = 0; // Clear waits for a second tap, as in Memory
  const calmDown = () => { clearTimeout(arming); arming = 0; clear.textContent = 'Clear'; clear.className = 'btn quiet sm'; };
  const clear = h('button', { class: 'btn quiet sm', type: 'button', onclick: async () => {
    if (!arming) { clear.textContent = 'Clear all counts?'; clear.className = 'btn sm danger'; arming = setTimeout(calmDown, 4000); return; }
    calmDown();
    try { paint(await api('used', { method: 'DELETE' })); dropUsed(); store.set('hub.themeDay', ''); toast('Counts cleared'); } catch (e) { toast(e.message); }
  } });
  calmDown();
  const names = rows => rows.map(r => r.fresh ? `${r.label} (new)` : r.label).join(', ');
  const fold = h('details', { class: 'nstep use', ontoggle: () => fold.open && load() },
    h('summary', { class: 'row' }, h('div', { class: 'body' }, h('div', { class: 'name' }, 'Features by use'), meta), icon('chev', 'chev')), list,
    h('label', { class: 'row' }, h('div', { class: 'body' }, h('div', { class: 'name' }, 'Count what I use'), h('div', { class: 'meta wrap' }, 'A number per feature per day, kept for 60 days. No text, names or times. The numbers stay on your own machines, and the one that works at night reads them.')), sw),
    h('div', { class: 'row' }, h('div', { class: 'body' }, h('div', { class: 'name' }, 'Clear the counts'), h('div', { class: 'meta wrap' }, 'Counting starts again from zero.')), clear));
  const el = h('section', { hidden: true, 'aria-label': 'What you use' }, h('h2', { class: 'section' }, 'What you use'), h('div', { class: 'group' }, fold));
  function paint({ on, since, rows }) {
    el.hidden = false; sw.checked = on; clear.disabled = !since;
    meta.textContent = [since ? `Last 30 days, counting since ${shortDay(since)}` : 'Nothing counted yet', on ? null : 'counting is off'].filter(Boolean).join(' · ');
    const ever = rows.filter(r => r.ever), never = rows.filter(r => !r.ever), theme = r => r.id.startsWith('theme:');
    list.replaceChildren(...since ? [...ever.map(r => h('div', { class: 'row use-row' }, h('div', { class: 'body' }, h('div', { class: 'name' }, r.label)), h('span', { class: 'num' }, r.n ? r.n.toLocaleString() : 'not lately'))),
      ...never.length ? [h('div', { class: 'row col' }, h('div', { class: 'name' }, 'Not used yet'), [never.filter(r => !theme(r)), never.filter(theme)].filter(x => x.length).map(x => h('div', { class: 'meta wrap' }, names(x))))] : []] : []);
  }
  load();
  return el;
}
function settings() {
  // themes this device hasn't listed before are marked New until Settings closes; the very first visit marks none
  let seen = null; try { seen = JSON.parse(store.get('hub.themesSeen', 'null')); } catch {}
  const fresh = new Set(Array.isArray(seen) ? Object.keys(THEMES).filter(k => !seen.includes(k)) : []);
  store.set('hub.themesSeen', JSON.stringify(Object.keys(THEMES)));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const MOTION = { system: ['Match this device', reduced ? 'This device asks for less motion, so animations are kept quiet' : 'Full animations; quieter if the device asks for less motion'],
    full: ['Full motion', 'Every animation, whatever the device setting says'] };
  // lead: an optional k => element shown before a row's name (the theme swatches); trail: k => a button after the row (Hide), and end: a last row
  const choice = (label, key, def, options, set, after, lead, trail, end) => {
    const group = h('div', { class: 'group', role: 'radiogroup', 'aria-label': label });
    const paint = () => { const cur = store.get(key, def); group.replaceChildren(...Object.entries(options).map(([k, [name, meta]]) => { const row = h('button', { class: 'row', type: 'button', role: 'radio', 'aria-checked': String(k === cur),
      onclick: async () => { await set(k); paint(); after?.(); } }, lead?.(k), h('div', { class: 'body' }, h('div', { class: 'name' }, name, fresh.has(k) ? h('span', { class: 'tag' }, 'New') : null), h('div', { class: 'meta wrap' }, meta)), icon('check', 'tick'));
      return trail ? h('div', { class: 'trow' }, row, trail(k)) : row; }), ...end ? [end] : []); };
    paint();
    return [h('h2', { class: 'section' }, label), group];
  };
  const sw = themeSwatches(), served = h('p', { class: 'hint foot num' }), theme = h('div');
  let reveal = false; // Show hidden: the hidden themes are listed again, each with a Show button, until Settings closes
  const paintTheme = () => { // the sidebar stays up: repaint its account colours
    const [l, d] = themePair(), cur = store.get('hub.theme', 'auto'), after = () => { paintSide(false); paintTheme(); }, side = (key, k) => setTheme('auto', { [key]: k });
    const lead = k => k === 'auto' ? h('span', { class: 'swatch pair', 'aria-hidden': 'true' }, swatch(sw[l]), swatch(sw[d])) : swatch(sw[k]); // Match this device: its light and dark halves
    // hidden per device; the theme in use and the light/dark picks always stay listed, so their Hide is off
    let hidden = []; try { hidden = JSON.parse(store.get('hub.themesHidden', '[]')); } catch {}
    const keep = [cur, l, d], keys = Object.keys(THEMES), shown = visibleThemes(keys, hidden, keep), out = keys.filter(k => !shown.includes(k));
    store.set('hub.themesHidden', JSON.stringify(out)); // a theme picked while shown is no longer hidden; gone themes drop out
    if (!out.length) reveal = false;
    const only = ks => Object.fromEntries(ks.map(k => [k, THEMES[k]]));
    const hide = (k, on) => { store.set('hub.themesHidden', JSON.stringify(on ? [...out, k] : out.filter(x => x !== k))); paintTheme(); };
    const trail = k => k === 'auto' ? h('span', { class: 'ren', 'aria-hidden': 'true' }) // keeps the ticks in line
      : out.includes(k) ? h('button', { class: 'ren on', type: 'button', 'aria-label': `Show ${THEMES[k][0]} again`, title: 'Show again', onclick: () => hide(k, false) }, icon('eye'))
      : h('button', { class: 'ren', type: 'button', 'aria-label': `Hide ${THEMES[k][0]}`, disabled: k === 'dark' || keep.includes(k),
        title: k === 'dark' ? 'Default dark is the fallback, so it stays' : keep.includes(k) ? 'In use, so it stays' : 'Hide on this device', onclick: () => hide(k, true) }, icon('eye-off'));
    const more = out.length ? h('button', { class: 'row', type: 'button', 'aria-expanded': String(reveal), onclick: () => { reveal = !reveal; paintTheme(); } },
      h('div', { class: 'body' }, h('div', { class: 'name' }, `Show hidden (${out.length})`), h('div', { class: 'meta wrap' }, reveal ? 'Tap the eye on a theme to list it again' : 'Hidden on this device only')), icon('chev', reveal ? 'chev down' : 'chev')) : null;
    theme.replaceChildren(...choice('Theme', 'hub.theme', 'auto', { auto: ['Match this device', `${THEMES[l]?.[0] ?? l} in light mode, ${THEMES[d]?.[0] ?? d} in dark mode`], ...only(reveal ? keys : shown) }, setTheme, after, lead, trail, more),
      ...cur === 'auto' ? [...choice('In light mode', 'hub.themeLight', l, only(shown), k => side('hub.themeLight', k), after, lead),
        ...choice('In dark mode', 'hub.themeDark', d, only(shown), k => side('hub.themeDark', k), after, lead)] : [],
      ...getComputedStyle(document.documentElement).getPropertyValue('--grain') ? choice('Texture', 'hub.grain', 'normal', GRAIN, setGrain) : []);
  };
  paintTheme();
  mount(h('main', { class: 'screen' }, bar({ mid: 'Settings' }), h('h1', { class: 'title' }, 'Settings'), h('p', { class: 'subtitle' }, 'Saved on this device only.'),
    theme,
    ...choice('Motion', 'hub.motion', 'system', MOTION, setMotion),
    h('h2', { class: 'section' }, 'Memory'), h('div', { class: 'group' }, h('a', { class: 'row', href: '#/memory' },
      h('div', { class: 'body' }, h('div', { class: 'name' }, 'What the hub remembers'), h('div', { class: 'meta wrap' }, 'Your preferences, decisions and open threads, as agents read them')), icon('chev', 'chev'))),
    usageSection(),
    h('h2', { class: 'section' }, 'Help'), h('div', { class: 'group' }, h('button', { class: 'row', type: 'button', onclick: () => reportProblem(lastScreen != null ? `${lastScreen || "#/"} (the screen open before Settings)` : location.hash).catch(e => toast(e.message)) },
      h('div', { class: 'body' }, h('div', { class: 'name' }, 'Report a problem with this screen'), h('div', { class: 'meta wrap' }, 'A new thread with the screen, theme, window size, browser and recent errors typed in. Nothing is sent until you tap Start.')), icon('chev', 'chev'))),
    served));
  api('info').then(i => { served.textContent = `This app: served by ${i.id}${i.code ? `, code ${i.code.sha}` : ''}`; }).catch(() => {});
}

// ---------- memory: the notes the night shift keeps in notes.md, one machine at a time ----------
async function memoryScreen() {
  let closed = false, on = [], pick = null, data = null, arming = null; // arming: the raw line whose delete waits for a second tap
  onCleanup(() => { closed = true; });
  const sub = h('p', { class: 'subtitle' }, 'Agents act on these notes. Drop a line that’s wrong or out of date.');
  const chips = h('div', { class: 'mfilter', role: 'group', 'aria-label': 'Machine', hidden: true });
  const content = h('div', {}, h('div', { class: 'skel' }), h('div', { class: 'skel' }));
  mount(h('main', { class: 'screen' }, bar({ back: { href: '#/settings', label: 'Settings' }, mid: 'Memory' }), h('h1', { class: 'title' }, 'What the hub remembers'), sub, chips, content));
  const pickUp = l => {
    if (l.thread) { location.hash = `#/d/${encodeURIComponent(pick)}/t/${l.thread.id}`; return; }
    prepare(pick, `Let's pick this up: ${l.text}`);
    location.hash = `#/d/${encodeURIComponent(pick)}?new`;
  };
  async function drop(l) {
    try { await api(`${dev(pick)}memory`, { method: 'DELETE', body: { raw: l.raw } }); toast('Line removed'); }
    catch (e) { toast(e.message); }
    arming = null; load();
  }
  function paint() {
    chips.hidden = on.length < 2;
    chips.replaceChildren(...on.map(m => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(m === pick), onclick: () => { pick = m; data = null; arming = null; load(); } },
      h('span', { class: 'dot on', 'aria-hidden': 'true' }), m)));
    if (!data) return;
    content.replaceChildren(...data.sections.flatMap(s => [h('h2', { class: 'section' }, s.heading), h('div', { class: 'group' }, s.lines.length ? s.lines.map(l => h('div', { class: 'row top mem' },
      h('div', { class: 'body' }, h('div', { class: 'mem-t' }, l.text),
        l.date || l.thread ? h('div', { class: 'meta' }, [l.date, l.thread?.title].filter(Boolean).join(' · ')) : null,
        s.heading === 'Open threads' ? h('button', { class: 'act', type: 'button', onclick: () => pickUp(l) }, icon(l.thread ? 'chat' : 'plus', 'sm'), 'Pick up') : null),
      arming === l.raw ? h('button', { class: 'btn sm danger', type: 'button', onclick: () => drop(l) }, 'Delete')
        : h('button', { class: 'qb', type: 'button', 'aria-label': `Delete: ${l.text}`, onclick: () => { arming = l.raw; paint(); setTimeout(() => { if (arming === l.raw) { arming = null; paint(); } }, 4000); } }, icon('x', 'sm'))))
      : h('p', { class: 'list-note' }, 'Nothing here yet.'))]));
  }
  async function load() {
    try {
      if (!on.length) { const ds = await api('devices'); on = ds.filter(x => x.hub).map(x => x.id); pick ??= on.includes(navDev()) ? navDev() : ds.find(x => x.self)?.id ?? on[0]; }
      const m = pick, d = await api(`${dev(m)}memory`);
      if (closed || m !== pick) return;
      data = d; paint();
    } catch (e) { if (!closed) content.replaceChildren(h('div', { class: 'error' }, e.status === 503 ? `${pick} is offline.` : e.message)); }
  }
  paint(); load();
}

// ---------- navigation: the Hub logo (top bar on a phone, sidebar on desktop) opens every section as bubbles around it ----------
const NAV = [['machines', 'Machines', 'machine'], ['threads', 'Threads', 'chat'], ['projects', 'Projects', 'repo'], ['accounts', 'Accounts', 'gauge'], ['night', 'Night', 'moon'], ['files', 'Files', 'folder'], ['settings', 'Settings', 'tune'], ['learn', 'Learning', 'book']];
let navAt = 'machines';
// the machine the sections point at: the one open, else the last one visited, else this one
const navDev = () => at.dev ?? (() => { try { return localStorage.getItem('hub.dev'); } catch { return null; } })() ?? selfId();
// Threads and Projects cover every machine; Accounts and Files are one machine's
const navHref = (k, d) => k === 'threads' || k === 'projects' || k === 'settings' || k === 'learn' ? `#/${k}` : k === 'machines' || !d ? '#/' : k === 'files' ? `#/d/${encodeURIComponent(d)}/files` : k === 'night' ? `#/d/${encodeURIComponent(d)}/night` : `#/d/${encodeURIComponent(d)}?tab=${k}`;
const devHref = (k, d) => k === 'threads' || k === 'projects' ? `#/d/${encodeURIComponent(d)}?tab=${k}` : navHref(k, d);
function devTab(id, params) {
  const t = params.get('tab');
  if (!t && params.has('new')) return 'threads'; // a new thread's form, whichever tab was open last
  if (['threads', 'projects', 'accounts'].includes(t)) { try { sessionStorage.setItem(`hub.tab.${id}`, t); } catch {} return t; }
  try { return sessionStorage.getItem(`hub.tab.${id}`) ?? 'threads'; } catch { return 'threads'; }
}
function paintNav(active = navAt) { navAt = document.documentElement.dataset.nav = active; } // the bubbles read it when they open; Metro colours the page by it

const hubLogo = () => { const s = h('svg', { class: 'hub-logo', viewBox: '0 0 256 256', 'aria-hidden': 'true' }); s.append(h('use', { href: '#i-hub' })); return s; };
function logoButton() {
  let wait = 0; // hover opens it on a mouse, after a beat so passing over the logo doesn't
  return h('button', { class: 'logo-btn', type: 'button', title: 'Sections', 'aria-label': 'Sections', 'aria-haspopup': 'dialog', 'aria-expanded': 'false',
    onclick: e => orbit(e.currentTarget),
    onmouseenter: e => { const b = e.currentTarget; if (enterSends) wait = setTimeout(() => orbit(b), 220); },
    onmouseleave: () => clearTimeout(wait) },
    hubLogo(), store.get('hub.menuSeen') ? null : h('span', { class: 'lbl' }, 'Menu'), icon('chev', 'sm down')); // the word shows until it's been opened once
}

// The logo flies to the middle, the sections spring out around it on swaying tendrils with light running along them, and drift.
// Springs (not keyframes): a bouncy one out, a quick critically damped one back. Smoothness rules: nothing that moves is blurred
// (no backdrop-filter or filter on the moving parts or the veil), no scale set from JS (springs move things, CSS grows them: see
// .orbit-hold in app.css, it's what made iPhone lag and blur), no layout reads per frame, and a picked section opens only
// after the bubbles are back in, so building the new screen never lands mid-animation.
let orbiting = false;
function orbit(trigger) {
  if (orbiting) return;
  orbiting = true;
  store.set('hub.menuSeen', '1'); document.querySelectorAll('.logo-btn .lbl').forEach(l => l.remove()); // learned: back to the compact button
  const still = calm(), d = navDev(), opened = performance.now();
  const mark = trigger.querySelector('.hub-logo'); // it flies from the logo itself, not the middle of the wider button
  let from = mark.getBoundingClientRect(), go = null; // go: the section picked, opened once the bubbles are back
  const links = h('svg', { class: 'orbit-links', 'aria-hidden': 'true' });
  const core = h('button', { class: 'orbit-core', type: 'button', 'aria-label': 'Close sections', style: { '--from': from.width / 88 }, onclick: () => close() }, hubLogo());
  const hold = h('div', { class: 'orbit-hold' }, core); // JS moves the holder, CSS scales the logo inside (app.css: why)
  const ring = h('div', { class: 'orbit-ring', 'aria-hidden': 'true' });
  const veil = h('div', { class: 'orbit-veil', onclick: () => performance.now() - opened > 400 && close() }); // the click that hover-opened it isn't a close
  const nodes = NAV.map(([k, label, ic], i) => {
    const a = h('a', { class: 'orbit-node', style: { '--i': i, '--r': NAV.length - 1 - i }, href: navHref(k, d), draggable: 'false', 'aria-current': k === navAt ? 'page' : null }, h('span', { class: 'bub' }, icon(ic)), h('span', { class: 'lbl' }, label));
    const link = h('path'), flow = h('path', { class: 'flow' });
    links.append(link, flow);
    // ox/oy: how far it's been dragged from its place, vx/vy: its speed; held: the pointer while it's being dragged
    const n = { a, link, flow, i, p: 0, v: 0, ph: i * 2.1 + Math.random(), ox: 0, oy: 0, vx: 0, vy: 0, cx: 0, cy: 0, held: null, moved: false };
    a.addEventListener('click', e => { e.preventDefault(); if (n.moved) return; a.classList.add('pop'); go = a.getAttribute('href'); close(false); }); // a drag isn't a tap
    a.addEventListener('pointerdown', e => {
      if (!target || e.button > 0) return;
      a.setPointerCapture(e.pointerId);
      n.held = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, gx: e.clientX - n.cx, gy: e.clientY - n.cy, t: e.timeStamp };
      n.moved = false; n.vx = n.vy = 0; a.classList.add('held');
    });
    a.addEventListener('pointermove', e => {
      const g = n.held; if (!g) return;
      const dt = (e.timeStamp - g.t) / 1000;
      if (dt > 0) { n.vx = n.vx * 0.5 + (e.clientX - g.x) / dt * 0.5; n.vy = n.vy * 0.5 + (e.clientY - g.y) / dt * 0.5; } // smoothed, for the fling
      Object.assign(g, { x: e.clientX, y: e.clientY, t: e.timeStamp });
      n.moved ||= Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 6;
    });
    const drop = e => {
      if (!n.held) return;
      if (e.timeStamp - n.held.t > 80) n.vx = n.vy = 0; // held still before letting go: no fling
      const sp = Math.hypot(n.vx, n.vy); if (sp > 3000) { n.vx *= 3000 / sp; n.vy *= 3000 / sp; }
      n.held = null; a.classList.remove('held');
      // jelly: as it flies home it stretches along the way and wobbles. One browser-run animation, not a scale per frame (DESIGN.md, Motion)
      const st = Math.min(0.2, Math.max(Math.hypot(n.ox, n.oy) * 13, Math.hypot(n.vx, n.vy)) / 5000), dir = Math.atan2(-n.oy, -n.ox);
      if (still || st < 0.02) return;
      const j = (sx, sy) => ({ transform: `rotate(${dir}rad) scale(${sx}, ${sy}) rotate(${-dir}rad)`, easing: 'ease-in-out' });
      a.firstChild.animate([j(1.12, 1.12), j(1 + st, 1 - st * 0.6), j(1, 1), j(1 + st / 2, 1 - st * 0.3), j(1, 1), j(1 + st / 6, 1 - st / 10), j(1, 1)], 700);
    };
    a.addEventListener('pointerup', drop); a.addEventListener('pointercancel', drop);
    return n;
  });
  const box = h('div', { class: 'orbit', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Sections', onkeydown: key }, veil, links, ring, ...nodes.map(n => n.a), hold);
  let target = 1, changed = opened, last = opened, refocus = true;
  const q = { p: 0, v: 0 }; // the logo: 0 at its button, 1 in the middle
  // the page under it stays put without touching its overflow (that relayouts the whole page mid-animation)
  for (const ev of ['wheel', 'touchmove']) box.addEventListener(ev, e => e.preventDefault(), { passive: false });
  document.body.append(box);
  const moved = () => close(false); addEventListener('hashchange', moved); // the phone's back swipe changes the page under it
  document.body.classList.add('orbiting');
  trigger.setAttribute('aria-expanded', 'true');
  requestAnimationFrame(() => box.classList.add('on'));
  (nodes.find(n => n.a.hasAttribute('aria-current')) ?? nodes[0]).a.focus({ preventScroll: true });

  // out: underdamped, a little overshoot; back: critically damped and quick, so a picked section opens without a wait
  const spring = (s, to, dt) => { if (still) { s.p = to; s.v = 0; return; } const [k, c] = to ? [240, 19] : [520, 46]; s.v += (k * (to - s.p) - c * s.v) * dt; s.p += s.v * dt; };
  const rest = (s, to) => to ? Math.abs(s.p - to) < 0.003 && Math.abs(s.v) < 0.01 : s.p < 0.02;
  function frame(now) {
    const dt = Math.min(0.032, (now - last) / 1000); last = now;
    const W = innerWidth, H = innerHeight, cx = W / 2, cy = H / 2, R = Math.max(118, Math.min(210, Math.min(W, H) * 0.34));
    const fx = from.left + from.width / 2, fy = from.top + from.height / 2;
    spring(q, target, dt);
    const k = Math.max(0, q.p), x0 = fx + (cx - fx) * k, y0 = fy + (cy - fy) * k;
    hold.style.transform = ring.style.transform = `translate(${x0}px, ${y0}px) translate(-50%, -50%)`; // no scale from JS: see .orbit-hold in app.css
    ring.style.opacity = k;
    const sway = still ? 0 : 0.07 * Math.sin(now / 2600), wob = still ? 0 : 6;
    let settled = rest(q, target);
    for (const n of nodes) {
      if (now - changed > (target ? n.i * 40 : (nodes.length - 1 - n.i) * 10)) spring(n, target, dt); // staggered out, reversed back in
      const ang = -Math.PI / 2 + n.i * 2 * Math.PI / nodes.length + sway;
      const bx = cx + Math.cos(ang) * R + wob * Math.sin(now / 900 + n.ph), by = cy + Math.sin(ang) * R + wob * Math.cos(now / 1100 + n.ph * 1.3);
      if (n.held) { // under the finger, exactly; the fling fades once the finger stops
        n.ox = n.held.x - n.held.gx - bx; n.oy = n.held.y - n.held.gy - by;
        if (now - n.held.t > 50) { n.vx *= 0.8; n.vy *= 0.8; }
      }
      else if (still) n.ox = n.oy = n.vx = n.vy = 0;
      else { // home on a loose spring: the pull grows with the distance, so the further it went the faster it flies back, then wobbles
        n.vx += (-170 * n.ox - 8 * n.vx) * dt; n.vy += (-170 * n.oy - 8 * n.vy) * dt;
        n.ox += n.vx * dt; n.oy += n.vy * dt;
      }
      const nx = bx + n.ox, ny = by + n.oy;
      const px = x0 + (nx - x0) * n.p, py = y0 + (ny - y0) * n.p, len = Math.hypot(px - x0, py - y0) || 1;
      n.cx = px; n.cy = py;
      n.a.style.transform = `translate(${px}px, ${py}px) translate(-50%, -50%)`; // the jelly is in drop(), not here
      n.a.style.opacity = Math.min(1, Math.max(0, n.p * 1.6));
      const bend = (still ? 0 : 16 * Math.sin(now / 1300 + n.ph)) * Math.min(1, Math.max(0, n.p));
      const path = `M${x0} ${y0}Q${(x0 + px) / 2 - (py - y0) / len * bend} ${(y0 + py) / 2 + (px - x0) / len * bend} ${px} ${py}`;
      n.link.setAttribute('d', path); n.flow.setAttribute('d', path);
      n.link.style.opacity = n.flow.style.opacity = Math.min(1, Math.max(0, n.p));
      settled &&= rest(n, target);
    }
    if (!target && settled) return finish();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  function close(back = true) {
    if (!target) return;
    target = 0; changed = performance.now(); refocus = back;
    box.classList.remove('on');
    from = mark.isConnected ? mark.getBoundingClientRect() : from; // once, not per frame
    core.style.setProperty('--from', from.width / 88);
  }
  function finish() {
    removeEventListener('hashchange', moved);
    box.remove();
    document.body.classList.remove('orbiting');
    trigger.setAttribute('aria-expanded', 'false');
    orbiting = false;
    if (go) location.hash = go;
    else if (refocus) [...document.querySelectorAll('.logo-btn')].find(b => b.offsetParent)?.focus({ preventScroll: true });
  }
  function key(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key !== 'Tab') return;
    const f = [...nodes.map(n => n.a), core], i = f.indexOf(document.activeElement); // keep focus inside
    if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
  }
}

// ---------- iPhone Home Screen app: its own height ----------
// iOS 26 bug (WebKit 300523): once the keyboard has been up, the bottom of the screen can stay where the keyboard was, by its numbers
// (innerHeight, 100dvh) or only for what is position: fixed. So nothing here asks iOS where the bottom is: <body> is as tall as the
// screen (app.css :root.shell), and only while the keyboard is up as tall as what is left above it.
if (shell) {
  const root = document.documentElement, body = document.body, vv = window.visualViewport;
  page.className = 'page'; root.classList.add('shell');
  let tallest = {}; // tallest height seen per orientation, never while typing. Kept until the app is quit: a reload doesn't cure iOS
  try { tallest = JSON.parse(sessionStorage.getItem('hub.tallest')) ?? {}; } catch {}
  const typing = () => !!document.activeElement?.matches?.('input:not([type="checkbox"]), textarea, select, [contenteditable]');
  const fitShell = () => {
    const side = innerWidth <= innerHeight ? 'portrait' : 'landscape', busy = typing();
    if (!busy && innerHeight > (tallest[side] ?? 0)) { tallest[side] = innerHeight; try { sessionStorage.setItem('hub.tallest', JSON.stringify(tallest)); } catch {} }
    const left = vv.height * vv.scale, kb = busy && left < (tallest[side] ?? 0) - 120, opened = kb && !root.classList.contains('kb');
    root.classList.toggle('kb', kb);
    root.style.setProperty('--tall', `${tallest[side] ?? 0}px`);
    body.style.top = kb ? `${vv.pageTop}px` : ''; body.style.height = kb ? `${left}px` : ''; // iOS slides the page up under the keyboard: follow it
    if (opened && page.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: 'nearest' });
    if (!busy && scrollY && vv.scale < 1.01) scrollTo(0, 0); // and doesn't always slide it back
  };
  addEventListener('focusin', fitShell);
  addEventListener('focusout', () => { requestAnimationFrame(fitShell); setTimeout(fitShell, 400); }); // a frame later: focus may only be moving to another field
  for (const type of ['resize', 'scroll', 'pageshow']) addEventListener(type, fitShell);
  for (const type of ['resize', 'scroll']) vv.addEventListener(type, fitShell);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') fitShell();
    else document.activeElement?.closest('.composer')?.querySelector('textarea:focus')?.blur(); // iOS can come back without the keyboard but with the box still focused
  });
  fitShell();
}

// ---------- updates: when the hub that served this page has new code, reload onto it (never under someone typing, attaching or dictating) ----------
// a page opened from the saved copy knows its version from its own address (sw.js); one straight from the hub takes the first answer
let codeSeen = import.meta.url.match(/\/@(\w+)\//)?.[1] ?? null, updateWait = false, updateHidden = false;
// what a reload would lose: a field being typed in, a sign-in code, attachments not sent yet, a dictation that is recording or being written out
const busyNow = () => !!document.activeElement?.matches?.('input:not([type="checkbox"]):not([type="range"]), textarea, select, [contenteditable]')
  || !!document.querySelector('.thumbs:not([hidden]), .mic[aria-pressed="true"], .mic[aria-busy="true"], .signin input:not(:placeholder-shown)');
// new hub code on disk restarts the hub only once no turn runs there; say so, or it looks like the update never came
const updateNote = h('div', { class: 'note-card update-note', role: 'status', hidden: true }, icon('refresh', 'sm'), h('span', { class: 'hint' }),
  h('button', { type: 'button', class: 'qb', 'aria-label': 'Dismiss', onclick: () => { updateHidden = updateNote.hidden = true; } }, icon('x', 'sm')));
document.body.append(updateNote);
async function checkCode() {
  try {
    const { code, pending, waitingOn, counting: on } = await api('version');
    counting = on ?? null; // an older hub doesn't say: nothing is sent
    if (on === false) dropUsed();
    usedTheme();
    const restarted = updateWait && !pending, moved = codeSeen && code !== codeSeen, worker = !previewKey && navigator.serviceWorker?.controller;
    // reload only once the new code is saved: on a slow network an earlier reload would open the same old copy again, and again
    const ready = !moved || !worker || await (await caches.match('/@now'))?.text() === code;
    if (!ready) worker.postMessage('save');
    else if ((moved || restarted) && !busyNow()) return location.reload(); // drafts are already saved
    codeSeen ??= code;
    updateWait = !!pending || restarted; // typing through the restart: reload on a later check
    updateNote.hidden = updateHidden || !pending || !(waitingOn > 0);
    updateNote.children[1].textContent = `Hub update ready. It starts when the running turn finishes (${waitingOn} running).`;
  } catch { /* an older hub, or offline: try again later */ }
}
checkCode();
setInterval(() => document.visibilityState === 'visible' && checkCode(), 20_000);
setInterval(() => updateWait && document.visibilityState === 'visible' && checkCode(), 5_000); // follow the restart quickly
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && checkCode());
navigator.serviceWorker?.addEventListener('message', e => e.data === 'saved' && checkCode());

// ---------- What's new: the app's commits since this device last looked (GET /api/changes), shown on the Threads screen ----------
// The first load on a device only remembers where it is; Got it (or nothing new) moves the mark. Never in a /preview/<night>/ page.
const newsP = location.pathname.startsWith('/preview/') ? Promise.resolve(null) : (async () => {
  const seen = store.get('hub.seenHead');
  const r = await api(`changes${seen ? `?since=${encodeURIComponent(seen)}` : ''}`).catch(() => null); // an older hub: nothing
  if (r && !r.changes.length) store.set('hub.seenHead', r.head);
  return r?.changes.length ? r : null;
})();
function paintNews(el, r, all = false) {
  const shown = all ? r.changes : r.changes.slice(0, 8);
  el.hidden = false;
  el.replaceChildren(h('h2', { class: 'section' }, 'What’s new'), h('div', { class: 'group' },
    h('ul', {}, shown.map(c => h('li', {}, c.title))),
    h('div', { class: 'foot' }, r.changes.length > shown.length ? h('button', { class: 'more', type: 'button', onclick: () => paintNews(el, r, true) }, `and ${r.changes.length - shown.length} more`) : null,
      h('button', { class: 'btn sm', type: 'button', onclick: () => { store.set('hub.seenHead', r.head); r.seen = el.hidden = true; } }, 'Got it'))));
}

// ---------- router ----------
// no answer yet after a few seconds: one calm line in place of the skeleton. Every screen replaces it when its data (or an error) arrives
function stillWaiting() {
  const host = location.hostname, text = `Waiting for ${at.dev ?? selfId() ?? (/^[\d.]+$|^localhost$/.test(host) ? 'the hub' : host.split('.')[0])}…`;
  const [first, ...rest] = app.querySelectorAll('.skel'), band = app.querySelector('.band .what');
  first?.replaceWith(h('p', { class: 'list-note', role: 'status' }, text));
  for (const s of rest) s.remove();
  if (band?.textContent === 'Loading…') band.textContent = text;
}
let lastScreen = null; // the screen before Settings, which Settings' Report a problem describes
const splitHash = hash => { const [path, query] = hash.replace(/^#/, '').split('?'); return [path.split('/').filter(Boolean).map(decodeURIComponent), new URLSearchParams(query ?? '')]; };
// the address to come back to when the app opens without one: a section, with its machine and night report. null for what is only passing through
// (a thread, a file, a form, a review). No project is ever in it, and Files keeps its own folder (hub.browse.<machine>)
function sectionOf(hash) {
  const [[a, id, page, more], params] = splitHash(hash);
  if (!a) return '#/';
  if (a !== 'd') return ['threads', 'projects', 'settings', 'learn'].includes(a) && !id ? `#/${a}` : null;
  if (!id || more) return null;
  const d = `#/d/${encodeURIComponent(id)}`, key = params.get('key');
  if (page === 'night') return `${d}/night${key ? `?key=${encodeURIComponent(key)}` : ''}`;
  if (page === 'files') return `${d}/files`;
  return page || params.has('new') ? null : `${d}?tab=${devTab(id, params)}`;
}
// on start, before the first screen is drawn: nothing here waits for the network
function restoreScreen() {
  if (location.hash || previewKey) return;
  let was = null; try { was = sectionOf(store.get('hub.last', '')); } catch {} // a damaged one: the usual first screen
  if (!was || was === '#/') return;
  history.replaceState(null, '', was);
  const id = splitHash(was)[0][1]; // a machine that is gone from the list (one that is only off stays in it) is found out behind the open screen
  if (id) api('devices').then(ds => { if (at.dev === id && !ds.some(d => d.id === id)) location.replace('#/'); }).catch(() => {});
}
function route() {
  if (!/^#\/(settings|memory)/.test(location.hash)) lastScreen = location.hash;
  for (const f of cleanups) f();
  cleanups = [];
  const [parts, params] = splitHash(location.hash), section = !previewKey && sectionOf(location.hash);
  if (section) store.set('hub.last', section);
  page.scrollTo(0, 0);
  at.dev = parts[0] === 'd' ? parts[1] ?? null : null; at.tid = parts[2] === 't' ? parts[3] ?? null : parts[2] ?? null; // a sub-page (new-project) isn't the device page
  if (at.dev) try { localStorage.setItem('hub.dev', at.dev); } catch {}
  if (at.dev) watchMachine(at.dev);
  paintNav(!parts[0] ? 'machines' : parts[0] === 'threads' || parts[0] === 'projects' || parts[0] === 'settings' || parts[0] === 'learn' ? parts[0] : parts[2] === 'new-project' && params.has('learn') ? 'learn' : parts[0] === 'memory' ? 'settings' : parts[2] === 't' ? 'threads' : parts[2] === 'new-project' ? 'projects' : parts[2] === 'files' || parts[2] === 'file' ? 'files' : parts[2] === 'night' ? 'night' : devTab(parts[1], params));
  used(parts[0] === 'learn' && parts[1] === 'review' ? 'learn-review' : parts[0] === 'memory' ? 'memory' : parts[2] === 't' ? 'thread' : parts[2] === 'file' ? 'file' : navAt);
  if (navAt === 'threads' && parts[2] !== 't' && sortMode() === 'history') used('history'); // it stays chosen, so opening the list with it is use too
  paintSide(!devicesCache || !sideAll);
  const slow = setTimeout(stillWaiting, 4000);
  onCleanup(() => clearTimeout(slow));
  if (parts[0] === 'd' && parts[1] && parts[2] === 't' && parts[3]) return thread(parts[1], parts[3], params.get('turn'));
  if (parts[0] === 'd' && parts[1] && parts[2] === 'new-project') return newProject(parts[1], params);
  if (parts[0] === 'd' && parts[1] && parts[2] === 'files') return browse(parts[1], params, 'files');
  if (parts[0] === 'd' && parts[1] && parts[2] === 'file') return fileView(parts[1], params);
  if (parts[0] === 'd' && parts[1] && parts[2] === 'night') return nightScreen(parts[1], params);
  if (parts[0] === 'd' && parts[1]) return device(parts[1], params);
  if (parts[0] === 'threads') return allThreads();
  if (parts[0] === 'projects') return allProjects();
  if (parts[0] === 'learn' && parts[1] === 'review') return learnReview(params);
  if (parts[0] === 'learn') return learnScreen();
  if (parts[0] === 'settings') return settings();
  if (parts[0] === 'memory') return memoryScreen();
  return home();
}
// screens cross-fade where the browser supports it (iOS 18+); reduced motion just swaps
addEventListener('hashchange', () => document.startViewTransition && !calm() ? document.startViewTransition(route).ready.catch(() => {}) : route()); // ready rejects when the next screen cuts a fade short
// /preview/<key>/: a night's front end before it's merged (server.mjs servePreview). It never registers a worker of its own;
// a banner says what it is, and its height (--pv) joins --top so every bar and screen makes room under it
const previewKey = location.pathname.match(/^\/preview\/([^/]+)\//)?.[1];
if (previewKey) {
  const day = new Date(`${previewKey.slice(0, 10)}T12:00`).toLocaleDateString([], { month: 'short', day: 'numeric' });
  const bn = h('div', { class: 'preview-bar', role: 'note' },
    h('span', {}, h('b', {}, `Preview of the night of ${day}: not merged yet`), h('span', { class: 'sub' }, 'The server’s own changes from that night aren’t in it.')),
    h('a', { href: '/' }, 'Back to the live app'));
  document.body.prepend(bn);
  new ResizeObserver(() => document.documentElement.style.setProperty('--pv', `${bn.offsetHeight}px`)).observe(bn);
} else if (pushable) navigator.serviceWorker.register('sw.js').catch(() => {});
restoreScreen();
route();
kickOutbox();
window.hubStarted = true; // the first screen is drawn: index.html's start-up safety net stands down
