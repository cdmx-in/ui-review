# Sweep extras

Read when the standard sweep calls for more than detect.js + screenshots:
the page has a dark mode, mobile fidelity matters, or you want a quick
a11y / vitals smoke check.

## Newer agent-browser builds only: `a11y`, `vitals`

Unsupported builds respond in either of two ways — generic help text, or a
JSON error like `{"error":"Unknown command: a11y","success":false}`. Both
mean "unsupported": do not parse them as results; skip the step, list it
under **Not covered**, and suggest `agent-browser upgrade` in the report
footer. (`vitals --json` works from 0.31.x; `a11y` requires a newer build.)

```bash
agent-browser a11y --tags wcag2aa --json    # axe-core audit: contrast, labels, alt text
agent-browser vitals --json                 # CLS / LCP / INP
```

This is a smoke check, not a WCAG conformance audit.

**`incomplete` is not a pass.** If the axe output has an `incomplete` list,
those are checks axe could not decide — chiefly `color-contrast` for text over
a gradient, image, or overlapping element. Don't count them as passing and
don't drop them: look at the text in the screenshot, or sample the pixels
behind it, and report what you judged ("contrast unverified: hero text over
gradient") under **Not covered** if you can't.

## Every page × width × theme: `scripts/sweep.mjs`

Running detect.js by hand over 6 widths × 2 themes × N pages is ~12 captures
per page. One command does the loop and prints one line per page and category
instead:

```bash
node <skill>/scripts/sweep.mjs --out "$SHOTS" http://localhost:3000/ http://localhost:3000/devices
#   horizontalScroll       x1   360 768 1024(dark)   div.hero
#   scrollBoxes            x2   1024 1280            div.month-grid
#   touchCheck             x9   360 768 1024         button.row-action
#   ignoresReducedMotion   x1   motion               div.hero-marquee
```

`1024(dark)` = only in dark mode; a bare width = both themes; `motion` = from
`detect-motion.js`, which runs once per page at the first width, with and
without reduced-motion. Counts are real totals, not capped at 15. Options:
`--widths 360,1280`, `--themes dark`, `--full` (full-page shots), `--no-shots`.
It runs in the current agent-browser session, so log in first
([auth.md](auth.md)). It writes `sweep.json` (every raw result) and one
screenshot per capture; Read the shots for combinations that have findings,
plus one clean light and one clean dark shot per page. The line's category
still needs the Verify step — a summary line is a candidate, not a finding.

## Dark mode

```bash
agent-browser set media dark
agent-browser screenshot --full "$SHOTS/laptop-dark.png"      # laptop size
agent-browser diff screenshot --baseline "$SHOTS/laptop.png" -o "$SHOTS/dark-diff.png"
```

The diff highlights unstyled regions. Deeper dark-mode contrast and
baked-white-image checks: [rendering.md](rendering.md).

## Real-device fidelity

`agent-browser set device "iPhone 14"` can replace the raw 360 x 800 mobile
viewport. It sets size and user agent only — `pointerCoarse` stays `false`, so
touch-only CSS (`@media (pointer: coarse)`, `hover: none`) is still not applied
and `touchCheck` results remain "verify on a device".

## Breakpoints to test just above

The CSS decides where layouts change, so list its `min-/max-width` values and
run one viewport at each value (and 1px above a `max-width`):

```bash
agent-browser eval "[...new Set([...document.styleSheets].flatMap(s=>{try{return[...s.cssRules]}catch{return[]}}).flatMap(r=>r.media?[...r.media.mediaText.matchAll(/(?:min|max)-width:\s*([\d.]+)px/g)].map(m=>+m[1]):[]))].sort((a,b)=>a-b).join(' ')"
```

Cross-origin stylesheets are skipped (list that under **Not covered**).

## Screenshots when `--full` lies

`screenshot --full` captures the window's scroll height. App shells whose
content scrolls inside an element (fixed dock, sticky sidebar, `main
{overflow:auto}`) come out as a single screen, or with the dock smeared over
every section. Step through the real scroller with viewport shots instead:

```bash
agent-browser eval "const c=[...document.querySelectorAll('*')].filter(e=>/auto|scroll/.test(getComputedStyle(e).overflowY)&&e.scrollHeight>e.clientHeight+50).sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];c?c.tagName+'.'+c.className+' '+c.scrollHeight+'/'+c.clientHeight:'window '+document.documentElement.scrollHeight"
# then, for scroller S (or `window.scrollTo(0,N)` for window), one shot per screen:
agent-browser eval "document.querySelector('S').scrollTop=0"    && agent-browser screenshot "$SHOTS/laptop-1.png"
agent-browser eval "document.querySelector('S').scrollTop=700"  && agent-browser screenshot "$SHOTS/laptop-2.png"
```

Step by roughly the scroller's `clientHeight` minus the dock height, until
`scrollTop + clientHeight >= scrollHeight`. Re-run detect.js at the end of
each scroll if the scroller lazy-renders.
