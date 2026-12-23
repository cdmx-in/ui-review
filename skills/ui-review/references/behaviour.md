# Behaviour checks: forms, editors, imports, previews

> Load when: `/ui-review behaviour`, thorough mode on a page that edits,
> imports, deletes or previews data, or you just built or changed such a page.

Layout checks cannot see lost work, silent overwrites or a preview that lies.
These checks click and type. `PROBE` = `scripts/probe.js`, `DETECT` =
`scripts/detect.js` (absolute paths).

## Safety (before the first click)

Two tiers. Say in the report which one each check ran in.

**Guarded (default).** Nothing is sent. Open with the probe as an init script
and arm it before touching anything:

```bash
agent-browser close                           # older builds ignore --init-script on a running browser
agent-browser --init-script <PROBE> open <url>
agent-browser eval "__probe.arm()"            # must answer armed:true, else stop
```

While armed, non-GET requests, form posts and WebSocket messages are recorded
and dropped, and `confirm()` answers Cancel. Not covered: links or GET requests
with side effects (never click "delete"/"logout" links), iframes and workers.
`eval --stdin < <PROBE>` on an already-open page works too, but misses a `fetch`
the app saved at load, and is gone after a reload. If reads are POSTs (GraphQL,
search), they are dropped too: arm with the endpoints you know change nothing,
`__probe.arm({allow:['/search','/preview']})`.

**Live (opt-in).** Real writes, only when **both** hold: the user asked for it,
and the target is local or one they called disposable. Work only on records
this run created (name them `ui-probe-<time>`). Never click the confirming
button of a delete, replace, reset or send dialog and never `dialog accept` it.
The one exception: deleting a record this run created, when the dialog names
it. Clean up at the end; list anything left behind in the report.

End either tier with `agent-browser open about:blank` (still armed) so no
queued retry fires later, then `agent-browser close`.

## The checks

`__probe.reset()` before each action so `__probe.report()` shows only its
effect: `writes[]` (`method`, `url`, `body` with secrets masked, `versioned`,
`sent`, `dialogs`), `confirms[]`, `openDialogs[]`, `url`.

Run every check the page has controls for.

### 1. Unsaved changes are kept or announced
Edit one field, do not save, then try every way out:
- reload/close: `eval "__probe.leaveGuard()"`, `beforeunload:false` = lost silently.
  The probe swallows the browser's own prompt (it would freeze the session), so for any
  way out that loads a new page this answer is the evidence, not the missing prompt;
- in-app link (back arrow, breadcrumb, sidebar, Cancel): click it;
- browser back (arrive through in-app navigation first): `agent-browser back`;
- closing a dialog or drawer that holds the form (Escape, backdrop click).

**Finding** (degraded; broken for long editors): the view changed with no entry
in `confirms` and no dialog. Also `beforeunload:false` on a dirty form. A form
that autosaves shows the save in `writes`; that is not a finding.

### 2. Overwriting and destructive actions ask first
Delete, reset, replace, revoke, bulk edit, and every **import/upload**. For an
import, give it a file that collides with an existing item (export one, change
a name, keep its id/key): `agent-browser upload <file input> <path>`.

**Finding** (broken): a write appears in `writes` straight from the triggering
action, with no `confirms` entry and no dialog saying what will be replaced or
deleted. A `validate`/`check`/`dry-run` request is not the overwrite: allow it
and repeat. If "create" refuses a name in use but import accepts it, say so.
Guarded result = "the client sends it without asking"; whether the server
refuses a duplicate needs the live tier.

### 3. A stale tab cannot overwrite newer work
Guarded: press Save. `versioned:false` on an update (no version, revision,
`updated_at` or `If-Match`) means the server cannot tell the tab is old:
report it as **suspected**.

Live, to prove it (one user is enough):
`tab new <same url>`, note the ids from `tab list`; change field A and save in
the first tab; in the second, without reloading, change field B and save;
reload. **Finding** (broken): the second save reports success and field A is
back to its old value. A version in the body proves nothing until this passes.

### 4. Insert / snippet / variable / format buttons keep the content
Reload so the field was **never focused**, make sure it has content, then:

```bash
agent-browser eval "__probe.snapshot()"
# click the helper (menu button, then an item); do not click into the field
agent-browser eval "__probe.fieldDiff()"
```

**Finding**: any entry with `suspect:true` (inserted before the content, merged
onto an existing line, or valid JSON made invalid). Repeat with the cursor
mid-text: it should land there. Then check that each kind of item a menu offers
actually works in that field (check 5): a variable offered for a header must be
resolved in headers, not only in the body.

### 5. Preview / "try it" / test panels tell the truth
Feed values that break naive string building, one request each:
`say "hi" \ there`, a two-line value, `<b>x</b>`, `12345678901234567` (also
`0.1000000000000000001`), an empty value, an unknown `{{variable}}`. After
each, run `DETECT` and read `invalidJson`, `statusMismatch`,
`internalErrors`; then look for your exact value in the output.

**Finding**: output does not parse; a 2xx badge over an error; type names or
stack traces shown; a long number changed; a token the form offers still shown
as `{{...}}`. A preview that posts to a safe endpoint needs `arm({allow})`.

Then, when you can reach the real thing the preview imitates (live tier), send
the same inputs there (include a path or name with a space, `%`, `?`).
**Finding** (broken): status, body or matched rule differs.

### 6. Selections whose saved value disappeared
`DETECT` -> `emptySelection` (radio group, tabs, select or combobox showing
nothing) on every view, including dashboards and settings. Live: rename or
delete an item that something else points at (a default, an assignment, a
filter), then revisit the pointing screen. **Finding**: nothing selected, or
the old name still in use, with no warning at save time or on screen. Ignore a
new form where the user has not chosen yet.

### 7. Input the form accepts but that cannot work
For each constrained field, try the edges: `0`, `-1`, one past the range,
status `100`/`101`, port `70000`, end date before start, spaces only, a path or
pattern containing `?` or `#`, a slug with spaces or `/`, a 1000-character
name. Press Save (guarded). **Finding**: the value is in `writes[].body` and no
validation message appeared. Say "client accepts it"; confirm on the live tier
that the server does too and what then breaks.

### 8. Special input comes back unchanged
Guarded: enter the check-5 strings, save, and compare `writes[].body` with what
you typed (catches trimming, double escaping, number rounding in the client).
Live: save, reload, compare the field; export/import once if offered.

## Reporting

Category `behaviour.<check>` (`unsaved`, `no-confirm`, `stale-save`,
`insert-helper`, `preview`, `empty-selection`, `accepts-unusable`,
`round-trip`), breakpoint `all`, mode `behaviour` (or `thorough`). Give the
exact steps and values. Under **Not covered**, list the live-tier checks that
were not run: usually a second user, server validation and preview-vs-real.
