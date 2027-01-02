---
name: Hub
description: A quiet graphite tool for running coding agents from a phone. Neutral dark, the system face, colour only where it means something.
colors:
  bg: "#0b0b0c"
  chrome: "#111113"
  chrome-raised: "#1c1c1f"
  panel: "#161618"
  panel-raised: "#222225"
  segment-selected: "#3a3a3f"
  user-bubble: "#232326"
  code-field: "#111113"
  seam: "rgba(255, 255, 255, 0.07)"
  seam-strong: "rgba(255, 255, 255, 0.13)"
  text: "#f2f2f3"
  text-secondary: "#a3a3a9"
  text-tertiary: "#8e8e95"
  accent: "#f2f2f3"
  on-accent: "#0b0b0c"
  account-personal: "#eda64a"
  account-school: "#a995ff"
  account-codex: "#43cdb6"
  live-blue: "#4c9dff"
  ok-green: "#3fcf7f"
  bad-red: "#ff5d5d"
  warn-yellow: "#ffcc3d"
  link-blue: "#79b5ff"
typography:
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, Roboto, system-ui, sans-serif"
    fontSize: "34px"
    fontWeight: 700
    lineHeight: 1.12
    letterSpacing: "-0.022em"
  section:
    fontFamily: "system (as title)"
    fontSize: "15px"
    fontWeight: 600
    color: "{colors.text-secondary}"
  body:
    fontFamily: "system (as title)"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.4
  caption:
    fontFamily: "system (as title)"
    fontSize: "13px"
    fontWeight: 400
  code:
    fontFamily: "ui-monospace, SF Mono, JetBrains Mono, Menlo, Consolas, monospace"
    fontSize: "12.5px"
    lineHeight: 1.55
rounded:
  tag: "6px"
  control: "9px"
  row: "12px"
  bubble: "18px"
  composer: "24px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "28px"
  touch: "44px"
---

# Hub design

**Mode:** Operate. Dark only (the owner's call). Phone first; desktop adds a sidebar at 1000px.

**Thesis:** Hub should read like a first-party tool, not a themed demo. One neutral graphite surface, the platform's own type, iOS-style grouped lists, and colour used only when it carries information.

## Rules

- **Type:** the system face everywhere (SF on Apple devices). No display or condensed web fonts. Hierarchy comes from size and weight: large title 34/700, row titles 17/600, meta 13–14 in secondary grey. Numbers use `tabular-nums`. Sentence case everywhere, with no all-caps labels or letter-spaced stamps.
- **Surfaces:** `bg` for the page, `panel` for grouped lists and cards, and `chrome` for the desktop sidebar and bar. Separate elements with hairline `seam`s or with spacing, never with a border plus a shadow on the same element. Nothing is tinted green, purple or blue.
- **Colour has jobs:**
  - Primary action: near-white button with dark text.
  - Accounts: the three account colours appear only as small dots and thin usage bars.
  - Running now: `live-blue`, and nothing else uses it.
  - Status colours: needs-you is yellow, failed is red, and ok is green.
- **Accounts:** three quiet meters per machine. Each shows a dot and name, the value (`14%`, `Ready`, `Out`, `Off`), a 3px usage bar, and a small state line that never wraps: in a narrow meter it drops its lead word (`4h 08m`, `next 4h 08m`) and keeps the full text in its tooltip. A static blue dot after the name marks the live account.
- **Thread band:** plain text with the state word in its state colour, elapsed time (`04:31`), who, when, and `N queued`. A thin moving hairline shows a turn is running. No LED panels, clocks in boxes or stamps.
- **Handoffs:** a centred hairline seam reading "● → ● Claude school took over · reason".
- **Motion:** state changes ease out (`cubic-bezier(0.22, 1, 0.36, 1)`). Running dots in lists breathe. Everything respects `prefers-reduced-motion`. Anything that grows or shrinks while it moves gets its size from a CSS `scale` transition or animation, never from a scale JS sets every frame: on iPhone a scale set from JS makes Safari redraw that layer each frame (blurred shadows, gradients and SVG filters are slow to redraw, so it lags) and it can keep the copy it drew while small (blurry icons). JS only moves things (translate); a one-off effect JS starts (the drag jelly on a Sections bubble) is a browser-run animation (`el.animate`), not a scale per frame. The Sections menu (`.orbit-hold` in `app.css`) is the worked example. `hub/perf.test.mjs` enforces this: in every theme it opens the menu, drags a bubble and closes it, and fails when JS set a scale, filter, backdrop-filter or box-shadow on one element more than 3 times.
- **Navigation:** no tab bar. The Hub logo (top-left of the bar on the phone, sidebar head on desktop) sits in a `panel-raised` pill with a down chevron so it reads as a button, and says "Menu" until it has been opened once on that device. It opens the sections (Machines · Threads · Projects · Accounts · Night · Files · Settings · Learning) as bubbles on swaying links around the logo, over a dimmed app; the current one is ringed. A screen's top bar holds the logo, back (for pushed screens like a thread; chevron only on the phone) and that screen's own actions. There are no segmented controls for sections.
- **Dropdowns:** every dropdown is the project picker: a field-style button with a chevron that opens an inline list on `panel-raised`, the current choice bold and highlighted, group names in secondary grey. Lists longer than eight items get a search box on top. Never a native `<select>` menu.
- **Touch:** 44px targets, and the composer stays pinned above the safe area.

## Logo

**Link:** two pillars (machines) lean in toward one live dot, so the H is drawn as a connection. The masters and their generator are in `hub/brand/`; run `python3 hub/brand/make.py <dir>` to rebuild every SVG.

- **Colours:** the pillars are `text` #f2f2f3 and the dot is `live-blue` #4c9dff, on a #111113 tile. On light backgrounds use `hub-mark-black.svg`; on photos or colour use the one-colour white or black version. Never recolour only the pillars.
- **Files:**
  - `icon-180.png` and `icon-512.png` are full-bleed tiles at 62% mark scale, safe for iOS and maskable cropping.
  - `icon.svg` is the small-size cut for 16–32 px (favicon, sidebar). It has a larger mark, a wider gap around the dot and a rounded tile.
  - `badge-96.png` is the white-on-transparent notification badge.
- **Clear space:** leave one pillar width around the mark. Minimum size is 16 px, using the small cut.
- **Don't:** rotate it, outline it, add gradients or shadows, put text inside the tile, or swap the dot for another shape.
- **A new theme** has its own file, `hub/public/themes/<name>.css`, shared by its light and dark shades. Only its page, panel, accent and `--logo-*` colours sit in `app.css`, in the list under Default light, because Settings paints the theme's picture from them without loading the file. Write each colour once. The full list of places is the comment "a new theme" in `app.js`, and `smoke.test.mjs` names the one you forgot.
- **Theme cuts:** a theme repaints the same mark through the `--logo-*` variables in `app.css` and keeps its shape. The exceptions are **Metro**, **Koi**, **Calibre**, **Jacquard**, **Papercut** and **Contour** (below) and **Sumi** (ink on warm paper): its mark is a vermilion seal, with the pillars and dot carved out in paper colour, an inner frame line (`--logo-frame`) and a stamped-ink edge (`--logo-filter: url(#hub-stamp)` in `index.html`). **Sumi dark** keeps the seal and carves the mark in its own sheet colour (`#161411`), so the stamp reads as pressed into dark paper. **Orrery** (a tilted solar system in hairlines on deep-space black) keeps the shape, flat: near-white pillars on a dark tile, the dot becomes a warm sun (`#ffd59a`) with one thin circular orbit around it and a small planet on that orbit (`--logo-orbit`, `--logo-moon`). **Riso** (two-ink risograph on cream paper) keeps the shape and prints it twice: blue pillars (`#2343b0`) over a fluoro-pink pass (`#ff48b0`) that slipped down and right, multiplied so the overlap goes indigo, with a pink dot on a paper tile (`--logo-press: url(#hub-riso)` in `index.html`). **Riso dark** prints the same two passes on a navy tile, the blue lifted to cornflower (`#7d95ff`). Those three variables (`--logo-orbit`, `--logo-moon`, `--logo-press`) default to `none`, so every other theme's mark is unchanged. **Borealis** (northern lights over a snowfield at night) keeps the shape and puts the scene inside the tile: a night-sky tile with a green-to-violet aurora curtain, its light rays and a snowy ridge (`--logo-tile: url(#hub-bore-sky)`, a pattern in `index.html`), snow-white pillars (`#hub-bore-ice`) and the dot as a glowing star (`#hub-bore-star`). **Kintsugi** (broken porcelain mended with gold) keeps the shape and breaks it: cobalt pillars on a white-glazed tile, with three gold seams (`#hub-kin-seams`) running out from the dot, which is a drop of gold. The seams cross both the tile and the pillars, so they are drawn in the two fills (`#hub-kin-tile`, `#hub-kin-arms`). **Kintsugi dark** swaps the glazes: white pillars on a cobalt tile, the same gold. In both, gold is decoration only and never marks a state. **Banknote** (a crisp new note) keeps the shape and engraves it: a lathe-work rosette in green running into rose on a mint-paper tile (`--logo-tile: url(#hub-note)`), deep-green pillars cut with fine wavy lines (`#hub-note-arms`) and the dot in green-gold-rose colour-shifting ink with a small interlaced seal (`#hub-note-core`). **Banknote dark** is the same note under a UV lamp: a violet-black tile, the rosette glowing lime to pink, pale lilac pillars (`#hub-note-uv*`). **Vitrail** (a stained-glass window) keeps the shape and builds it in leaded glass: two lead lines sweep through a pale three-pane tile and both pillars, so each pillar is three panes of jewel glass (violet, ruby and orange on the left, cobalt, teal and green on the right), and the dot is an amber roundel in a cobalt ring held in lead (`--logo-tile: url(#hub-vit)`, `#hub-vit-arms`, `#hub-vit-core`). **Vitrail dark** is the same window lit from behind: the tile goes to deep blue, plum and green, and the pillars brighten (`#hub-vit-lit*`). In both, the glass colours are decoration only and never mark a state. **Metro** (a transit map) draws its own mark on the same idea: the pillars become a red and a blue line that run off the tile and lean in to one interchange, the ring in the middle, while a yellow line passes under them. The whole mark is the tile pattern (`#hub-metro`, `#hub-metro-dark`), so `--logo-arms` is `none` and `--logo-core` only fills the station. **Metro dark** is the night map: brighter lines on slate and a white ring. In both, line colours say which section you are in and never mark a state. **Koi** (a garden pond) also draws its own mark on the same idea: the two pillars are koi seen from above, one vermilion and one white with vermilion patches, bowed round a pearl that stands where the dot is. The second fish is the first turned half way round. It is all in the tile pattern (`#hub-koi`, `#hub-koi-dark`), so `--logo-arms` and `--logo-core` are `none`. **Koi dark** is the same pair on night water. In both, koi orange and lotus pink are decoration only and never mark a state. **Calibre** (the inside of a mechanical watch) also draws its own mark on the same idea: the pillars are two blued-steel bridges, each held by one screw, bitten round a ruby jewel in a gold setting that stands where the dot is, with a toothed gold wheel behind them on a striped steel tile. It is all in the tile pattern (`#hub-cal`, `#hub-cal-dark`), so `--logo-arms` and `--logo-core` are `none`. **Calibre dark** has polished steel bridges with blue screws and a rose-gold wheel on blackened steel. In both, gold, ruby and blued steel are decoration only and never mark a state; the brighter `--live` blue keeps that job. **Jacquard** (a silk loom) also draws its own mark on the same idea: the pillars are two bands of three threads, raspberry and peacock, drawn in at the waist, and a gold weaver's shuttle flies between them where the dot is, over the first band and under the second. It is all in the tile pattern (`#hub-jac`, `#hub-jac-dark`), so `--logo-arms` and `--logo-core` are `none`. **Jacquard dark** is the same mark in brighter silk on aubergine. In both, silk colours are decoration only and never mark a state. **Papercut** (a hole cut through a stack of coloured paper) also draws its own mark on the same idea: the pillars and the bar between them are one H-shaped hole, cut narrower in every sheet from butter through tangerine and coral to plum, with a shadow under each upper left edge, and a paper sun lies where the dot is. It is all in the tile pattern (`#hub-cut`, `#hub-cut-dark`), so `--logo-arms` and `--logo-core` are `none`. **Papercut dark** turns the stack over: an indigo tile that gets lighter as it goes down, to a white sun. In both, sheet colours are decoration only and never mark a state.

**Contour** takes its linework from topographic maps. Its logo draws the two pillars as ridgelines that bend toward a copper survey point, on a limestone tile (`#hub-contour`) or charcoal tile (`#hub-contour-dark`). The tile draws the whole mark, so `--logo-arms` and `--logo-core` are `none`. A static relief map sits in the lower margin and clears away when a composer is open. Copper belongs to the map and mark. The usual account and status hues keep their jobs.

**Fresnel** takes its stepped prisms from a lighthouse lens. Two faceted pillars flank an amber lens on a pale steel tile (`#hub-fresnel`) or dark steel tile (`#hub-fresnel-dark`). The tile draws the full mark, with `--logo-arms` and `--logo-core` set to `none`. A static lens engraving sits in the lower margin and clears away when a composer is open. Amber in the mark and engraving is decorative. Account and status colours keep their jobs.

## Retired

The night-game scoreboard world was removed on 2026-11-27 because the owner found it gimmicky and "vibe coded". It had a green housing, Barlow Condensed numerals, LED cells, an orange possession arrow, ON DECK and SUB stamps. Don't bring any of it back.
