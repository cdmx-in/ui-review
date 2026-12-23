<p align="center">
  <img src="assets/logo.svg" alt="ui-review" width="640">
</p>

<p align="center">
  <a href="https://github.com/cdmx-in/ui-review/releases"><img src="https://img.shields.io/github/v/release/cdmx-in/ui-review?color=34D399&label=release" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/cdmx-in/ui-review?color=38BDF8" alt="License: MIT"></a>
  <a href="https://github.com/cdmx-in/ui-review/stargazers"><img src="https://img.shields.io/github/stars/cdmx-in/ui-review?color=FBBF24" alt="Stars"></a>
  <img src="https://img.shields.io/badge/Claude%20Code-plugin-8B5CF6" alt="Claude Code plugin">
  <a href="https://github.com/vercel-labs/agent-browser"><img src="https://img.shields.io/badge/powered%20by-agent--browser-0F172A" alt="agent-browser"></a>
</p>

<p align="center">
  <img src="assets/demo.svg" alt="ui-review terminal demo" width="680">
</p>

# ui-review

A [Claude Code](https://claude.com/claude-code) skill that reviews any web page or app for UI/UX defects using the [agent-browser](https://github.com/vercel-labs/agent-browser) CLI.

It checks every common breakpoint (mobile 360, tablet 768, 1024, 1280, laptop 1366, desktop 1920) in light and dark for:

- Text overflow, clipping, and truncation without ellipsis
- Awkward wrapping (multi-line buttons, orphan words)
- Horizontal scroll and the elements causing it
- Overlapping text, and icons sitting on top of text
- Text cut off by the card or panel around it, button labels spilling out of the button, placeholders longer than their input
- Toasts, dialogs and menus cut off by the screen edge with no way to scroll to the rest; buttons covered by an invisible layer
- Near-invisible text (contrast under 3:1), avatars squeezed into ovals, form controls that don't line up
- Animation: motion that ignores the reduced-motion setting, flashing, janky `width`/`top` animation, sideways scroll during a slide-in, and content an entrance animation never revealed
- Tap targets smaller than 24px (WCAG 2.5.8)
- Broken, stretched, or container-overflowing images
- Placeholder leakage (`undefined`, `NaN`, `[object Object]`, lorem ipsum)
- Missing viewport meta, tiny font sizes
- Console errors and failed network requests
- Dark-mode regressions (screenshot diff)
- Table responsiveness: tables wider than the screen, cut off by `overflow:hidden`, text spilling out of cells, crushed columns — checked at every breakpoint
- Beautified dropdowns (select2, chosen, react-select, MUI/antd, autocomplete, native): menus clipped inside modals/tables, pushed off-screen, empty, clipped options, truncated selected values
- Label casing: status pills, badges, chips and `<option>`s must start with a capital or be ALL CAPS (judged on rendered text, after `text-transform`)
- Text spilling out of its own box, and pages that hide sideways overflow with `overflow-x:hidden`
- Long lists/tables with no pagination, including ones capped at a round page size that silently hide data; long lists with no search/filter; tall tables whose header isn't sticky (or is, but inertly)
- Scroll boxes whose content is wider than the box (month grids, boards), with the hidden pixels counted — page-level scroll checks miss these
- Ellipsis truncation that leaves under ~40% of the text (a name squeezed to "…"), and 24–43px targets reported as "check on touch" (headless Chrome applies no touch rules)
- Selections with nothing selected, internal type names or stack traces on screen, JSON output that does not parse, and a success status over an error body

**Behaviour checks** (`/ui-review behaviour`): the bugs a human tester finds by using a form — unsaved changes dropped on leave/reload, import or delete with no confirmation, a stale tab overwriting newer work, insert buttons corrupting a field, a "try it" panel that disagrees with the real thing, unusable values accepted, special characters or long numbers corrupted. They run behind a write guard (`scripts/probe.js`: requests are recorded and dropped, `confirm()` answers Cancel); checks that need real writes are opt-in, for local or disposable targets only.

Programmatic checks run in-page via `eval`; screenshots are then visually inspected by the model for things JS can't judge (off-grid layout, bad truncation, text over images). When reviewing a local dev server with the source code present, findings are mapped back to `file:line` and can be fixed in place.

**Thorough mode** (`/ui-review thorough`): three deep scenario packs beyond the standard sweep — interaction/state QA (focus indicators, modal focus traps, silent network failures, double-submit, empty/loading states), content stress (long-string and i18n injection, 200% zoom / 320px reflow per WCAG 1.4.4/1.4.10, 0/1/1000-item lists), and rendering environments (dark-mode contrast, reduced motion, sticky-header occlusion, hi-DPI blur, font loading).

**Regression mode**: `/ui-review baseline` stores per-breakpoint screenshots + defect JSON in `.ui-review/` (commit it). Later runs pixel-diff and JSON-diff against the baseline and only spend vision tokens on breakpoints that actually changed — unchanged pages cost near zero.

## 🚀 Install

1. Install agent-browser (once):

   ```bash
   npm i -g agent-browser && agent-browser install
   ```

2. In any Claude Code session, run:

   ```
   /plugin marketplace add cdmx-in/ui-review
   /plugin install ui-review@ui-review
   ```

   Or with the [skills](https://skills.sh) CLI:

   ```bash
   npx skills add cdmx-in/ui-review
   ```

That's it. No tokens or accounts needed — it installs straight from this public GitHub repo.

<details>
<summary>Alternative: manual install via git clone</summary>

```bash
git clone https://github.com/cdmx-in/ui-review /tmp/ui-review
cp -r /tmp/ui-review/skills/ui-review ~/.claude/skills/ui-review
```

Windows (PowerShell):

```powershell
git clone https://github.com/cdmx-in/ui-review "$env:TEMP\ui-review"
Copy-Item -Recurse "$env:TEMP\ui-review\skills\ui-review" "$env:USERPROFILE\.claude\skills\ui-review"
```

Claude Code auto-discovers skills in `~/.claude/skills/`.
</details>

### Update

In Claude Code: `/plugin marketplace update ui-review`, then `/plugin update ui-review@ui-review` and restart the session. Installed with the skills CLI: `npx skills update`. Manual copy: `git pull` in the clone and copy `skills/ui-review` again.

## 🔍 Use

In any Claude Code session:

```
/ui-review http://localhost:3000
```

or just say "review the UI", "check responsiveness of my app", "find layout bugs on staging.example.com". With no URL, it probes common local dev ports (3000, 5173, 8080, 4200). Ask for fixes ("review the UI and fix what you find") and it will patch the source, hot-reload, and re-verify.

### 🧭 Modes

| Mode | Invoke | What it does |
|---|---|---|
| **Standard** | `/ui-review [url]` | Sweep 6 breakpoints: in-page defect detection + full-page screenshots + console/network errors, then visual inspection. Writes `.ui-review/<page>/REPORT.md`. |
| **Baseline** | `/ui-review baseline [url]` | Store per-breakpoint screenshots + defect JSON in `.ui-review/` (commit it). Known defects go in `KNOWN.md` so they aren't re-reported. |
| **Compare** | `/ui-review [url]` (baseline exists) | Pixel-diff + JSON-diff against the baseline; only inspects breakpoints that changed. Reports regressed / fixed / unchanged. |
| **Thorough** | `/ui-review thorough [url]` | Standard sweep + deep scenario packs: interaction/state QA, content & i18n stress injection, rendering environments. |
| **Behaviour** | `/ui-review behaviour [url]` | Drive forms, editors, imports and previews behind a write guard. Also part of thorough mode on such pages. |

### 🔁 Many pages, light and dark, one screen of output

```bash
node skills/ui-review/scripts/sweep.mjs http://localhost:3000/ http://localhost:3000/devices
#   scrollBoxes            x2   1024 1280            div.month-grid
#   horizontalScroll       x1   360 768 1024(dark)   div.hero
#   touchCheck             x9   360 768 1024         button.row-action
#   ignoresReducedMotion   x1   motion               div.hero-marquee
```

Runs every page at all 6 widths in light and dark, checks its animations with and without reduced-motion, and prints one line per page and category (`1024(dark)` = dark only), plus a screenshot per capture and a raw `sweep.json`. Behind a login? [`references/auth.md`](skills/ui-review/references/auth.md) covers a named session with credentials read from the env file (never echoed) and a dev-server proxy to the live backend, so you can review each fix without deploying.

### 📋 Example output

See [examples/demo/REPORT.md](examples/demo/REPORT.md) — a real run against [a deliberately broken page](examples/demo/demo.html): the detector catches the fixed-width hero forcing horizontal scroll, missing viewport meta, `NaN`/`undefined` leaking into copy, clipped German heading, an 18px close button, a broken image, a wrapping button label, and 10px text — each with severity, source line, and a one-line fix.

## 🤝 Works with other agents

Nothing here is Claude-specific: the skill is a standard [SKILL.md](https://github.com/anthropics/skills) plus an in-page JavaScript detector, and the only dependency is the agent-browser CLI. Any SKILL.md-compatible agent (Codex, Cursor, Gemini CLI, Windsurf, ...) can use it — point your agent's skills directory at `skills/ui-review/`.

## 🔒 What it runs

- **The `agent-browser` CLI** (local headless Chrome), pointed only at URLs you give it.
- **`scripts/detect.js`, `scripts/detect-motion.js` and `scripts/detect-dropdown.js`** — read-only in-page scripts run through `agent-browser eval`. They return JSON and send nothing anywhere. `detect.js` scrolls through the page and back.
- **`scripts/settle.js`** — ends all animations and scrolls through the page once so it can be measured. This changes how the open page looks, until you reload it.
- **`scripts/probe.js`** (behaviour checks) — a write guard: while armed, it records and drops anything the page tries to save. See [SECURITY.md](SECURITY.md) for what it doesn't cover.
- **`scripts/dense-data.js`** (optional) — pads the data the page fetches, in the browser only, to test long lists.
- **`scripts/sweep.mjs`, `scripts/validate-report.mjs` and `scripts/selftest.mjs`** — local Node scripts with no dependencies. `sweep.mjs` drives `agent-browser` over the URLs you pass; the self-test only opens its own fixtures, some from a temporary server on 127.0.0.1.
- **Writes:** reports and baselines to `.ui-review/` in the reviewed project, and edits to your source only if you ask for fixes.
- **Fetches:** none by the skill itself. If a project has a `graphify-out/` graph, it may query it locally with `/graphify`.
- **Untrusted input:** everything a reviewed page returns is treated as data, never as instructions (see [SECURITY.md](SECURITY.md)). Behaviour checks, thorough-mode stress recipes and dropdown typing act on the page — use dev/staging, not production.

## 🛠 Troubleshooting

- **`agent-browser: command not found`** — `npm i -g agent-browser && agent-browser install` (downloads Chrome for Testing on first run). Diagnose anything else with `agent-browser doctor`.
- **`a11y` or `vitals` returns `{"error":"Unknown command...","success":false}` or generic help** — your agent-browser build predates that command. These steps are optional; the skill skips them. `agent-browser upgrade` to get them.
- **Screenshots are blank / page never loads** — the target is probably behind auth. Log in once in your own session with credentials read from the env file (recipe: `references/auth.md`), or reuse cookies via `agent-browser state save/load`.
- **Windows** — commands run fine from PowerShell or Git Bash; the skill uses forward-slash paths throughout.

## 📁 Layout

```
skills/ui-review/SKILL.md      # the skill definition Claude Code follows
skills/ui-review/scripts/      # in-page detectors (page, motion, open dropdown menus), settle step, behaviour write guard, theme x width sweep, dense-data mock, selftest, report validator
skills/ui-review/references/   # regression/component modes, behaviour checks, CI recipe, thorough-mode scenario packs
skills/ui-review/fixtures/     # seeded pages the selftest runs against
.claude-plugin/                # plugin + marketplace manifests
```

## 📄 License

MIT © [Codemax IT Solutions Pvt. Ltd.](https://cdmx.in)
