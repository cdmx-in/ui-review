# Dropdowns, select2 & autocomplete

> Load when: detect.js reports `dropdowns.count > 0` (kinds: `select2`, `chosen`,
> `selectize`, `tom-select`, `choices.js`, `antd`, `react-select`, `mui`,
> `vue-select`, `primevue`, `datalist`, `combobox`, `native-select`), or
> `labelCasing` / `dropdowns.truncated` fired.

detect.js already covers the **closed** state: selected values cut off with an
ellipsis, lowercase pill/option labels (including the hidden backing `<select>`
that select2/chosen keep, and `<datalist>` suggestions), undersized custom
comboboxes. Everything below is what only exists once the menu is **open**.

## Open each one and measure

Per distinct kind in `dropdowns.kinds` — the first instance, plus any inside a
modal, table cell, card or other `overflow:hidden` container (that is where
menus get clipped) — at **mobile and laptop**:

```bash
agent-browser snapshot -i                       # find the combobox ref
agent-browser click @eN                         # or: click "<css selector>"
agent-browser wait 300
agent-browser eval --stdin < <DETECT_DROPDOWN>  # scripts/detect-dropdown.js -> JSON
agent-browser screenshot "$SHOTS/<name>-open.png"   # then Read it
agent-browser press Escape                      # close before opening the next
```

**Autocomplete / type-to-search:** `agent-browser focus <sel>`, then
`agent-browser keyboard type "a"` (or `type <sel> a` — the selector is
required), wait ~400 ms for suggestions, run the script and screenshot. Then
type a nonsense string (`zzzz`) to see the no-results state, and `fill <sel> ""`
to reset. Never submit the form.

**Native `<select>`:** the OS draws its popup, so it isn't in the DOM and
headless Chrome can't open it. You only get the closed-state checks; list the
open state under **Not covered**.

`count: 0` from the script means no open menu was recognised (it wasn't
opened, or the library renders no `role=listbox` / known class). Fall back to
the screenshot and `agent-browser snapshot`, and say so in the report.

## What detect-dropdown.js reports

Only keys that fired are present — an entry with empty arrays is a healthy menu.

| Key | Meaning | Default severity |
|---|---|---|
| `offscreen` | menu extends past the left/right viewport edge | broken |
| `occluded` | options aren't what's painted at their own position: an `overflow:hidden` ancestor (modal, table, card) or another layer hides the menu. `coveredBy` names what is on top | broken — options unreachable |
| `emptyMenu` | open, bordered box with no options and no "no results" text | degraded |
| `clippedOptions` | an option's label is cut off | degraded |
| `narrowerThanTrigger` | menu narrower than its control | polish |
| `labelCasing` | option text starts lowercase after CSS (`text-transform`) is applied | polish |
| `trigger: null` | no `aria-controls`/`aria-owns`/`aria-expanded` link found; not a defect, just no width comparison | — |

Typical fixes for `occluded`: render the menu into `document.body`
(select2 `dropdownParent`, MUI/antd portal/`getPopupContainer`) or drop the
`overflow:hidden` from the ancestor, then check `z-index`.

## Read the screenshot too

The script can't judge: a menu detached from its control, a missing arrow
icon, a selected option that looks identical to the others, no visible
focus/hover state, a long list with no scroll, a search box overlapped by the
first option, a clear (×) button colliding with the arrow.

## Boundaries

Opening menus and typing mutate page state and can fire search requests — dev
or staging only, with test data (SKILL.md "Boundaries").
