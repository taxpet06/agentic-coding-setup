// Puts config.portable.toml's tables into Codex's config.toml, each once. bootstrap.sh runs it before the GSD installer
// (`repair`: take out doubled copies, which GSD and Codex both refuse, and move this setup's old default model to the new one) and after it (`append`: also add the tables that are missing).
// It goes by the table headers, not a marker comment: GSD rewrites the file and drops comments.
// Exit 1: a portable table is still there twice because its copies differ, and only the owner can say which one is right.
import fs from 'node:fs';
import path from 'node:path';

const [, , mode, file] = process.argv;
if (!['repair', 'append'].includes(mode) || !file) { console.error('usage: config-merge.mjs repair|append <config.toml>'); process.exit(2); }

// [a."b-c"] and [ a.b-c ] are the same table
const nameOf = header => JSON.stringify([...header.matchAll(/"([^"]*)"|'([^']*)'|([\w-]+)/g)].map(m => m[1] ?? m[2] ?? m[3]));
// text → its lines, and its tables: { name, header, at (line), body (lines holding settings, not blanks or comments) }. A [line] inside a
// multi-line string or list is no header. shortcut: \""" inside a multi-line string ends it early; handle it if one ever turns up
function parse(text) {
  const lines = text.split('\n'), tables = [];
  let open = '', depth = 0;
  lines.forEach((line, at) => {
    const header = !open && !depth && line.trimEnd().match(/^\s*\[((?:"(?:\\.|[^"\\])*"|'[^']*'|[^[\]"'])+)\]\s*(#.*)?$/)?.[1];
    if (header) return tables.push({ name: nameOf(header), header, at, body: [] });
    if (!open && !depth && /^\s*\[\[/.test(line)) return tables.push({ name: null, at, body: [] }); // [[list of tables]]: only ends the one before
    if (open || depth || /^\s*[^\s#]/.test(line)) tables.at(-1)?.body.push(at);
    for (let rest = line; rest;) {
      if (open) { const end = rest.indexOf(open); if (end < 0) break; rest = rest.slice(end + 3); open = ''; continue; }
      const m = rest.match(/"""|'''|"(?:\\.|[^"\\])*"|'[^']*'|#.*|[[\]{}]/);
      if (!m) break;
      if (m[0] === '"""' || m[0] === "'''") open = m[0]; else if (/^[[{]$/.test(m[0])) depth++; else if (/^[\]}]$/.test(m[0])) depth = Math.max(0, depth - 1);
      rest = rest.slice(m.index + m[0].length);
    }
  });
  return { lines, tables };
}

const MODEL = 'model = "gpt-6.2-sol"', OLD_MODEL = 'model = "gpt-5.6-luna"'; // OLD_MODEL: the default this setup wrote until December 2026
const portable = parse(fs.readFileSync(path.join(import.meta.dirname, 'config.portable.toml'), 'utf8').replaceAll('\r', '')); // a Windows checkout may have CRLF
const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
let text = before, doubled = false;

const { lines, tables } = parse(before), drop = new Set(), bodyOf = t => t.body.map(i => lines[i].trimEnd()).join('\n');
for (const p of portable.tables) {
  const [first, ...later] = tables.filter(t => t.name === p.name);
  if (!later.length) continue;
  if (later.some(t => bodyOf(t) !== bodyOf(first))) {
    doubled = true;
    console.log(`WARN [${p.header}] is in ${file} ${later.length + 1} times with different settings, so nothing was removed: keep the one you want (lines ${[first, ...later].map(t => t.at + 1).join(', ')})`);
    continue;
  }
  for (const t of later) { // its settings and the blank lines right after them; comments stay
    for (const i of [t.at, ...t.body]) drop.add(i);
    for (let i = (t.body.at(-1) ?? t.at) + 1; i < lines.length - 1 && !lines[i].trim(); i++) drop.add(i);
  }
  console.log(`removed ${later.length} repeated [${p.header}] from ${file}`);
}
// exactly the old default, above the first table: any other model line is the owner's choice
const old = lines.slice(0, tables[0]?.at).findIndex(l => l.trimEnd() === OLD_MODEL);
if (old >= 0) {
  lines[old] = lines[old].replace(OLD_MODEL, MODEL);
  console.log(`changed the default model in ${file} from gpt-5.6-luna to gpt-6.2-sol`);
}
if (drop.size || old >= 0) {
  if (!fs.existsSync(`${file}.pre-repair`)) fs.copyFileSync(file, `${file}.pre-repair`); // keeps the permissions
  text = lines.filter((_, i) => !drop.has(i)).join('\n');
}

if (mode === 'append') {
  const have = new Set(tables.map(t => t.name)), missing = portable.tables.filter(p => !have.has(p.name));
  if (missing.length) {
    const intro = portable.lines[0], block = p => [p.at, ...p.body].map(i => portable.lines[i]).join('\n');
    text += `${text && !text.endsWith('\n') ? '\n' : ''}\n${[...(text.includes(intro) ? [] : [intro]), ...missing.map(block)].join('\n\n')}\n`;
  }
  // top-level keys must come before the first table
  if (!/^model\s*=/m.test(text)) text = `${MODEL}\n${/^model_reasoning_effort\s*=/m.test(text) ? '' : 'model_reasoning_effort = "medium"\n'}${text}`;
}
if (text !== before) fs.writeFileSync(file, text);
process.exit(doubled ? 1 : 0);
