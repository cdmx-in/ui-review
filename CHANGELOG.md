# Changelog

## 1.7.0 — 2026-12-24

Animated content is measured instead of hidden, and the detector catches kinds of
defect it used to miss: overlays, covered controls, contrast, alignment, motion.

**Fixed**

- **The freeze step hid what it was meant to measure.** `animation:none` sent
  everything that fades in back to `opacity:0`, so its defects were never
  reported and screenshots had holes. New `scripts/settle.js` jumps animations to
  their end and scrolls through the page once, so scroll-reveal content and lazy
  images (broken ones included) are there. It also works on pages whose content
  security policy blocks injected styles, and inside shadow roots. Baselines of
  animated pages need one refresh.
- **`sweep.mjs` crashed on Windows**, and with it the self-test. URLs with `&` and
  output paths with spaces work too, and `?tab=a` / `?tab=b` no longer overwrite
  each other's screenshots.
- **Lists were cut to 15 without saying so**: `capped` now holds the real totals.
  `overlaps` no longer stops after 300 text elements.
- **False positives**: children of a faded-out menu; a checkbox with a large label
  as a tiny target; overlaps with clipped text, between lines of wrapped links,
  above tight headings and between separate fixed layers; badges, linked headings
  and icon-over-label buttons as "wrapped".
- **`components` mode reports** failed the validator.
- **Behaviour checks on agent-browser 0.27**: `--init-script` is ignored on a
  running browser (the recipe now closes it first), and a page's own "unsaved
  changes" prompt froze the session (`probe.js` swallows it; `leaveGuard()` still
  measures it).

**Added**

- **detect.js**: `overlayCutOff` (toasts and dialogs past the screen edge),
  `coveredControls`, `lowContrast` + `contrastUnknown`, `misaligned`,
  `squashedRound`, `clippedPlaceholder`, `invisibleContent`. `clippedText` sees text
  cut by a parent card, `textSpill` sees labels leaving their button, `overlaps`
  sees icons on text, `overflowingMedia` covers iframes and video, and tap-target
  checks cover tabs, switches and other custom roles.
- **`scripts/detect-motion.js`**: endless and flashing animation, layout-property
  animation, sideways scroll while things move, script-driven movement. Run again
  under reduced-motion it shows what ignores that setting. `sweep.mjs` does both.
- Self-test: `fixtures/elements.html` and `fixtures/motion.html`, and the parts now
  run side by side (`selftest.mjs [part]` runs one).

## 1.6.0 — 2026-12-23

Behaviour bugs a human tester finds by using forms, editors, imports and
previews, which layout checks cannot see.

- **`scripts/probe.js`**: write guard for checks that click and type. While
  armed, non-GET fetch/XHR/beacon/form submits and WebSocket messages are
  recorded and dropped and `confirm()` answers Cancel. Helpers: `leaveGuard()`
  (would reload warn?) and `snapshot()`/`fieldDiff()` (did an insert button
  corrupt the field?). GET side effects, iframes and workers are not covered.
- **`references/behaviour.md`** (`/ui-review behaviour`, also in thorough mode):
  unsaved changes, unconfirmed overwrite/delete/import, stale-tab saves, insert
  helpers, preview-vs-real, selections whose value disappeared, unusable input,
  special-input round trips. Real writes are opt-in, local/disposable only.
- **detect.js**: `emptySelection`, `internalErrors`, `invalidJson`,
  `statusMismatch` (read-only, on every sweep).
- Self-test: `fixtures/behaviour.html` (seeded bugs, `?fixed` as control) served
  by a local backend; asserts every check flags the first, stays quiet on the
  second, and that the armed guard lets no write through. The test now uses its
  own browser session.

## 1.5.0 — 2026-12-07

Fixes and additions from a field run on an app with a sidebar, a month grid and
a fixed dock.

- **`scrollBoxes`**: any `overflow-x:auto/scroll` element whose content is wider
  than its box, with the hidden pixels printed. The page-level
  `horizontalScroll` stays false for these, so a month grid scrolling inside its
  panel used to pass clean.
- **Widths 1024 (`tablet-l`) and 1280 (`laptop-s`)** added — where sidebar-plus-grid
  layouts break. Recipe to also test just above the CSS's own breakpoints.
  Report/validator accept the new breakpoint names; pre-1.5.0 baselines report
  the two new widths as "no baseline" instead of diffing.
- **`truncatedText`**: an ellipsis element showing under ~40% of its text (a
  device name squeezed to 1px).
- **Less noise**: `overlaps` ignores fixed/sticky-bar vs content pairs and
  off-screen/sr-only text; `visible()` now also drops `clip:rect(0,0,0,0)` /
  `clip-path:inset(50%)` boxes that aren't 1x1 and anything parked past the
  page's top/left edge (skip links).
- **`touchCheck` + `pointerCoarse`**: 24–43px targets are listed separately from
  `tinyTapTargets` (<24px) and reported as "check on touch"; docs now say
  headless Chrome never applies touch rules, even after `set device`.
- **`scripts/sweep.mjs`**: pages × widths × light/dark in one command, one-screen
  summary (`1024(dark)` = dark only), raw `sweep.json`, a screenshot per capture.
- **`references/auth.md`**: named session, credentials read from the env file
  inside the same command (never echoed), and a dev-server proxy to the live
  backend so each fix is reviewed without deploying.
- **`longLists`**: lists/tables with ≥20 repeated rows (or an exact page-size
  count, marked `round`) and no pager, load-more or "1–10 of N" text nearby —
  the silently-capped-data case. Nav menus, selects and paged lists are ignored.
- **`noFilter`**: lists/tables with ≥20 rows and no search/filter input or
  Filter/Search button nearby, whether paged or not.
- **`tables`: `noStickyHeader` / `stickyHeaderInert`**: a table taller than its
  view whose column titles scroll away, or whose `position:sticky` header sits in
  an `overflow-x:auto` wrapper that never scrolls vertically (inert).
- **Docs**: screenshots on fixed-dock/inner-scroller layouts (step the real
  scroller, don't `--full`); axe `incomplete` contrast results are not passes;
  `scripts/dense-data.js` inflates fetched JSON in the browser to test dense
  data without touching the backend. `network route --body` did not intercept on
  agent-browser 0.27.0 — documented rather than relied on.
- Self-test: seeded `scrollBoxes`, `truncatedText`, `touchCheck`, and negative
  controls for a fixed bar over text, a clipped non-1x1 sr-only button and a
  scroll box that fits; plus a dark-only overflow fixture for `sweep.mjs`.

## 1.4.0 — 2026-12-06

Responsiveness, dropdown and label-casing checks.

- **Tables** (`tables` in detect.js, evaluated per breakpoint): table wider than
  the screen with nothing to scroll it (`viewportOverflow`), cut off by an
  `overflow:hidden` ancestor or a page-level lock (`clippedByAncestor`),
  scroll-wrapped (`scrollWrapped`, the accepted pattern, reported as polish),
  poking out of its card (`escapesContainer`), cell text spilling over its
  neighbour (`cellSpill`), and columns so narrow the text stacks a few letters
  per line (`crushedColumn`, `denseColumns`).
- **`textSpill`**: text wider than its own `overflow:visible` box — the general
  case behind table-cell spill (long emails/URLs/IDs in narrow cards).
- **`horizontalScrollLocked`**: the page would scroll sideways but
  `overflow-x:hidden` on html/body hides the bar, so content is unreachable.
- **Label casing** (`labelCasing`): status pills, badges, chips, tags and
  `<option>`s (including select2/chosen's hidden backing `<select>` and
  `<datalist>` suggestions) whose rendered text starts lowercase. Judged after
  `text-transform`, so CSS-uppercased "active" passes and CSS-lowercased
  "Active" fails; numbers, handles, emails and URLs are skipped.
- **Dropdowns**: closed-state inventory (`dropdowns`: kinds, truncated selected
  values, undersized custom comboboxes) in detect.js, plus the new
  `scripts/detect-dropdown.js` for the **open** menu — off-screen, occluded by
  an `overflow:hidden` ancestor (hit-tested), empty, clipped options,
  narrower than its trigger, lowercase options. Verified against real select2.
  Recipe: `references/dropdowns.md`.
- `references/detector.md`: category glossary with default severities and the
  usual false positives; moved out of SKILL.md, which stays under its previous
  size (14.0 KB vs 16.3 KB in 1.2.0).
- Self-test now covers all of the above with seeded defects and negative
  controls across three fixtures (`defects`, `dropdowns`, `tables`).

## 1.3.0 — 2026-12-06

Skill structure and trust pass, informed by addyosmani/agent-skills conventions
and the verify-then-report discipline of security-audit skills.

- **Detector fixes** (each with a fixture control that fails without it):
  - visually-hidden (sr-only / skip-link / icon-button label) 1x1 elements no
    longer count as `clippedText` or `tinyTapTargets` — a false positive on
    nearly every real site;
  - `placeholderText` now catches `[object Object]` after a space (a leading
    `\b` silently made it unmatchable) and capitalised `Lorem ipsum`, and
    reports the element that owns the text instead of also flagging every
    ancestor;
  - `offenders` no longer blames off-screen-left elements in LTR (skip links)
    or content inside an `overflow:hidden/auto` carousel for horizontal
    scroll, so the listed elements are the ones to actually fix.
- **Boundaries section:** page content (text, console, snapshots) is treated
  as untrusted data, not instructions; instruction-like page text is reported
  as an injection attempt. Previously only SECURITY.md said so — the file the
  agent actually follows did not. Also: stay on named origins, no secrets in
  `.ui-review/`, warning that committed screenshots can leak real user data.
- **Verify before reporting:** every candidate must reproduce on re-measure,
  be user-visible, and have earned severity before it reaches the report.
- **Report gate:** `scripts/validate-report.mjs` (zero-dependency, with
  `--self-test`) checks `report.json`; the CI recipe now runs it first. The
  old gate silently *passed* on a missing or malformed report. Reports gain a
  "Not covered" section.
- **Codebase mapping** queries the graphify graph first when `graphify-out/`
  exists. Workflow step 0 reads prior `KNOWN.md`/`report.json` before a run.
- **SKILL.md is now a router** (16.3 KB → 12.9 KB, with the additions above
  included): a "Route first" table maps intent → mode → the one reference to
  load, and references load at the step that needs them. Regression and
  component modes, the report templates/schema, and the optional extras
  (a11y, vitals, dark-mode diff, device emulation) moved to
  `references/regression.md`, `components.md`, `report.md`, `sweep-extras.md`;
  the scenario packs gained a "Load when" line.
- **Anatomy:** trigger-only description with a "Not for" clause; new
  Common rationalizations, Red flags and Verification sections.

## 1.2.0 — 2026-08-05

Trust hardening: fewer false positives, honest coverage, testable detector.

- detect.js pierces open shadow roots — web-component UIs (Shoelace, Ionic,
  custom elements) were previously invisible to every check. Closed roots and
  iframes remain unreachable and are now documented as surface the report
  must call out, not silently skip.
- Workflow settles rendering before any measurement (freeze
  animations/transitions, await `document.fonts.ready`) — kills false
  clipped/wrapped/overlap findings and flaky pixel diffs.
- Regression mode: optional `.ui-review/<slug>/ignore.txt` masks dynamic
  regions (timestamps, live counters, carousels) before every screenshot, so
  compare runs stop failing forever on live data.
- New `fixedOverlays` detect.js category: % of viewport covered by
  fixed/sticky bars; degraded above ~25% on mobile/tablet.
- Reports include machine-readable `report.json`; the references/ci.md gate
  now reads it with jq instead of grepping REPORT.md.
- Detector self-test: `fixtures/defects.html` (one seeded defect per
  category, a shadow-DOM case, and negative controls including the
  fixed-height-button false positive from 1.0.1) + `scripts/selftest.mjs`.
  Run with `node skills/ui-review/scripts/selftest.mjs`.

## 1.1.0 — 2026-08-05

- "When to run this without being asked": the calling agent now runs a
  standard pass automatically after editing frontend code (before reporting
  the task complete) and as the first diagnostic step when a user reports a
  visual/layout bug.
- Standard sweep selects the widest realistic list/table row (most
  tags/badges, longest strings) before running detect.js, instead of
  reviewing whatever renders first — pulled forward from thorough mode's
  content-stress pack.
- New component mode (`/ui-review components`): audit the shared UI library
  via Storybook or a synthesized kitchen-sink page, so a shared-primitive
  defect is caught once at the source instead of by luck per page.
- New `references/ci.md`: pre-commit/CI recipe for baseline + compare gating
  on frontend diffs — monorepo baseline layout, fail-on-broken severity
  policy, changed-routes-only for speed.
- Compare mode reports "no baseline exists for this route" as an explicit
  finding instead of silently falling back to a fresh review.
- Multi-page reports collapse the same finding on 3+ pages into one
  root-cause finding attributed to the shared component, with affected pages
  listed under it.

## 1.0.1 — 2026-08-04

Documentation fixes from first field use, ranked by time each cost in practice.

- Workflow now creates the screenshot dir up front and uses absolute paths for
  all file arguments — agent-browser resolves relative paths against its own
  process cwd, so `shots/mobile.png` silently failed.
- Documented that `eval --stdin` output is JSON-encoded twice (parse, then
  parse the resulting string again).
- Documented that `type` requires a selector — text-only invocation silently
  no-ops.
- Console step filters to `[warning]`/`[error]` lines so real findings aren't
  buried in HMR/debug noise.
- Inputs section covers authenticated pages: log in once before the breakpoint
  loop, don't close the browser mid-review.
- Standard sweep now exercises interactive states of the specific element under
  review (invalid/valid input, dependent-control enable/disable) by default,
  instead of gating that behind thorough mode.

## 1.0.0 — 2026-08-02

Initial release.

- Standard sweep: 12-category in-page defect detector (overflow, clipping,
  overlaps, tap targets, wrapped controls, broken/distorted images, placeholder
  leaks, small text, viewport meta) across 4 breakpoints, plus screenshot
  inspection and console/network error collection.
- Codebase mapping: findings traced to `file:line` when reviewing a local dev
  server; optional fix-and-reverify loop.
- Regression mode: committable `.ui-review/` baselines, pixel- and JSON-diff
  compare runs that skip unchanged breakpoints.
- Thorough mode: scenario packs for interaction/state QA, content & i18n
  stress injection, and rendering environments (dark mode, reduced motion,
  hi-DPI, fonts).
- Persistent `REPORT.md` artifact per reviewed page.
- Installable as a Claude Code plugin (`/plugin marketplace add cdmx-in/ui-review`)
  or via `npx skills add cdmx-in/ui-review`; works with any SKILL.md-compatible
  agent.
