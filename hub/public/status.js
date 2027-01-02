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
// The first load of a live stream (a thread's, a machine's threads). The hub starts it with { type: 'ready' }; everything so far is then
// fetched by itself, so it comes gzipped. Events that arrive meanwhile wait, and only those with a higher revision than the fetched copy
// are shown after it. A hub on older code sends everything as the first event instead, and that is shown as it is.
export function firstLoad(fetchAll, show, failed) {
  let held = null, stop;
  const cancel = () => { stop?.abort(); held = null; }; // the screen or the connection is gone: its answer no longer counts
  return { cancel, async event(ev) {
    if (ev.type !== 'ready') {
      if (ev.type === 'snapshot' || ev.threads) cancel(); // everything by itself: nothing to wait for
      return held ? void held.push(ev) : show(ev);
    }
    cancel();
    const mine = held = []; stop = new AbortController();
    let all;
    try { all = await fetchAll(stop.signal); } catch (e) { if (held === mine) { held = null; failed(e); } return; }
    if (held !== mine) return;
    held = null;
    show(all);
    for (const e of mine) if (e.rev > all.rev) held ? held.push(e) : show(e); // held again: one of them asked for a fresh copy
  } };
}
export const STATE_WORD = { run: 'Working', ask: 'Needs you', failed: 'Failed', stopped: 'Stopped', done: 'Done', idle: 'Idle' };
// the draft "Ask about this thread" types into a new thread, so the agent knows which thread, where, and where its record lives
export const askAboutThread = (t, machine) => `About Hub thread "${t.title}" (id ${t.id}, on ${machine}; its record is ~/.claude/hub/threads/${t.id}.json, status ${STATE_WORD[stateOf(t)].toLowerCase()}, last account ${providerOf(t) ?? 'none'}): `;
// a repo's /api/sync state → the Projects row's line ('' when everything is on GitHub); warn: some work exists only on this machine
// st.generated (code-map files, missing from an older hub) is left out on purpose: a rebuilt map isn't the owner's work
export function syncLine({ changed = 0, ahead = 0, behind = 0, upstream = null, noRemote = false, saved = false, first = null } = {}) {
  const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
  if (noRemote) return { text: changed ? `${n(changed, 'file')} not committed, local only` : 'saved on this PC, not on GitHub', warn: true }; // its upstream can only be another local branch
  const text = [changed && `${n(changed, 'file')} not committed`, ahead && `${n(ahead, 'commit')} not pushed`, behind && `behind by ${behind}`, !upstream && !saved && (first ? `branch ${first} not pushed` : 'local only')].filter(Boolean).join(', ');
  return { text, warn: !!(changed || ahead || !(upstream || saved)) }; // saved: no upstream, yet every commit is on GitHub
}
// why a push failed (hub/cli.mjs's line in ~/.claude/hub/failed) in one plain sentence; a line it doesn't know is shown as it is
const PUSH_WHY = [
  [/^pull conflicts with remote/, 'GitHub has different changes to the same lines, so the two versions need combining.'],
  [/^couldn't reach GitHub/, 'GitHub couldn’t be reached.'],
  [/^push rejected/, 'GitHub refused the push.'],
  [/^a different (.*) is already on GitHub/, 'GitHub already has a different branch called $1. Your work is saved on this machine.'],
  [/^secret-looking file would be committed \((.*)\)/, 'Held back because a file looks like it holds a password or key: $1.'],
  [/^commit failed/, 'The changes couldn’t be saved as a commit, maybe because a check in the project stopped it.'],
  [/^mid-(?:rebase|merge)/, 'An earlier attempt to combine changes was left half finished.'],
];
export function pushWhy(error) {
  const hit = PUSH_WHY.find(([re]) => re.test(error ?? ''));
  return hit ? hit[1].replace('$1', () => hit[0].exec(error)[1]) : error ?? '';
}
// a night's key → 'Dec 22'
export const nightDay = key => new Date(`${key.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
// which evenings a repeating night task runs on: 0 (Sunday) to 6; none saved means every night
export const WEEK = [1, 2, 3, 4, 5, 6, 0], DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// an account's name from its id alone, for one that isn't on the machine (any more)
export const accountName = id => id === 'codex' ? 'Codex' : /^codex-/.test(id) ? `Codex ${id.charAt(6).toUpperCase()}${id.slice(7)}` : `Claude ${id}`;
export const dueOn = (days, evening) => !days?.length || days.includes(evening);
export const nightsText = days => !days?.length || days.length === 7 ? 'Every night' : days.length === 1 ? `${DAY_NAMES[days[0]]}s` : WEEK.filter(d => days.includes(d)).map(d => DAY_NAMES[d].slice(0, 3)).join(', ');
// 'Saturday night', or null when it runs on this evening
export const nextNight = (days, evening) => dueOn(days, evening) ? null : `${DAY_NAMES[[1, 2, 3, 4, 5, 6].map(n => (evening + n) % 7).find(d => days.includes(d))]} night`;
// a step stopped by the time limit that still wrote its ending: run.json has status 'failed' and ranOut
export const RAN_OUT = 'Ran out of time: finished part of it';
// steps nobody should merge without looking: why, or null
export const stepsOff = steps => steps.some(s => s.commit?.error) ? 'a step’s changes couldn’t all be saved' : steps.some(s => s.commit?.integrity?.length) ? 'a step may have weakened the tests' : null;
// The morning report's 'Merge now': may this night be merged without an agent looking at it? r: the run with its merge check as things
// stand now; drop: step ids switched off with Keep; hub: the hub repo's path, the only one whose merged result is tested.
// → { ok: true, repos: [{ repo, commits, tests }] } (tests: how many passed, null when none were run) or { ok: false, why } (why null: nothing to merge, so nothing to say)
export function mergeReady(r, drop, hub) {
  const off = why => ({ ok: false, why }), n = (k, one, many) => `${k} ${k === 1 ? one : many}`, name = p => p.split(/[\\/]/).pop();
  if (r?.status !== 'reported') return off('the night hasn’t ended');
  if (r.mergeRun && !r.mergeRun.endedAt) return off('it is already merging');
  const checks = Object.entries(r.mergeCheck ?? {}), steps = r.steps ?? [];
  if (!checks.length) return off(null);
  const out = steps.filter(s => s.commit?.commits > 0 && (drop ?? []).includes(s.id)).length;
  if (out) return off(`${n(out, 'step is', 'steps are')} switched off`);
  const flagged = stepsOff(steps), old = Object.values(r.included ?? {}).find(x => x.off && !x.merged);
  if (flagged) return off(flagged);
  if (old) return off(`in the night of ${nightDay(old.key)}, ${old.off}`);
  for (const [repo, c] of checks) {
    if (c.uncommitted?.length) return off(`${n(c.uncommitted.length, 'file was', 'files were')} never committed`);
    if (c.state === 'conflict') return off(`${name(repo)} clashes with main`);
    if (c.state !== 'clean' && c.state !== 'none') return off(`${name(repo)} couldn’t be checked`);
    if (repo !== hub || c.state !== 'clean') continue;
    const t = c.tests;
    if (!t) return off('the tests weren’t run');
    if (t.running) return off('the tests haven’t finished');
    if (t.error) return off('the tests didn’t finish');
    if (t.fail) return off(n(t.fail, 'test fails', 'tests fail'));
    if (t.old) return off('something changed since the tests ran');
    if (!t.pass) return off('no test passed');
  }
  const repos = checks.filter(([, c]) => c.state === 'clean').map(([repo, c]) => ({ repo, commits: c.commits ?? 0, tests: repo === hub ? c.tests.pass : null }));
  return repos.length ? { ok: true, repos } : off(null);
}
// one repo's line while Merge now works and after it (run.json mergeRun.repos): { text, warn }
export function mergeResult(x) {
  const n = `${x.commits} commit${x.commits === 1 ? '' : 's'}`, end = s => /[.!?]$/.test(s) ? s : `${s}.`;
  if (x.state === 'failed') return { text: `Not merged. ${end(x.why)}`, warn: true };
  if (x.state !== 'done') return { text: { saving: 'Saving the changes already there…', merging: `Merging ${n}…`, pushing: `Merged ${n}, pushing…` }[x.state] ?? 'Waiting its turn…', warn: false };
  const text = x.pushed ? `Merged ${n} and pushed` : x.pushed === null ? `Merged ${n}. The hub doesn’t push this project` : `Merged ${n}, but not pushed. ${end(x.why)}`;
  return { text: x.kept ? `${text.replace(/\.$/, '')}. The night’s copy stayed: ${end(x.kept)}` : text, warn: x.pushed === false || !!x.kept };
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
// 'Practise first' on a Coming up row that names a coding test, and what it types (Auto reads it as LeetCode)
export const isCodingTest = text => /\b(coding (test|assessment)|online assessment|hackerrank|codesignal|codility|coderpad)/i.test(text ?? '');
export const practiseText = action => `LeetCode mock test, like the real one: ${action.trim().replace(/[.!?]+$/, '')}. Ask me how long it is if you don't know, then start.`;
// a Coming up line that asks to apply for a job or internship: the far-off ones share one closed row, so in doubt it says no and the line stays in sight.
// 'apply to X' counts for a name (a capital) or a job word; 'apply for …' and a bare 'and apply' only with a job word
const JOB_WORD = /\b(intern(ship)?s?|jobs?|summer stay|traineeships?|trainee|apprenticeships?|graduate (programme|program|role|scheme)|new[- ]grad|working student)\b/i;
const NOT_A_JOB = /\b(visas?|permits?|passports?|licen[cs]es?|loans?|grants?|scholarships?|fellowships?|aid|housing|dorms?|flats?|apartments?|cards?|refunds?|insurance|universit(y|ies)|college|masters?|master['’]s|phd|courses?|school|exchange|conferences?|hackathons?|council|committee|clubs?)\b/i;
const OTHER_TASK = /^(optional: )?(cancel|check|confirm|make sure|renew|register|log ?in|sign)\b|\b(interviews?|second form|register for|(not|never|\w+n['’]t) apply)\b/i;
const APPLY = /^(.*?)\bapply\b(?: (?:first|early|soon|now|today|online))?(?: (to|for) ([^;,.]+)|(?=[;,.!]|$| (?:if|before|by|once|when|through|early|soon|now|today|online)\b))/is;
// 'they interview as applications arrive', 'interviews are rolling': how the company works, not an interview to do. Any other wording still counts as one
const INTERVIEW_REMARK = new RegExp([String.raw`\b(they( (already|also|often|only|usually|may|will|start|hold|run|do))? interviews?|(who|which|it) interviews)\b(?! (you|me|us)\b)`,
  String.raw`\binterviews (as applications|are rolling|on a rolling)\b`,
  String.raw`([;:,.(–—]\s*|\b(as|because|since|while|before|once|when|and|with) )(rolling interviews|interviews (are|have|start|begin|open|close|run|happen|take place))\b`].join('|'), 'gi');
export function isJobLine(text) {
  const s = String(text ?? '').trim(), m = APPLY.exec(s);
  const task = m?.[2] && /^(optional: )?$/i.test(m[1]) ? s.replace(INTERVIEW_REMARK, ' ') : s; // only a line that starts with 'apply to' or 'apply for'
  if (!m || isCodingTest(s) || OTHER_TASK.test(task)) return false;
  const what = m[3] ?? m[1]; // what he applies to; for a bare 'apply', the words before it
  return !NOT_A_JOB.test(what) && (JOB_WORD.test(what) || m[2]?.toLowerCase() === 'to' && /^(the )?[A-Z0-9]/.test(what));
}
export const daysUntil = (due, today) => Math.round((Date.parse(due) - Date.parse(today)) / 86_400_000);
export const isFarJob = (x, today) => daysUntil(x.due, today) > 2 && isJobLine(x.action); // the first reminder comes 2 days before
export const isPast = (x, today) => daysUntil(x.due, today) < 0 && !x.command; // the hub's own sign-in lines (command) can still be done
// Coming up in parts. ahead: the list with 'N more' open, shown: what is in sight without it (3 lines, or all due today and tomorrow).
// An overdue line never takes one of those places. past (latest first) and jobs each share a closed row, from 2 and 4 up
export function splitComing(list, today) {
  const sorted = [...list].sort((a, b) => a.due.localeCompare(b.due)), days = x => daysUntil(x.due, today), late = x => isPast(x, today);
  let jobs = sorted.filter(x => isFarJob(x, today)), past = sorted.filter(late).sort((a, b) => b.due.localeCompare(a.due));
  if (jobs.length < 4) jobs = [];
  if (past.length < 2) past = [];
  const rest = sorted.filter(x => !jobs.includes(x) && !past.includes(x)), soon = rest.filter(x => days(x) < 2 && !late(x));
  const ahead = [...soon, ...rest.filter(late), ...rest.filter(x => days(x) > 1)];
  let places = Math.max(3, soon.filter(x => days(x) >= 0).length);
  return { ahead, shown: ahead.filter(x => days(x) < 0 || places-- > 0), past, jobs };
}
// 'Prepare answers' on such a line: what it types. The address has its own line, so nothing sticks to it. 'job application' is there for Auto:
// it is what a project's topic words look for (lib.mjs matchProject), as a third of these lines name no project
export function answersText(action, link) {
  const url = webLink(link)?.href;
  return `Prepare my answers for this job application: ${action.trim()}${url ? `\nThe posting: ${url}` : ''}

${url ? 'Open' : 'Find'} the posting and its form, and list every question in order, with any length limit. If I named several jobs, start with the first one still open and name the others.

Write each answer ready to paste, each piece alone in its own quote. Put the simple fields (name, email, school) in one short list at the top. Use only facts from this project's profile, resume and saved answers, and follow its own rules for answers. Say which facts are missing and never guess one: no invented club, date, skill or work-permission answer.

If the form needs an account or a security check, say so, don't work around it, and ask me for screenshots of the questions. Never create an account, fill in the form or send it.

Save the answers in a file in this project, so I can reuse them.`;
}
// a link to a job posting: an application site or an employer's careers pages, by address only (tapping one in a thread offers 'did you apply?').
// go.vansh.nyc is the short link the internship lists use. GitHub and documentation have jobs of their own (CI, cron), so never those
const JOB_HOST = /careers\.|(^|[.-])(career|jobs?|greenhouse|lever|ashbyhq|myworkday(jobs|site)|smartrecruiters|icims|workable|ultipro|avature|taleo|applytojob|joinhandshake|pinpointhq|lifeattiktok)\.|\.jobs$|^go\.vansh\.nyc$|^higher\.gs\.com$/;
const JOB_PATH = /\/jobs?(\/|$)|\/positions?\/\d|(^|[/_-])(careers?|internships?|interns?|vacanc(y|ies))([/_-]|$)/, NOT_JOB = /(^|\.)(github|leetcode|neetcode)\.(com|io)$|^(docs?|developers?|learn)\./;
export function looksLikeJob(url) {
  let u; try { u = new URL(url); } catch { return false; }
  const at = u.pathname.toLowerCase();
  return /^https?:$/.test(u.protocol) && !NOT_JOB.test(u.hostname) && !/\/docs?\//.test(at) && (JOB_HOST.test(u.hostname) || JOB_PATH.test(at) || u.searchParams.has('gh_jid'));
}
// the address of a to-do line's Open button, or null: http or https, no name or password in it, no spaces, up to 2,000 characters
export function webLink(s) {
  let u; try { u = new URL(s); } catch { return null; }
  return /^https?:$/.test(u.protocol) && !u.username && !u.password && !/\s/.test(s) && u.href.length <= 2000 ? u : null;
}
// 'I applied' on such a line: its words and link, without a second 'Apply to'
export const appliedText = (action, link) => `I applied to ${action.trim().replace(/^apply to /i, '')} ${link}`;
// what to call that posting: the link's text; for a bare "Apply" in a table row, the row's other cells; '' for a pasted address (its own name)
export function jobName(text, cells = []) {
  const s = commentQuote(text);
  if (/^https?:|^www\./i.test(s)) return '';
  if (!/^(apply|link|open|here|view|posting|job)( (now|here|link|posting|job))?\W*$/i.test(s)) return s;
  return rowLabel(cells.filter(c => commentQuote(c) !== s), 0).replace(/^#\d+ ?/, '');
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
// ...and of a file, where numbering can restart in every table: an ID cell (APP-1203) names the row instead of its number, and rows that
// still share a name get their heading, then a count. rows: [{ cells, n, under }]; one label each, all different (marks are kept by label)
export function fileLabels(rows) {
  const ID = /^[a-z]+-\d+$/i, bare = c => String(c ?? '').replace(/[*_`]+/g, '').trim();
  const labels = rows.map(({ cells, n }) => {
    const at = cells.findIndex(c => ID.test(bare(c)));
    if (at < 0) return rowLabel(cells, n);
    const rest = cells.filter((_, i) => i !== at && !(i === 0 && /^#?\d+\.?$/.test(bare(cells[0]))));
    return rowLabel(['0', ...rest], n).replace('#0', bare(cells[at]));
  });
  const twice = list => { const seen = new Set(), dup = new Set(); for (const l of list) seen.has(l) ? dup.add(l) : seen.add(l); return dup; };
  const dup = twice(labels), named = labels.map((l, i) => dup.has(l) && rows[i].under ? `${l}, under “${commentQuote(rows[i].under)}”` : l);
  const again = twice(named), count = {};
  return named.map(l => again.has(l) && (count[l] = (count[l] ?? 0) + 1) > 1 ? `${l}, number ${count[l]}` : l);
}
// a tap on Done, Later, Skip or Closed with these rows selected: marks ({ label: verb }) after it. All of them marked so already: cleared
export function markRows(marks, labels, verb) {
  const clear = labels.every(l => marks[l] === verb), out = { ...marks };
  for (const l of labels) if (clear) delete out[l]; else out[l] = verb;
  return out;
}
const MARKS = ['Done', 'Later', 'Skip', 'Closed'];
const nOf = (n, w) => `${n} ${n === 1 ? w : `${w}s`}`;
// the tray's count and its button
export function trayWords(marks, comments) {
  const v = Object.values(marks);
  if (!v.length) return { count: nOf(comments, 'comment'), send: 'Send comments' };
  return { count: MARKS.map(m => [v.filter(x => x === m).length, m.toLowerCase()]).filter(([n]) => n).map(x => x.join(' ')).join(', '),
    send: `Send ${nOf(v.length, 'mark')}${comments ? ` and ${nOf(comments, 'comment')}` : ''}` };
}
// marks and comments as the one message the agent gets: a line per marked row, Done first. links: a job row's label → its link, said after it
export function markedText(file, marks, comments, links = {}) {
  const lines = MARKS.flatMap(m => Object.keys(marks).filter(l => marks[l] === m).map(l => pickedLine(m, [links[l] ? `${l} ${links[l]}` : l])));
  return [lines.length ? [`Rows I marked in ${file}:`, ...lines].join('\n') : '', commentsText(file, comments)].filter(Boolean).join('\n\n');
}
// 'Go through these': the rows ({ label, links }) with a job link, no tag yet, and nothing final about any of their links on the project's list
export const jobsLeft = (rows, marks, says) => rows.filter(r => r.links.length && !marks[r.label] && !r.links.some(u => /^(applied|rejected|closed)\b/i.test(says(u) ?? '')));
// what it says when he stops: "7 applied, 2 closed, 3 left"
export function jobsSaid(rows, marks, left) {
  const n = m => rows.filter(r => r.links.length && marks[r.label] === m).length;
  return [[n('Done'), 'applied'], [n('Closed'), 'closed'], [n('Skip'), 'skipped'], [n('Later'), 'later'], [left, 'left']].filter(([x]) => x).map(x => x.join(' ')).join(', ');
}
// the labels he is going through and where he is, without the rows that are gone
export const stillThere = ({ list, at }, keep) => ({ list: list.filter(keep), at: list.slice(0, at).filter(keep).length });
// the project a file belongs to: the one it was opened for (the morning report passes its step's repo), else the innermost one holding it
export const fileProject = (projects, file, repo) => (repo && projects.find(p => p.path === repo)) ||
  projects.filter(p => file.startsWith(p.path + (p.path.includes('\\') ? '\\' : '/'))).sort((a, b) => b.path.length - a.path.length)[0];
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
// Coming up: a due date (YYYY-MM-DD) as 'Dec 29', with the year once it is far enough off to be mistaken for this one
export const dueDay = (due, today) => new Date(`${due}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC',
  ...(Math.abs(Date.parse(due) - Date.parse(today)) > 300 * 86_400_000 && { year: 'numeric' }) });
// every theme: key → [name, one line about it]. How to add one is at the settings part of app.js
export const THEMES = { dark: ['Default dark', 'Graphite, the original'], light: ['Default light', 'White panels on soft grey'], aero: ['Aero', 'Glossy glass over sky and bubbles'],
  dorfic: ['DORFic', 'Orange glass and chrome, future-industrial'],
  'dorfic-dark': ['DORFic dark', 'Smoked glass and orange light, the same world at night'],
  sumi: ['Sumi', 'Ink on warm paper, signed with a vermilion seal'],
  'sumi-dark': ['Sumi dark', 'Pale ink on sumi-black paper, the seal under a moon'],
  orrery: ['Orrery', 'A tilted solar system in fine lines, one planet circling a small sun'],
  riso: ['Riso', 'Blue and fluoro-pink ink on cream paper, a little off register'],
  'riso-dark': ['Riso dark', 'Cream and fluoro-pink ink on navy stock, the same print at night'],
  kintsugi: ['Kintsugi', 'Broken porcelain mended with seams of gold'],
  'kintsugi-dark': ['Kintsugi dark', 'The same repair on deep cobalt glaze'],
  borealis: ['Borealis', 'Northern lights drifting over a snowfield at night'],
  'borealis-day': ['Borealis day', 'The same snowfield at midday, pale sky and a soft aurora'],
  doodle: ['Doodle', 'Hand-drawn and always moving, like an animated pencil cursor'],
  'doodle-dark': ['Doodle dark', 'The same sketchbook in chalk on charcoal'],
  banknote: ['Banknote', 'Fine engraved rosettes in green and rose ink on mint paper'],
  'banknote-dark': ['Banknote dark', 'The same note under a UV lamp, its inks and fibres glowing'],
  vitrail: ['Vitrail', 'A stained-glass window throwing its colours across a pale wall'],
  'vitrail-dark': ['Vitrail dark', 'The same window after dark, lit from behind'],
  metro: ['Metro', 'A transit map with running trains, every section its own line'],
  'metro-dark': ['Metro dark', 'The same network on the night map'],
  koi: ['Koi', 'A garden pond, two koi circling under the lily pads'],
  'koi-dark': ['Koi dark', 'The same pond by moonlight'],
  calibre: ['Calibre', 'The inside of a mechanical watch, its gold wheels turning'],
  'calibre-dark': ['Calibre dark', 'The same watch in blackened steel and rose gold'],
  jacquard: ['Jacquard', 'A silk loom at work, the pattern growing thread by thread'],
  'jacquard-dark': ['Jacquard dark', 'The same loom at night, bright silk on aubergine'],
  papercut: ['Papercut', 'A hole cut through sheets of coloured paper, down to a paper sun'],
  'papercut-dark': ['Papercut dark', 'The same sheets turned over, night on top and light at the bottom'],
  contour: ['Contour', 'Fine topographic lines on pale limestone'],
  'contour-dark': ['Contour dark', 'The same relief map on charcoal'],
  fresnel: ['Fresnel', 'Etched lighthouse glass on pale steel'],
  'fresnel-dark': ['Fresnel dark', 'An amber lens on dark steel'] };
// one line of the night lists, whatever its case, spacing or end punctuation. An answer ({ action, also, repo }) and a line are
// the same when they share a wording and don't name two different repos
export const plainLine = s => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').replace(/[\s.!;,]+$/, '').trim();
const wordings = x => [x.action, ...(x.also ?? [])].map(plainLine);
export function sameLine(a, b) {
  if (a.repo && b.repo && a.repo !== b.repo) return false;
  const have = wordings(a);
  return wordings(b).some(w => have.includes(w));
}
// the order 'Sort them' goes through Loose ends: never kept first, then the one kept longest ago; among the rest the one no night has raised for longest
export const sortOrder = list => [...list].sort((a, b) => (a.keptAt ?? 0) - (b.keptAt ?? 0) || a.last.localeCompare(b.last) || a.first.localeCompare(b.first));
// does a plain yes or no settle this For you line? Only then does it get Yes and No buttons, so a doubt means no
const ASKS = /^(?:decide whether to|decide if you want|say if i should|say whether i should)\s/i;
const FACT = /\b(?:which|what|when|who|whose|whom|where|why|how)\b|\b(?:did|do|have|had|are|were|can|could|will) you\b|^(?:did|does|do|has|have|had|is|are|was|were)\b/i;
export function yesNo(action) {
  const text = String(action ?? '').replace(/`[^`]*`|https?:\/\/\S*[^\s?.,;:)]/g, 'x').trim();
  if (/\bor\b/i.test(text) || (text.match(/\bwhether\b/gi) ?? []).length > 1 || /[?].*[?]/s.test(text)) return false; // a choice, or two questions
  if (ASKS.test(text)) return !/\band (?:which|what|when|who|where|how|if)\b/i.test(text);
  if (!text.endsWith('?')) return false;
  const asked = text.split(/[.!:;]\s+/).at(-1).replace(/^(?:do you want|is it (?:ok|okay|fine|all right))\b/i, ''); // the question itself, without what leads up to it
  return !FACT.test(asked);
}
// a drawn quote as the plain text to paste into a form: an empty line between paragraphs, '- ' before list items, a link's address after its
// text unless the text is that address, no Markdown marks. It only reads the elements
const BLOCKS = /^(?:P|DIV|UL|OL|PRE|H[1-6]|BLOCKQUOTE|TABLE|HR|DETAILS|SUMMARY)$/;
const address = s => { try { s = decodeURI(s); } catch {} return s.trim().replace(/^(?:https?:\/\/|mailto:|tel:)/i, '').replace(/\/$/, '').toLowerCase(); };
function inlineText(n) {
  if (n.nodeType === 3) return n.data.replace(/[ \t\r\n\f]+/g, ' ');
  if (n.nodeName === 'BR') return '\n';
  const text = [...n.childNodes].map(inlineText).join(''), href = n.nodeName === 'A' && n.getAttribute('href');
  if (!href) return text;
  const to = href.replace(/^(?:mailto|tel):/i, '');
  return !text.trim() ? to : address(text) === address(href) ? text : `${text} (${to})`;
}
function blockTexts(el) {
  const out = []; let line = '';
  const flush = () => { const s = line.replace(/ {2,}/g, ' ').replace(/ *\n */g, '\n').trim(); if (s) out.push(s); line = ''; };
  for (const n of el.childNodes) {
    if (!BLOCKS.test(n.nodeName)) { line += inlineText(n); continue; }
    flush();
    if (n.nodeName === 'PRE') out.push(n.textContent.replace(/\n+$/, ''));
    else if (n.nodeName === 'TABLE') out.push([...n.rows].map(r => [...r.cells].map(c => blockTexts(c).join(' ')).join('\t')).join('\n'));
    else if (/^[UO]L$/.test(n.nodeName)) out.push([...n.children].map(li => `- ${blockTexts(li).join('\n').replace(/\n/g, '\n  ')}`).join('\n'));
    else out.push(...blockTexts(n));
  }
  flush();
  return out;
}
export const quoteText = el => blockTexts(el).join('\n\n');
// raw HTML in Markdown: formatting tags stay, anything else in <angle brackets> is a word the writer meant ("in <project>"), so it
// shows as text; the sanitizer would drop it without a trace. Not a sanitizer itself: its result still goes through one
const FORMAT_TAG = /^(a|abbr|b|big|blockquote|br|center|cite|code|dd|del|details|div|dl|dt|em|figcaption|figure|font|h[1-6]|hr|i|img|ins|kbd|li|mark|ol|p|picture|pre|q|s|samp|small|source|span|strike|strong|sub|summary|sup|table|tbody|td|tfoot|th|thead|tr|u|ul|video|wbr)$/i;
export const placeholders = html => html.replace(/<\/?([a-z][\w-]*)[^<>]*>/gi, (tag, name) => FORMAT_TAG.test(name) ? tag : tag.replace('<', '&lt;').replace('>', '&gt;'));
// its length as people count it: an emoji is one character, and a lone dash isn't a word
export const textSize = s => ({ words: s.match(/\S*[\p{L}\p{N}]\S*/gu)?.length ?? 0, chars: [...new Intl.Segmenter().segment(s)].length });
// pinned threads: this browser's list of thread ids, first pinned first. pinIds reads what it saved (anything odd is dropped)
export const PIN_MAX = 8;
export function pinIds(raw) {
  try { return [...new Set(JSON.parse(raw).filter(x => x && typeof x === 'string'))].slice(0, PIN_MAX); } catch { return []; }
}
// the list after a tap on Pin or Unpin. Full: the oldest pin with no thread in known (the ids listed now) gives up its place; null: none can
export function pinToggle(pins, id, known) {
  if (pins.includes(id)) return pins.filter(p => p !== id);
  if (pins.length < PIN_MAX) return [...pins, id];
  const gone = pins.find(p => !known.has(p));
  return gone ? [...pins.filter(p => p !== gone), id] : null;
}
// what 'What you use' counts: every id the app may send (app.js used(), server.mjs /api/used), with its label. Nothing outside this list is ever stored
export const FEATURES = {
  machines: 'Machines screen', threads: 'Threads screen', projects: 'Projects screen', accounts: 'Accounts screen', night: 'Night screen', files: 'Files screen', settings: 'Settings screen', learn: 'Learning screen', 'learn-review': 'Flashcard review',
  memory: 'What the hub remembers', thread: 'Opening a thread', file: 'Opening a file',
  'new-thread': 'Starting a new thread', search: 'Search threads', history: 'Threads by History', dictation: 'Dictation', shortcut: 'Shortcuts', 'quick-actions': 'Quick actions in the / menu',
  'follow-up': 'Quick follow-ups under a reply', fork: 'Fork thread', 'ask-thread': 'Ask about this thread', tonight: 'Do it tonight', 'save-notes': 'Save as notes', 'until-done': 'Until it’s done', 'agent-notes': 'Notes for the agent',
  'pick-rows': 'Pick rows', 'copy-draft': 'Copy a drafted answer', 'job-link': 'Did you apply?', 'go-through': 'Go through these', star: 'Star a file', comment: 'Comments on a document', pdf: 'PDF button', 'file-search': 'Find a file',
  'report-problem': 'Report a problem', 'do-it': 'Do it', practise: 'Practise first', 'prepare-answers': 'Prepare answers', 'not-now': 'Not now', 'yes-no': 'Yes or No on a question', 'sort-them': 'Sort them', 'review-merge': 'Review and merge', 'review-auto': 'Review, then merge', 'merge-now': 'Merge now', 'try-it': 'Try it', 'coming-tick': 'Tick in Coming up', 'jobs-row': 'Job applications row in Coming up', 'line-applied': 'I applied on a to-do line',
  ...Object.fromEntries(Object.entries(THEMES).map(([k, [name]]) => [`theme:${k}`, `${name} theme`])),
};
// a night step's result as one plain sentence, from its summary: the first real sentence, without headings, labels, tables,
// rules, code or Markdown marks. '' when nothing fits. It is model text: show it as text, or through esc()
const LINE_MAX = 160;
const plainText = s => s.split(/(`[^`]+`)/).map(x => /^`.+`$/.test(x) ? x.slice(1, -1) : x.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/\*\*|__(?=\S)|(?<=\S)__|~~/g, '').replace(/(?<![\w*])[*_](?=\S)|(?<=\S)[*_](?![\w*])/g, '')).join('').replace(/\s+/g, ' ').trim();
// 'What I did: …' starts with a label, and 'I fixed it.' alone says nothing when more follows
const LEAD = /^(?:What (?:I|it|we|this|changed|is)\b[\w’' ]{0,25}|Results?|Summary|Outcome|In short|TL;DR)[:.]\s+(?=\S)/i;
const HOLLOW = /^(?:Done|Fixed|Finished|I(?:['’]ve)? (?:built|fixed|finished|checked|did) (?:it|this|everything)\b[^,:;]{0,30})[.!]\s+(?=\S)/;
export function stepLine(summary) {
  const block = /^\s*(#{1,6}\s|([-*_])(\s*\2){2,}\s*$|=+\s*$|\||```|~~~)/, item = /^\s*(>|[-*+]\s|\d+[.)]\s)\s*(\[[ x]\]\s)?/i;
  const lines = String(summary ?? '').replace(/^[^\n]{0,80}\n+Detail: ([^\n]*?)(?:: E[A-Z]{2,}: .*)?$/m, '$1') // Claude's own error: the reason is after 'Detail:'
    .replace(/^\s*(```|~~~)[\s\S]*?(^\s*\1.*$|(?![\s\S]))/gm, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim() || block.test(lines[i]) || /^\s*(?=.*[-=])[-=|: ]{2,}$/.test(lines[i + 1] ?? '')) continue;
    const listed = item.test(lines[i]);
    let raw = lines[i].replace(item, '');
    const bold = /^\s*(\*\*|__)[^*]+\1:?\s*$/.test(raw);
    // a label on its own line: 'What I did', '**What changed**', 'Changes:'
    if (/:\W*$/.test(raw) && raw.split(/\s+/).length <= 6 || !/[.!?…]\W*$/.test(raw) && !listed && raw.trim().split(/\s+/).length <= (bold ? 10 : 4)) continue;
    while (lines[i + 1]?.trim() && !block.test(lines[i + 1]) && !item.test(lines[i + 1])) raw += ` ${lines[++i].trim()}`; // a wrapped paragraph
    const said = plainText(raw), led = said.replace(LEAD, ''), text = (led === said ? said : led[0].toUpperCase() + led.slice(1)).replace(HOLLOW, '');
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    // a sentence ends at . ! ? before a space and no small letter, so 5.6, app.js and 'e.g. this' stay whole
    const one = /^.*?(?<!\b(?:e\.g|i\.e|vs|etc|No|approx|Dr|Mr|Ms|Mrs|St))[.!?…]+["'”’)\]]*(?=\s+(?!\p{Ll})|$)/u.exec(text)?.[0] ?? text;
    if (one.length <= LINE_MAX) return one;
    const cut = one.slice(0, LINE_MAX), at = cut.lastIndexOf(' ');
    return `${(at > LINE_MAX / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.(–-]+$/, '')}…`;
  }
  return '';
}
