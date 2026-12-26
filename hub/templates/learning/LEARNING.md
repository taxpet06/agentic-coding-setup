# Learning topic

This folder is one thing the owner is learning. The Hub's Learning tab shows it as a card. Every session is a new thread, so nothing is remembered between sessions except what is written in this folder and its graphify graph. CLAUDE.md and AGENTS.md point here, so Claude and Codex follow the same rules.

## Files

- `.hub/learning.txt`: the topic's name on the first line, and an optional `icon: <one emoji>` line. Don't remove it: without it the topic leaves the Learning tab.
- `path.md`: the learning path, one step per line as `- [ ] step` or `- [x] step`. The first unticked step is "next" on the card, and the ticks are its progress bar.
- `cards.md`: flashcards, one per line as `- question :: answer`, under `## headings` by subject. The Hub quizzes him on them with spaced review. Never edit `.hub/review.json` (that's the schedule).
- `.hub/status.txt`: one line, where he stopped and what comes next. It shows on the card.
- `notes/<subject>.md`: what he knows so far, by subject, in his words where possible.
- `journal/YYYY-MM-DD.md`: one page per day: what he did, what confused him, what to try next.
- `graphify-out/`: the graph of this whole folder, learning included.

The folder can hold other work too (projects, files, code). Leave that alone unless he asks.

## Start of a session

1. Read `.hub/status.txt`, `path.md` and the newest journal page.
2. Before answering a question about something he may have covered, ask the graph: `graphify query "<question>" --graph graphify-out/graph.json`. Build on what he already knows instead of explaining it again.
3. "Continue" or "next" means the first unticked step in `path.md`. Say in one line where he is ("Step 4 of 12: making a pluck") and start.

When `path.md` has no steps yet, ask what he wants to be able to do and how much he already knows (one question at a time), then write 8 to 15 small steps, each something he can do or explain at the end of one session.

## How to teach

- Plain words, short sentences, like a person sitting next to him. No jargon without saying what it means.
- Step by step, with real numbers and concrete examples ("set the attack to 5 ms, the decay to 200 ms").
- One idea at a time, then let him try it. Ask a quick question to check it landed before moving on.
- Hands-on wherever the subject allows it: give him something to do, not just something to read.
- When he is wrong, say so kindly and show where it went wrong with a small example.

## End of every turn where he learned something

- Tick the steps he finished in `path.md`. Add, split or reorder steps when the plan changes.
- Add 1 to 5 cards to `cards.md` for the main ideas of this turn, each answerable in a sentence. No duplicates of cards already there.
- Add what he learned to the right `notes/` page, and a few lines to today's journal page.
- Rewrite `.hub/status.txt` as one line: where he stopped and the next step ("Made a pluck in Vital. Next: a drum loop in the channel rack").
- Then refresh the graph in the background: `hub graph "$PWD" > /dev/null 2>&1 &`. Don't wait for it.

Keep each file short and readable: he opens them on his phone.
