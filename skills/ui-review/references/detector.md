# Reading detect.js output

> Load when: you have a detect.js result and are deciding what is a real
> finding and how severe it is (the "Verify before reporting" step).

Each entry carries a readable selector. **Severity** definitions live in
SKILL.md; this table gives the default and the usual false positives to drop.

| Category | Meaning | Default severity | Drop when |
|---|---|---|---|
| `viewportMetaMissing` | no `<meta name=viewport>` | broken (mobile renders at desktop width) | — |
| `horizontalScroll` + `offenders` | page scrolls sideways; offenders are what pokes past the edge | broken on mobile/tablet; degraded on laptop+ | — |
| `horizontalScrollLocked` | it would scroll sideways but `overflow-x:hidden` on html/body hides the bar, so content past the edge is **unreachable** | broken | — |
| `clippedText` | text cut off with no ellipsis | broken if meaning is lost, else degraded | purely decorative text |
| `textSpill` | text wider than its own box, overflowing onto neighbours (long email/URL/ID in a narrow card or table cell; `table` names the table) | degraded; broken if it covers other text | marquee/ticker or deliberate text-indent tricks |
| `overlaps` | two text elements share >30% of the smaller one's area | broken | intentional layered art |
| `tinyTapTargets` | interactive target under 24px (WCAG 2.5.8) | degraded | desktop breakpoints — only count on mobile/tablet |
| `smallText` | font under 12px | polish | desktop breakpoints |
| `brokenImages` | image failed to load | degraded (broken if it is key content) | tracking pixels |
| `distortedImages` | `object-fit: fill` with a >3% aspect mismatch | degraded | — |
| `overflowingMedia` | media wider than its container | degraded | — |
| `wrappedControls` | button/link label wraps to 2+ lines | degraded | deliberately multi-line CTAs |
| `placeholderText` | `undefined`, `NaN`, `[object Object]`, `Lorem ipsum`, `TODO:` visible | broken (leaked dev data) | prose *about* these words (docs, blog posts) |
| `fixedOverlays` | % of viewport covered by fixed/sticky bars | degraded above ~25% on mobile/tablet | a sticky sidebar that sits beside the content |
| `labelCasing` | pill / badge / chip / status-cell / `<option>` text whose **rendered** first letter is lowercase (must be Capitalised or ALL CAPS; `text-transform` is applied first) | degraded for status pills; polish for option lists | brand names (iPhone, eBay), units, code/identifiers, user-generated tags. `labelCasingTotal` is the full count behind the capped list |
| `dropdowns.truncated` | a select's displayed value is cut with an ellipsis | degraded | value is also in a tooltip *and* the cut is only trailing detail |
| `dropdowns` (`count`, `kinds`, `list`) | inventory of dropdown widgets — drives whether to open them ([dropdowns.md](dropdowns.md)) | — | — |

## `tables`

`tables.count` tables, `tables.issues[]` each with a `kind` (the check ran on
this breakpoint, so a table fine at laptop can fail at mobile — report per
breakpoint):

| Kind | Meaning | Default severity |
|---|---|---|
| `viewportOverflow` | table wider than the screen and nothing scrolls it, so the whole page scrolls sideways | broken on mobile/tablet; degraded on laptop+ |
| `clippedByAncestor` | an `overflow:hidden` ancestor (or the page-level lock) cuts the table off: right-hand columns are unreachable | broken |
| `scrollWrapped` | wider than the screen but inside a scroll wrapper — the accepted pattern, yet users must scroll sideways | polish; degraded if there's no visible scroll cue. Suggest a stacked/card layout or a sticky first column on mobile |
| `escapesContainer` | fits the screen but pokes out of its card/panel | degraded |
| `cellSpill` | cell text spills over the next cell (`cells`, `maxPx`; usually `table-layout:fixed` plus an unbroken string) | degraded; broken if it hides data |
| `crushedColumn` | a text-only cell wraps to ~1–3 characters per line | degraded |
| `denseColumns` | 4+ columns averaging under 48px each | degraded |

Only real `<table>` and `role=table|grid` are seen; div/CSS-grid "tables" without
ARIA roles are not (report them under **Not covered** if the page uses them).
