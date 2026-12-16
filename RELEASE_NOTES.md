# Release notes

## Unreleased — 2026-12-16

This release adds an overnight work mode to the Hub and improves how Hub updates, tasks, and shared-machine views behave.

### Highlights

- **Night shift:** schedule work between sleep and wake times, set a usage cap, start or stop a run manually, and review a morning report.
- **Usage-aware execution:** night work accounts for both five-hour and weekly limits, waits for a reset when appropriate, and preserves budget for the next day.
- **Night task queues:** add one-off tasks for tonight, recurring tasks for every night, and built-in steps that can be enabled or paused individually.
- **Project-aware tasks:** send night tasks to a selected project, edit them in place, and keep queued recurring work synchronized while a run is active.
- **Morning review:** inspect step summaries, changed files, screenshots, PDFs, usage spent, and the branch waiting for review before merging.

### Improvements

- Hub code updates now propagate immediately after the Hub repository is pushed, including across peer hubs, instead of waiting for the periodic update check.
- Open Hub pages detect new code and reload when safe, while preserving active edits and rename fields.
- Shared task and thread lists are less likely to repaint while someone is typing or renaming an item.
- Night schedules support the owner’s time zone, including daylight-saving transitions.
- The Hub now reports weekly account usage alongside five-hour usage.

### Documentation

- Updated the README and Hub guide with the night-shift workflow, recurring tasks, reports, project routing, and update behavior.

### Notes

- No version tag has been assigned yet.
- Night-generated code remains on its night branch until explicitly reviewed and merged; nothing is placed on `main` automatically.
