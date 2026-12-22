const lastTurn = t => Array.isArray(t.turns) ? t.turns.at(-1) : null;
export const providerOf = t => t.provider ?? lastTurn(t)?.provider ?? null;
export function stateOf(t) {
  const last = lastTurn(t);
  const waiting = last ? (last.items ?? []).some(i => (i.kind === 'approval' || i.kind === 'question') && i.status === 'pending') : t.waiting;
  const status = last?.status ?? t.lastStatus;
  return waiting ? 'ask' : t.status === 'running' ? 'run' : status === 'failed' ? 'failed'
    : status === 'stopped' || status === 'interrupted' ? 'stopped' : status === 'done' ? 'done' : 'idle';
}
// unread: a reply finished after the owner last opened the thread (seenAt, shared by every device), or an agent waits on them.
// Works on a list summary (endedAt, waiting) and on a full record (turns). Night threads never count: the morning report covers them
const lastEnd = t => t.endedAt ?? (Array.isArray(t.turns) ? t.turns.findLast(x => x.endedAt)?.endedAt : 0) ?? 0;
export const isUnread = t => !!t && !t.night && (stateOf(t) === 'ask' || (t.status !== 'running' && lastEnd(t) > (t.seenAt ?? 0)));
export const unreadCount = threads => (threads ?? []).filter(isUnread).length;
// a machine's thread list after one status event: a full list (on connect, and always from an older hub), or only what changed.
// An unchanged thread is as fresh as the event, so it takes the event's clock
export function mergeStatus(prev, { threads, changed, removed = [], info }) {
  if (threads) return threads;
  const gone = new Set([...removed, ...changed.map(t => t.id)]);
  return [...changed, ...(prev ?? []).filter(t => !gone.has(t.id)).map(t => ({ ...t, serverNow: info.now }))].sort((a, b) => b.updatedAt - a.updatedAt);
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
// why a push failed (hub/cli.mjs's line in ~/.claude/hub/failed) in one plain sentence; a line it doesn't know is shown as it is
const PUSH_WHY = [
  [/^pull conflicts with remote/, 'GitHub has different changes to the same lines, so the two versions need combining.'],
  [/^couldn't reach GitHub/, 'GitHub couldn’t be reached.'],
  [/^push rejected/, 'GitHub refused the push.'],
  [/^secret-looking file would be committed \((.*)\)/, 'Held back because a file looks like it holds a password or key: $1.'],
  [/^commit failed/, 'The changes couldn’t be saved as a commit, maybe because a check in the project stopped it.'],
  [/^mid-(?:rebase|merge)/, 'An earlier attempt to combine changes was left half finished.'],
];
export function pushWhy(error) {
  const hit = PUSH_WHY.find(([re]) => re.test(error ?? ''));
  return hit ? hit[1].replace('$1', () => hit[0].exec(error)[1]) : error ?? '';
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
// LeetCode practice (Auto threads go to ~/leetcode, other threads offer to move it): the word, a `class Solution`,
// or a numbered Title Case name that ends at punctuation or the line end ("I am working on 121. Best Time to Buy and Sell Stock")
const SMALL = /^(-|a|an|and|at|by|for|from|in|is|k|of|on|or|the|to|with)$/;
export function looksLikeLeetCode(text) {
  const s = String(text ?? '');
  if (/\b(leet|neet)\s?code\b/i.test(s) || /^\s*class Solution\b/m.test(s)) return true;
  return [...s.matchAll(/(?:^|\s)\d{1,4}\.[ \t]+([A-Z0-9][^\n.,;?!:]*?)[ \t]*(?:[.,;?!:]|$)/gm)].some(([, name]) => {
    const w = name.split(/\s+/);
    return w.length >= 2 && w.every(x => /^[A-Z0-9(]/.test(x) || SMALL.test(x));
  });
}
// one-tap follow-ups under a finished reply: only when the last turn is done (failed/interrupted have Retry/Continue), nothing typed, never on night threads
export const NEXT_STEPS = [['Explain it simpler', 'Explain that again more simply, step by step, as if I’m new to this.'], ['Check it again', 'Check again that everything works now, and tell me plainly if anything is still wrong.'], ['Keep going', 'Keep going from where you stopped.']];
// 'Save as notes' in a thread's / menu: one normal follow-up turn; shown by the same rule as NEXT_STEPS
export const SAVE_NOTES = 'Save this conversation as notes. Make a folder ~/notes/<YYYY-MM-DD>-<short-name>/ on this machine (or the project\'s notes/ folder if this thread has a project and the owner keeps notes there). Write notes.md in plain words: what the question was, what we found, every exact number and date, what is still open, and what to do next. Copy every image and file the owner attached in this thread from ~/.claude/hub/uploads/<thread id>/ into the folder with readable names. Don\'t invent anything that isn\'t in the thread. Tell me the folder path at the end.';
export const saveNotesText = id => SAVE_NOTES.replace('<thread id>', id);
export const showNextSteps = (t, typed) => !!t && !typed && !t.night && stateOf(t) === 'done';
// "Until it's done": the reply's last non-empty line, when it is the STATUS line the agent was asked for (bold or code marks allowed).
// → { word: 'DONE' | 'MORE' | 'BLOCKED', line, rest: the reply without it } or null. The app hides that line; the record keeps it
const STATUS_RE = /^[\s*_`>]*STATUS:\s*(DONE|MORE|BLOCKED)\b[^\n]*$/i;
export function replyStatus(text) {
  const lines = String(text ?? '').replace(/\s+$/, '').split('\n');
  const m = lines.at(-1).match(STATUS_RE);
  return m ? { word: m[1].toUpperCase(), line: lines.at(-1).replace(/[*_`]/g, '').trim(), rest: lines.slice(0, -1).join('\n').replace(/\s+$/, '') } : null;
}
// a finished reply that claims a fix nobody checked ("should work", "reload and…", a table cell left as "—"): up to 3 reasons for the Finish it chip.
// Code, inline code, "Unresolved:" lines and anything under a "What I skipped"-style heading are already honest, so they don't count.
const CLAIMS = ['should work', 'should be fixed', 'should now', 'not checked', 'not tested', 'didn\'t test', 'untested', 'reload and', 'try again and'];
const CLAIM_RE = new RegExp(`\\b(${CLAIMS.map(p => p.replace(/ /g, '\\s+').replace('\'', '[\'’]')).join('|')})\\b`, 'gi');
const BLANK_CELLS = ['—', '-', '?', 'tbd', 'n/a', 'pending'];
export function unchecked(text) {
  const out = new Set();
  let skipping = false;
  const prose = String(text ?? '').replace(/```[\s\S]*?(?:```|$)/g, '').replace(/`[^`\n]*`/g, '');
  for (const line of prose.split('\n')) {
    const head = /^\s*(?:#{1,6}\s+(.+)|\*\*([^*]+)\*\*:?\s*)$/.exec(line);
    if (head) { skipping = /\b(skip|skipped|unresolved|untested|not (?:checked|tested|done))\b/i.test(head[1] ?? head[2]); continue; }
    if (skipping || /^\s*(?:[-*>]\s*)?(?:\*\*)?Unresolved:/i.test(line)) continue;
    for (const [, p] of line.matchAll(CLAIM_RE)) out.add(`Says "${p.toLowerCase().replace(/\s+/g, ' ').replace('’', '\'')}" without a check`);
    if (/^\s*\|.*\|\s*$/.test(line)) for (const c of line.trim().slice(1, -1).split('|').map(c => c.trim()))
      if (BLANK_CELLS.includes(c.toLowerCase())) out.add(`Leaves a table cell as "${c}"`);
  }
  return [...out].slice(0, 3);
}
// where a shortcut's first <placeholder> is, as [start, end] for setSelectionRange (null: none), so typing replaces it
export function placeholderAt(text) {
  const m = /<[^<>\s][^<>\n]*>/.exec(text); // "a < b" isn't one
  return m ? [m.index, m.index + m[0].length] : null;
}
// the home folder in a path (/home/x, /Users/x, /root, C:\Users\x), for expanding ~/ (null: none)
export const homeOf = p => /^(\/home\/[^/]+|\/Users\/[^/]+|\/root(?=\/|$)|[A-Za-z]:[\\/]Users[\\/][^\\/]+)/.exec(p ?? '')?.[1] ?? null;
// a file path a reply mentions (`hub/server.mjs:1586`, ~/x.pdf, C:\a\b.txt) → { path, line } with path absolute; null for URLs, globs, slash commands and plain words
export function filePathIn(text, base, home = homeOf(base)) {
  let s = String(text ?? '').trim(), line = null;
  if (!s || /:\/\/|[*?<>|"\n]/.test(s)) return null;
  const at = /:(\d+)(?::\d+)?$/.exec(s);
  if (at) { line = +at[1]; s = s.slice(0, at.index); }
  const join = (root, rel) => { // root + rel, with . and .. resolved, in root's own separator
    const out = root.replace(/[\\/]+$/, '').split(/[\\/]/);
    for (const part of rel.split(/[\\/]/)) if (part === '..') { if (out.length > 1) out.pop(); } else if (part && part !== '.') out.push(part);
    return out.join(/^[A-Za-z]:\\/.test(root) ? '\\' : '/');
  };
  let path = null;
  if (/^\/[^/\s]+\/\S/.test(s) || /^[A-Za-z]:[\\/][^\\/\s]/.test(s)) path = s; // two segments at least, so /compact isn't a path
  else if (/^~[\\/]\S/.test(s)) path = home && join(home, s.slice(2));
  else if (base && /^[\w.@-][^\s:]*\/[^\s:]*\.[A-Za-z]\w{0,7}$/.test(s)) path = join(base, s);
  return path ? { path, line } : null;
}
// candidates for filePathIn in plain text: absolute, ~/ and C:\ paths up to the first space (trailing punctuation left out).
// shortcut: a path with a space in it links only inside `code`, upgrade if agents write such paths bare
export const PATH_IN_TEXT = /(?<![\w/~.:\\-])(?:~[\\/]|\/(?=[\w.@-]+\/)|[A-Za-z]:\\)[^\s<>"'`()[\]{}]*\w/g;
// picking rows of a reply's table or numbered list: a row's short name for the message, "#9 Snowflake (Developer Platform Intern)".
// cells are the row's cell texts; n is its position (1-based), used when the first cell isn't a number. About 60 characters at most
export function rowLabel(cells, n) {
  const clean = c => String(c ?? '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]+/g, '').replace(/\s+/g, ' ').trim();
  const cut = (s, max) => s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
  let list = cells.map(clean);
  const num = /^#?(\d+)\.?$/.exec(list[0] ?? '');
  if (num) list = list.slice(1);
  const [a, b] = list.filter(c => c && !/^[-–—]$/.test(c));
  let out = `#${num ? num[1] : n}`;
  if (a) out += ` ${cut(a, 40)}`;
  if (b && 60 - out.length - 3 >= 8) out += ` (${cut(b, 60 - out.length - 3)})`;
  return out;
}
// the line one of the pick bar's buttons adds to the box: "Done: #9 Snowflake (…), #13 Stripe (…)"; Ask leaves room for the question
export const pickedLine = (verb, labels) => verb === 'Ask' ? `About ${labels.join(', ')}: ` : `${verb}: ${labels.join(', ')}`;
// the file viewer's comments: a selected passage as one line of at most 300 characters
export const commentQuote = s => { const q = String(s ?? '').replace(/\s+/g, ' ').trim(); return q.length > 300 ? `${q.slice(0, 299).trimEnd()}…` : q; };
// ...and the list ({ quote, note } or { page, note }) as the message the agent gets ('' for none)
export const commentsText = (file, list) => !list?.length ? '' : [`Comments on ${file}:`, ...list.map((c, i) =>
  `${i + 1}. ${c.page ? `Page ${c.page}: ${c.note.trim()}` : `> "${commentQuote(c.quote)}"\n   ${c.note.trim()}`}`)].join('\n');
// "Report a problem with this screen": an empty first line for the owner, then the facts an agent needs to open the same screen (no thread contents, no storage but the theme id)
export function reportText({ hash, theme, dark, auto, w, h, dpr, wide, standalone, ua, version, machine, errors = [] }) {
  const errs = errors.slice(-5).map(e => { const l = String(e).replace(/\s+/g, ' ').trim(); return l.length > 200 ? `${l.slice(0, 199)}…` : l; });
  return ['', '---', `Screen: ${hash || '#/'}`, `Theme: ${theme} (${dark ? 'dark' : 'light'}${auto ? ', following the device' : ''})`,
    `Window: ${w}x${h}, device pixel ratio ${dpr}, ${wide ? 'desktop' : 'phone'} layout`, `Installed app: ${standalone ? 'yes' : 'no'}`, `Browser: ${ua}`,
    `App version: ${version || 'unknown'}`, `Machine serving the app: ${machine}`, `Recent errors:${errs.length ? `\n${errs.map(e => `- ${e}`).join('\n')}` : ' none'}`,
    'Reproduce it first: open this screen with agent-browser at this window size and theme, take a screenshot, find the cause, fix it, take the same screenshot again and attach both with attach_file.', '---'].join('\n');
}
// Settings > Theme: the themes this device lists. Hidden ones drop out, except 'dark' (the fallback) and any theme in use (keep)
export const visibleThemes = (keys, hidden, keep = []) => keys.filter(k => k === 'dark' || keep.includes(k) || !(Array.isArray(hidden) && hidden.includes(k)));
