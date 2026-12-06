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
viewport.
