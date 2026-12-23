#!/usr/bin/env node
// Self-test for the detectors: run detect.js against fixtures/defects.html and
// detect-dropdown.js against fixtures/dropdowns.html via agent-browser, assert
// every seeded defect is found and no negative control is flagged. Then run the
// behaviour checks (probe.js) against fixtures/behaviour.html, served by a tiny
// local backend, buggy page and ?fixed page.
// Usage: node scripts/selftest.mjs
import { execFile, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// own browser session, so running the test never touches (or closes) the user's
process.env.AGENT_BROWSER_SESSION ||= "ui-review-selftest";
const fixture = (name) => pathToFileURL(join(here, "..", "fixtures", name)).href;
const script = (name) => readFileSync(join(here, name), "utf8");

const ab = (args, input) =>
  execFileSync("agent-browser", args, {
    input, encoding: "utf8", shell: process.platform === "win32",
  });
const run = (page, js) => {
  ab(["open", fixture(page)]);
  ab(["wait", "--load", "networkidle"]);
  let r = JSON.parse(ab(["eval", "--stdin"], js).trim());
  if (typeof r === "string") r = JSON.parse(r); // eval --stdin output is double-encoded
  return r;
};

// A cold agent-browser daemon is forked by the first command and inherits its
// stdio pipes — execFileSync then hangs waiting for EOF. Warm it with ignored
// stdio so the real calls below get clean pipes.
try {
  execFileSync("agent-browser", ["open", "about:blank"], {
    stdio: "ignore", shell: process.platform === "win32",
  });
} catch { /* warmup only */ }

const result = run("defects.html", script("detect.js"));
ab(["set", "viewport", "800", "700"]);
const dd = run("dropdowns.html", script("detect-dropdown.js"));
const tb = run("tables.html", script("detect.js"));

// overflow-x:hidden on <html> hides the scrollbar but leaves the content cut off
ab(["eval", "document.documentElement.style.overflowX='hidden'"]);
let lockedRun = JSON.parse(ab(["eval", "--stdin"], script("detect.js")).trim());
if (typeof lockedRun === "string") lockedRun = JSON.parse(lockedRun);

// sweep.mjs: a page that only overflows in dark mode must be reported as dark-only, once, as one line
const sweep = execFileSync("node", [join(here, "sweep.mjs"), "--no-shots", "--widths", "800", "--themes", "light,dark", fixture("theme.html")], { encoding: "utf8" });
const fails = [];

// behaviour checks: the local backend runs in this process, so these calls must be async
const writes = [];
let record = { description: "first", version: 1 };
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.url.startsWith("/api/")) {
      if (req.method !== "GET") writes.push(`${req.method} ${req.url}`);
      if (req.method === "PUT") {
        const next = JSON.parse(body);
        if (next.version !== undefined && next.version !== record.version) return res.writeHead(409).end("{}");
        record = { description: next.description, version: record.version + 1 };
      }
      return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(record));
    }
    res.writeHead(200, { "content-type": "text/html" }).end(readFileSync(join(here, "..", "fixtures", "behaviour.html")));
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/behaviour.html`;

const abA = (args, input) => new Promise((resolve, reject) => {
  const child = execFile("agent-browser", args, { encoding: "utf8", shell: process.platform === "win32" },
    (err, out) => (err ? reject(err) : resolve(out)));
  child.stdin.end(input ?? "");
});
const js = async (code) => {
  let r = JSON.parse((await abA(["eval", "--stdin"], code)).trim());
  if (typeof r === "string") try { r = JSON.parse(r); } catch { /* a plain string result */ }
  return r;
};
const click = async (sel) => { await abA(["click", sel]); await abA(["wait", "200"]); };
const open = async (url) => {
  await abA(["open", url]);
  await abA(["wait", "--load", "networkidle"]);
  await js(script("probe.js"));
};

const upload = join(mkdtempSync(join(tmpdir(), "ui-probe-")), "record.json");
writeFileSync(upload, '{"description":"from file"}');

// runs each check of references/behaviour.md; returns the names of the ones that flagged
async function behaviour(url) {
  const flagged = new Set();
  const flag = (name, bad) => bad && flagged.add(name);
  writes.length = 0;
  await abA(["open", "about:blank"]);
  await abA(["--init-script", join(here, "probe.js"), "open", url]);
  await abA(["wait", "--load", "networkidle"]);
  await js("__probe.arm()");

  flag("emptySelection", (await js(script("detect.js"))).emptySelection.length);

  await js("__probe.snapshot()");
  await click("#insert");
  flag("insert", (await js("__probe.fieldDiff()")).some((d) => d.suspect));

  await abA(["fill", "#description", "edited"]);
  flag("reloadGuard", !(await js("__probe.leaveGuard()")).beforeunload);
  await click("#back");
  flag("leaveLink", (await js("location.hash")) === "#list");
  await js("history.replaceState(null,'','#edit'); dispatchEvent(new PopStateEvent('popstate'))");

  await js("__probe.reset()");
  await click("#save");
  flag("staleSuspect", (await js("__probe.report()")).writes.some((w) => w.method === "PUT" && !w.versioned));

  await js("__probe.reset()");
  await abA(["fill", "#status", "101"]);
  await click("#save");
  flag("impossibleInput", (await js("__probe.report()")).writes.some((w) => w.body.includes('"status":101')));

  for (const [name, act] of [["importUnasked", () => abA(["upload", "#import", upload])], ["deleteUnasked", () => click("#delete")]]) {
    await js("__probe.reset()");
    await act();
    await abA(["wait", "200"]);
    flag(name, (await js("__probe.report()")).writes.length);
  }

  // every other way out: none may reach the backend while armed
  await js(`fetch('/api/x',{method:'POST'}).catch(()=>{});
    const x=new XMLHttpRequest(); x.open('PATCH','/api/x'); x.send('token=abc&a=1');
    navigator.sendBeacon('/api/x','b');
    const f=document.createElement('form'); f.method='post'; f.action='/api/x'; document.body.append(f); f.submit(); f.requestSubmit(); 'ok'`);
  await abA(["wait", "300"]);
  const report = await js("__probe.report()");
  if (writes.length) fails.push(`probe leaked writes to the backend while armed: ${writes}`);
  if (report.writes.length < 5) fails.push(`probe: expected fetch, xhr, beacon and 2 form writes recorded, got ${JSON.stringify(report.writes)}`);
  if (JSON.stringify(report.writes).includes("abc&a")) fails.push("probe: secret not redacted");

  // preview panel: special input, then detect.js on the output
  const tryIt = async (ref, num) => {
    await abA(["fill", "#ref", ref]);
    await abA(["fill", "#num", num]);
    await click("#try");
    return js(script("detect.js"));
  };
  flag("quoteBreaksJson", (await tryIt('say "hi" \\ there', "1")).invalidJson.length);
  const failed = await tryIt("boom", "1");
  flag("successOverError", failed.statusMismatch.length);
  flag("internalName", failed.internalErrors.length);
  await tryIt("abc", "12345678901234567");
  flag("longNumber", !(await js("document.querySelector('#reply').textContent.includes('12345678901234567')")));

  // stale tab: real writes, allowed because this backend is disposable
  record = { description: "first", version: 1 };
  await abA(["open", "about:blank"]);
  await open(url);
  // tab ids are never reused within a session, so ask for them
  const tabA = JSON.parse(await abA(["tab", "list", "--json"])).data.tabs.find((t) => t.active).tabId;
  const tabB = JSON.parse(await abA(["tab", "new", url, "--json"])).data.tabId;
  await abA(["wait", "--load", "networkidle"]);
  await abA(["tab", tabA]);
  await js("__probe.disarm()");
  await abA(["fill", "#description", "from tab A"]);
  await click("#save");
  await abA(["tab", tabB]);
  await js("window.__probe?.disarm()");
  await abA(["fill", "#description", "from tab B"]);
  await click("#save");
  flag("staleOverwrite", record.description === "from tab B");
  await abA(["tab", "close"]);
  return [...flagged].sort();
}

const CHECKS = ["emptySelection", "insert", "reloadGuard", "leaveLink", "staleSuspect", "impossibleInput", "importUnasked",
  "deleteUnasked", "quoteBreaksJson", "successOverError", "internalName", "longNumber", "staleOverwrite"].sort();
const buggy = await behaviour(base);
const clean = await behaviour(base + "?fixed");
for (const c of CHECKS) if (!buggy.includes(c)) fails.push(`behaviour: ${c} not flagged on the buggy page`);
if (clean.length) fails.push(`behaviour: false positives on the fixed page: ${clean}`);
server.close();
ab(["close"]);

const MUST_FIND = {
  offenders: "#wide",
  clippedText: "#clipped",
  overlaps: "#overlap-a",
  tinyTapTargets: ["#tiny", "#dd-tiny"],
  brokenImages: "missing.png",
  distortedImages: "#distorted",
  overflowingMedia: "#overflow-img",
  smallText: "#small",
  wrappedControls: "#wrapped",
  placeholderText: ["#placeholder", "#ph-object", "#ph-lorem", "#ph-inner"],
  textSpill: "#spill",
  scrollBoxes: "#scrollbox",
  truncatedText: "#trunc-squeezed",
  touchCheck: "#touch-32",
  longLists: ["#long-list", "#round-table", "#filt-list"],
  noFilter: ["#long-list", "#paged-nofilter"],
  // rendered text of pills/options: JSON fragments, so "red" can't match "centered"
  labelCasing: ["span#pill-lower", "span#pill-twcss", "span#pill-css-lower",
    '"text":"pending review"', '"text":"closed won"', '"text":"red"'],
};
const NEVER_FLAG = ["#neg-ellipsis", "#neg-scroll", "#neg-inline-link", "#neg-iconbtn", "#neg-skiplink", "#neg-sronly",
  "#neg-offscreen", "#neg-track", "#neg-scroll-fit", "#neg-fixed-bar", "#neg-sr-clip", "#neg-paged-list", "#neg-short-list", "#neg-nav-list", "#neg-ph-parent", "#neg-spill-wrap",
  "#neg-pill-title", "#neg-pill-caps", "#neg-pill-css-upper", "#neg-pill-count", "#neg-dd-fit", "#neg-select-fit",
  '"text":"Blue"'];

for (const [name, r] of [["defects", result], ["tables", tb]])
  for (const k of ["emptySelection", "internalErrors", "invalidJson", "statusMismatch"])
    if (r[k].length) fails.push(`false positive on ${name}.html: ${k} ${JSON.stringify(r[k])}`);
if (!result.viewportMetaMissing) fails.push("viewportMetaMissing: not detected");
if (!result.horizontalScroll) fails.push("horizontalScroll: not detected");
for (const [cat, marker] of Object.entries(MUST_FIND)) {
  const got = JSON.stringify(result[cat] ?? []);
  for (const m of [].concat(marker))
    if (!got.includes(m)) fails.push(`${cat}: expected ${m}, got ${got}`);
}
if (!JSON.stringify(result.smallText ?? []).includes("#shadow-small"))
  fails.push("shadow DOM not pierced: #shadow-small missing from smallText");
if (!(result.fixedOverlays && result.fixedOverlays.pct >= 5))
  fails.push(`fixedOverlays: expected pct >= 5, got ${JSON.stringify(result.fixedOverlays)}`);

// dropdown inventory: closed-state truncation + kinds found
if (!result.dropdowns) fails.push("dropdowns: category missing from detect.js output");
const ddInv = result.dropdowns ?? { truncated: [], kinds: [], list: [] };
const trunc = JSON.stringify(ddInv.truncated);
for (const m of ["#dd-trunc", "#sel-trunc"])
  if (!trunc.includes(m)) fails.push(`dropdowns.truncated: expected ${m}, got ${trunc}`);
for (const k of ["native-select", "combobox", "datalist"])
  if (!ddInv.kinds.includes(k)) fails.push(`dropdowns.kinds: missing ${k}, got ${ddInv.kinds}`);

// the trigger inventory lists every control by selector, so exclude it from the false-positive scan
// (touchCheck lists every 24-43px control by design, so it gets its own assertion)
const dump = JSON.stringify({ ...result, dropdowns: { ...ddInv, list: undefined }, touchCheck: undefined });
if (JSON.stringify(result.touchCheck ?? []).includes("#neg-iconbtn")) fails.push("touchCheck: 44px button flagged");
if (JSON.stringify(result.tinyTapTargets ?? []).includes("#touch-32")) fails.push("tinyTapTargets: 32px button flagged as tiny");
if (JSON.stringify(result.scrollBoxes ?? []).includes('"hidden":280') === false) fails.push(`scrollBoxes: expected hidden px (280), got ${JSON.stringify(result.scrollBoxes)}`);
if (!/#round-table[^}]*"round":true/.test(JSON.stringify(result.longLists ?? []))) fails.push("longLists: 10-row table not marked round");
const inList = (cat, id) => JSON.stringify(result[cat] ?? []).includes(id);
if (inList("longLists", "#paged-nofilter")) fails.push("longLists: paged list flagged as unpaged");
if (inList("noFilter", "#filt-list") || inList("noFilter", "#round-table")) fails.push("noFilter: filtered / 10-row list flagged");
if (result.pointerCoarse !== false) fails.push(`pointerCoarse: expected false in headless, got ${result.pointerCoarse}`);
for (const id of NEVER_FLAG)
  if (dump.includes(id)) fails.push(`false positive: ${id} was flagged`);

// open menus (detect-dropdown.js)
const popup = (id) => dd.popups.find((p) => p.popup.includes(id));
if (dd.count !== 5) fails.push(`dropdown fixture: expected 5 popups, got ${dd.count}`);
const good = popup("menu-good");
if (!good) fails.push("menu-good: popup not found");
else {
  const extra = Object.keys(good).filter((k) => !["popup", "trigger", "clippedOptions", "labelCasing"].includes(k));
  if (extra.length || good.clippedOptions.length || good.labelCasing.length)
    fails.push(`menu-good: healthy menu flagged: ${JSON.stringify(good)}`);
  if (!String(good.trigger).includes("trig-good")) fails.push(`menu-good: trigger not resolved via aria-controls: ${good.trigger}`);
}
if (!popup("menu-off")?.offscreen) fails.push("menu-off: offscreen not detected");
if (!popup("menu-occ")?.occluded) fails.push("menu-occ: occlusion by overflow:hidden ancestor not detected");
const bad = popup("menu-bad");
if (!bad?.narrowerThanTrigger) fails.push("menu-bad: narrowerThanTrigger not detected");
if (!JSON.stringify(bad?.clippedOptions ?? []).includes("opt-clipped")) fails.push("menu-bad: clipped option not detected");
if (!JSON.stringify(bad?.labelCasing ?? []).includes('"text":"in progress"')) fails.push("menu-bad: lowercase option not detected");
if (JSON.stringify(bad?.labelCasing ?? []).includes("Pending")) fails.push("menu-bad: capitalised option flagged");
if (!popup("menu-empty")?.emptyMenu) fails.push("menu-empty: emptyMenu not detected");

// tables (detect.js on fixtures/tables.html, 800px viewport)
if (!tb.tables) fails.push("tables: category missing from detect.js output");
const tIssues = tb.tables?.issues ?? [];
const hasKind = (id, kind) => tIssues.some((i) => i.el.includes(id) && i.kind === kind);
for (const [id, kind] of [["t-wide", "viewportOverflow"], ["t-scroll", "scrollWrapped"], ["t-clipped", "clippedByAncestor"],
  ["t-escape", "escapesContainer"], ["t-spill", "cellSpill"], ["t-crushed", "crushedColumn"], ["t-crushed", "denseColumns"],
  ["t-nosticky", "noStickyHeader"], ["t-inert", "stickyHeaderInert"]])
  if (!hasKind(id, kind)) fails.push(`tables: expected ${kind} on #${id}, got ${JSON.stringify(tIssues)}`);
if (tIssues.some((i) => i.el.includes("#t-wide") && i.kind === "clippedByAncestor") ||
    tIssues.some((i) => i.el.includes("#t-scroll") && i.kind === "viewportOverflow"))
  fails.push("tables: wrapper/viewport classification is crossed");
if (tIssues.some((i) => /#neg-sticky/.test(i.el)))
  fails.push(`tables: working sticky header flagged: ${JSON.stringify(tIssues.filter((i) => /#neg-sticky/.test(i.el)))}`);
if (tIssues.some((i) => i.el.includes("#neg-table")))
  fails.push(`tables: healthy table flagged: ${JSON.stringify(tIssues.filter((i) => i.el.includes("#neg-table")))}`);
if (!JSON.stringify(tb.textSpill ?? []).includes("#spill-cell") || !JSON.stringify(tb.textSpill ?? []).includes("#t-spill"))
  fails.push(`textSpill: cell spill not attributed to its table: ${JSON.stringify(tb.textSpill ?? [])}`);
if (!/horizontalScroll\s.*800\(dark\)/.test(sweep) || /800\(light\)/.test(sweep) || sweep.split("\n").filter((l) => /^\s+horizontalScroll\s/.test(l)).length !== 1)
  fails.push(`sweep.mjs: expected one dark-only horizontalScroll line, got:\n${sweep}`);
if (!lockedRun.horizontalScrollLocked) fails.push("horizontalScrollLocked: overflow-x:hidden on <html> not detected");
if (result.horizontalScrollLocked) fails.push("horizontalScrollLocked: reported on a page whose scrollbar is visible");

if (fails.length) {
  console.error("detector selftest FAIL\n- " + fails.join("\n- "));
  process.exit(1);
}
console.log("detector selftest OK: 17 categories + shadow DOM + label casing + dropdowns (closed/open) + text spill + tables verified, 0 false positives, theme sweep, " + CHECKS.length + " behaviour checks (flag buggy page, quiet on fixed), write guard leaked 0 writes");
