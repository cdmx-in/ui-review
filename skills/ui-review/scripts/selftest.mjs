#!/usr/bin/env node
// Self-test for the detectors: run detect.js against fixtures/defects.html and
// detect-dropdown.js against fixtures/dropdowns.html via agent-browser, assert
// every seeded defect is found and no negative control is flagged.
// Usage: node scripts/selftest.mjs
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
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

const fails = [];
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
console.log("detector selftest OK: 17 categories + shadow DOM + label casing + dropdowns (closed/open) + text spill + tables verified, 0 false positives, theme sweep");
