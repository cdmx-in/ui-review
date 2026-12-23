# Regression mode (baselines + diffs)

Loaded from SKILL.md when the user asks for `baseline`, or a baseline already
exists for the URL. `DETECT`, `SHOTS` and the settle-rendering step are the
ones defined in SKILL.md "Standard sweep".

Baselines live in the reviewed project at `.ui-review/<page-slug>/` (slug from
the URL path, `root` for `/`). Committable, so CI and teammates share them —
which also means screenshots of authenticated pages can leak real user data
into git. Baseline against seeded test data, and never write auth state here.

**Save a baseline** (`/ui-review baseline [url]`): run the normal per-breakpoint
loop, but store artifacts instead of writing a report:

```
.ui-review/<page-slug>/
  mobile.json  mobile.png       # detect.js output + full screenshot
  tablet.json  tablet.png       # ...one pair per breakpoint
  snapshot.txt                  # agent-browser snapshot > snapshot.txt (desktop)
```

Do the visual inspection once here — a baseline with known defects should have
them listed in `.ui-review/<page-slug>/KNOWN.md` so later runs don't re-report
them.

Baselines saved before 1.7.0 were frozen in a way that hid content that fades
or scrolls in, so on animated pages the first compare shows that content as
new. That is not a regression: refresh the baseline once.

Baselines saved before 1.5.0 hold four breakpoints (no `tablet-l`, `laptop-s`).
For a breakpoint with no stored pair, don't diff: review it fresh, list it as
"no baseline for <bp>", and offer to add it to the baseline.

**Masking dynamic regions**: pages with timestamps, live counters, ads, or
carousels pixel-diff "changed" on every run forever — and a check that always
fails gets ignored. If `.ui-review/<slug>/ignore.txt` exists (one CSS selector
per line), hide each match before **every** screenshot, in baseline and
compare runs alike:

```bash
agent-browser eval "document.querySelectorAll('<selector>').forEach(e=>e.style.visibility='hidden')"
```

`visibility` rather than `display`, so layout doesn't shift. When a compare
run keeps flagging an intentionally-live region, suggest adding its selector
to ignore.txt.

**Compare** (default when a baseline exists): per breakpoint —

```bash
agent-browser set viewport 360 800
agent-browser eval --stdin < <DETECT>          # -> current JSON
agent-browser screenshot --full "$SHOTS/mobile.png"
agent-browser diff screenshot --baseline "<project abs path>/.ui-review/<slug>/mobile.png" -o "$SHOTS/mobile-diff.png" -t 0.2
```

Then triage cheaply, in order:

1. Diff the two JSONs yourself (baseline vs current) — new entries are
   regressions, vanished entries are fixes. This is plain text, costs almost
   nothing.
2. If the pixel diff reports no/near-zero change AND the JSON diff is empty:
   **skip the Read of that breakpoint's screenshot entirely** — that's the
   token saving. Say "unchanged" and move on.
3. Only when pixels changed: Read the `-diff.png` (changed regions are
   highlighted) and the current screenshot, judge whether the change is a
   regression or an intended edit.
4. `agent-browser diff snapshot --baseline .ui-review/<slug>/snapshot.txt`
   catches content/structure changes screenshots blur over.

Report only deltas: `regressed / fixed / unchanged` per breakpoint, plus
anything in KNOWN.md that got fixed (suggest pruning it). After the user
confirms current state is good, offer to refresh the baseline.

If baselines exist for other pages in this project but not for the requested
URL, the report must state it as its own finding — "no baseline exists for
this route — it has never been reviewed" — before falling back to a fresh
standard review. Untested surface must be visible, not indistinguishable from
"reviewed and clean".

To run baseline + compare automatically on frontend diffs (pre-commit hook or
CI job), see [ci.md](ci.md).
