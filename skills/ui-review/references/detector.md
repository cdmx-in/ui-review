# Reading detect.js output

> Load when: you have a detect.js result and are deciding what is a real
> finding and how severe it is (the "Verify before reporting" step).

Each entry carries a readable selector. **Severity** definitions live in
SKILL.md; this table gives the default and the usual false positives to drop.
Lists stop at 15 entries; `capped` gives the real total of any that were cut.

| Category | Meaning | Default severity | Drop when |
|---|---|---|---|
| `viewportMetaMissing` | no `<meta name=viewport>` | broken (mobile renders at desktop width) | — |
| `horizontalScroll` + `offenders` | page scrolls sideways; offenders are what pokes past the edge | broken on mobile/tablet; degraded on laptop+ | — |
| `horizontalScrollLocked` | it would scroll sideways but `overflow-x:hidden` on html/body hides the bar, so content past the edge is **unreachable** | broken | — |
| `clippedText` | text cut off with no ellipsis, by its own box or by a fixed-size `overflow:hidden` ancestor (then `el` is that ancestor, `text` the first text it cuts and `cut` the px) | broken if meaning is lost, else degraded | purely decorative text; a collapsed "Read more" block |
| `textSpill` | text wider than its own box, overflowing onto neighbours (long email/URL/ID in a narrow card or table cell; `table` names the table). A label inside a button or link is measured against the control | degraded; broken if it covers other text | marquee/ticker or deliberate text-indent tricks |
| `overlaps` | two texts share >30% of the smaller one's area, compared line by line, or (`icon:true`) an icon sits on text or on an input's text. A fixed/sticky bar against scrolling content is **not** reported (scroll-dependent — see `fixedOverlays` and the screenshots); neither are skip links parked off-screen or sr-only text | broken | intentional layered art |
| `scrollBoxes` | `overflow-x:auto/scroll` element whose content is wider than its box; `hidden` = unseen px, `table:true` = also in `tables` as `scrollWrapped` | degraded if the hidden part is data the user needs (calendar days, board columns); polish for a table with a scroll cue | carousels / tab strips built to scroll, code blocks |
| `truncatedText` | `text-overflow:ellipsis` element showing under ~40% of its text (`visible` vs `full` px) — a squeezed layout, not tidy truncation | degraded; broken if the cut part is the meaningful part (a name down to "…") | a deliberately narrow column with a tooltip |
| `longLists` | a list/table body with ≥20 repeated rows, or a page-size count (10/15/20/25/50/100, `round:true`), and no pagination / load-more / "1–10 of 237" nearby | degraded when `round` (data is probably silently capped); polish otherwise | virtualized or infinite-scroll lists (scroll to the end and watch the row count grow); lists that are genuinely that long by design. Not seen: div "tables" without ARIA roles |
| `noFilter` | a list/table body with ≥20 repeated rows and no search/filter input or Filter/Search button within ~5 ancestors (paged or not) | polish; degraded if rows are records people must look up (devices, orders, users) | a list that is a feed/log read in order; a page-level search in the header that does filter this list |
| `tinyTapTargets` | interactive target under 24px (WCAG 2.5.8), custom roles included; a checkbox counts together with its label | degraded | desktop breakpoints — only count on mobile/tablet |
| `touchCheck` | target 24–43px: passes WCAG 2.5.8 but under the 44px touch guideline. Headless Chrome applies no touch rules (`pointerCoarse:false`), so the real target size on a phone is unknown | polish, reported as **"check on touch"** | desktop breakpoints; anything the real touch CSS enlarges |
| `clippedPlaceholder` | an input's placeholder needs more room than the input has (`needs` vs `room` px) | degraded if the lost part is the instruction; else polish | the field has a visible label saying the same |
| `overlayCutOff` | text or controls in a `position:fixed` layer (toast, dialog, drawer, menu) lie past the screen edge and nothing scrolls them in. `px` = how far, `control` = a button that is out there | broken if `control` is set or text is lost | a collapsed side rail that shows only icons |
| `coveredControls` | a click at the control's centre lands on `by`, not on it (`count` = controls under that same layer): usually a closed overlay left without `pointer-events:none` | broken | a control disabled on purpose by a loading layer |
| `misaligned` | neighbouring controls in one row differ by 3–12px in height next to a field, or share no top, centre or bottom line (`offset`) | polish; degraded in a primary form or toolbar | a deliberately larger main button |
| `squashedRound` | an avatar or round button squeezed into an oval (usually missing `flex-shrink:0`) | degraded | art that is meant to be an ellipse |
| `lowContrast` | text under 3:1 against what is painted behind it (fails WCAG AA at any size). Disabled controls are skipped | broken under 2:1; else degraded | decorative text that repeats something readable |
| `contrastUnknown` | number of texts over an image, gradient, filter or shadow, which can't be computed | not a finding: check them in the screenshot | — |
| `invisibleContent` | in-flow content still at `opacity:0` after settling | broken if it never appears when scrolled to; otherwise re-run detect.js there | content revealed by hover or a finished step, by design |
| `smallText` | font under 12px | polish | desktop breakpoints |
| `brokenImages` | image failed to load | degraded (broken if it is key content) | tracking pixels |
| `distortedImages` | `object-fit: fill` with a >3% aspect mismatch | degraded | — |
| `overflowingMedia` | image, video, iframe, canvas or embed wider than its container | degraded | — |
| `wrappedControls` | button/link label wraps to 2+ lines | degraded | deliberately multi-line CTAs |
| `placeholderText` | `undefined`, `NaN`, `[object Object]`, `Lorem ipsum`, `TODO:` visible | broken (leaked dev data) | prose *about* these words (docs, blog posts) |
| `fixedOverlays` | % of viewport covered by fixed/sticky bars | degraded above ~25% on mobile/tablet | a sticky sidebar that sits beside the content |
| `labelCasing` | pill / badge / chip / status-cell / `<option>` text whose **rendered** first letter is lowercase (must be Capitalised or ALL CAPS; `text-transform` is applied first) | degraded for status pills; polish for option lists | brand names (iPhone, eBay), units, code/identifiers, user-generated tags. `labelCasingTotal` is the full count behind the capped list |
| `dropdowns.truncated` | a select's displayed value is cut with an ellipsis | degraded | value is also in a tooltip *and* the cut is only trailing detail |
| `emptySelection` | radio group, `role=radiogroup`/`tablist`, select or combobox with nothing selected — often a saved value that was renamed or deleted | degraded on a saved record or settings screen | a new form where the user has not chosen yet; optional choices |
| `internalErrors` | visible internal type names or stack traces (`*main.x`, `java.lang.…Exception`, `TypeError:`, `panic:`, `<nil>`, SQL errors) | degraded; broken if it replaces the content | developer docs, log viewers, the user's own input |
| `invalidJson` | a `pre`/`code`/`output`/read-only box that starts like JSON and does not parse (samples with `...`, comments or `{{…}}` are skipped) | broken in a response or export preview | deliberately partial samples |
| `statusMismatch` | a 2xx status shown next to a block holding an error | broken | a log or history list where the status belongs to another entry |
| `dropdowns` (`count`, `kinds`, `list`) | inventory of dropdown widgets — drives whether to open them ([dropdowns.md](dropdowns.md)) | — | — |

## Motion (`detect-motion.js`)

Run before settling. In report.json the category is `motion.<key>`.

| Key | Meaning | Default severity | Drop when |
|---|---|---|---|
| `overflowDuringMotion` | px of sideways page scroll that comes and goes while things move (a slide-in from the right). Invisible once settled, so detect.js can't see it | degraded; broken on mobile if it repeats | — |
| `layoutAnimated` | animates `width`, `height`, `top`, `margin`…: the browser re-lays out every frame, so it stutters on slow devices. Use `transform`/`opacity` | polish; degraded if large or endless | a one-off on a tiny element |
| `endless` | never stops and moves, resizes or flashes. Normal run: only `flash:true` (over 3 flashes a second, a seizure risk) is a finding by itself | broken if `flash`; else none | spinners while something really loads |
| `endless` / `scriptMoved` **under reduced-motion** | keeps moving although the user asked for less motion | degraded | a small progress spinner |

`scriptMoved` catches movement driven by JavaScript timers. A carousel that
moves every few seconds can fall between samples: recipe in
[rendering.md](rendering.md). Animations in cross-origin stylesheets are only
seen while they run.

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
| `noStickyHeader` | a table with ≥10 body rows taller than the view (window, or the scroll box it sits in) whose header cells aren't `position:sticky` with a `top` — column titles scroll away | polish; degraded for wide data tables (10+ columns) | a table whose header repeats per section; short tables at big viewports (the check is per breakpoint) |
| `stickyHeaderInert` | the header is sticky but an `overflow` ancestor (usually an `overflow-x:auto` wrapper) never scrolls vertically, so the sticky never engages | degraded | — |
| `denseColumns` | 4+ columns averaging under 48px each | degraded |

Only real `<table>` and `role=table|grid` are seen; div/CSS-grid "tables" without
ARIA roles are not (report them under **Not covered** if the page uses them).
