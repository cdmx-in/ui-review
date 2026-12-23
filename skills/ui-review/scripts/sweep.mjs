#!/usr/bin/env node
// Theme x width sweep: runs detect.js on every page at every width in light and dark (and
// detect-motion.js once with and once without reduced-motion), screenshots each, and prints a one-screen summary (one line per page+category, with
// the widths/themes it appears at) instead of one JSON blob per capture.
// Usage: node sweep.mjs [--out DIR] [--widths 360,768,...] [--themes light,dark] [--full] [--no-shots] <url>...
// Uses the current agent-browser session (AGENT_BROWSER_SESSION) — log in first, see references/auth.md.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const [DETECT, MOTION, SETTLE] = ["detect.js", "detect-motion.js", "settle.js"].map((f) => readFileSync(join(here, f), "utf8"));
const SIZES = { 360: [800, "mobile"], 768: [1024, "tablet"], 1024: [768, "tablet-l"], 1280: [800, "laptop-s"], 1366: [768, "laptop"], 1920: [1080, "desktop"] };

const o = { widths: "360,768,1024,1280,1366,1920", themes: "light,dark", out: "", full: false, shots: true, urls: [] };
for (let a = process.argv.slice(2); a.length; ) {
  const x = a.shift();
  if (x === "--full") o.full = true;
  else if (x === "--no-shots") o.shots = false;
  else if (x === "--out" || x === "--widths" || x === "--themes") o[x.slice(2)] = a.shift();
  else o.urls.push(x);
}
if (!o.urls.length) { console.error("usage: node sweep.mjs [--out DIR] [--widths 360,768] [--themes light,dark] [--full] [--no-shots] <url>..."); process.exit(2); }
const widths = o.widths.split(",").map(Number), themes = o.themes.split(",");
const out = o.out || mkdtempSync(join(tmpdir(), "ui-sweep-"));
mkdirSync(out, { recursive: true });

// On Windows agent-browser is a .cmd, so it needs a shell: quote every argument, or cmd.exe acts on the
// & in a URL and splits a path at its spaces. Scripts always go through stdin for the same reason.
const win = process.platform === "win32";
const ab = (args, input) => execFileSync("agent-browser", win ? args.map((a) => `"${a}"`) : args, { input, encoding: "utf8", shell: win });
const evalJson = (code) => {
  const r = JSON.parse(ab(["eval", "--stdin"], code).trim());
  return typeof r === "string" ? JSON.parse(r) : r; // eval --stdin output is double-encoded
};
// a cold daemon inherits the first command's pipes and hangs execFileSync — warm it with ignored stdio
try { execFileSync("agent-browser", ["open", "about:blank"], { stdio: "ignore", shell: win }); } catch { /* warmup only */ }

// what a detect.js result counts as, per category (null = not a finding at this width)
const MOBILE = ["tinyTapTargets", "smallText"], TOUCH = "touchCheck"; // only meaningful on small screens
const findings = (r, w) => {
  const f = {};
  for (const [k, v] of Object.entries(r)) {
    if (["viewport", "pointerCoarse", "labelCasingTotal", "dropdowns", "tables", "fixedOverlays", "contrastUnknown", "capped"].includes(k)) continue;
    if ((MOBILE.includes(k) && w > 768) || (k === TOUCH && w > 1024)) continue;
    const n = typeof v === "boolean" ? +v : Array.isArray(v) ? v.length : 0;
    if (n) f[k] = { n: r.capped[k] ?? n, ex: v[0] };
  }
  if (r.tables?.issues.length) f.tables = { n: r.capped.tables ?? r.tables.issues.length, ex: r.tables.issues[0] };
  if (r.dropdowns?.truncated.length) f["dropdowns.truncated"] = { n: r.dropdowns.truncated.length, ex: r.dropdowns.truncated[0] };
  if (w <= 768 && r.fixedOverlays?.pct > 25) f.fixedOverlays = { n: r.fixedOverlays.pct, ex: r.fixedOverlays.bars[0] };
  return f;
};
const label = (e) => (typeof e === "object" ? [e.el ?? e.a ?? e.src ?? "", e.kind ?? ""].join(" ").trim() : "") || "";

const raw = [], shots = [];
// the query is part of the name, or ?tab=a and ?tab=b would overwrite each other's screenshots
const slug = (u) => ((new URL(u).pathname + new URL(u).search).slice(-80).replace(/\W+/g, "-").replace(/^-|-$/g, "") || "root");
for (const url of o.urls.map((u) => new URL(u).href)) { // normalised: a quote in a URL becomes %22
  const seen = new Map(); // category -> { n, ex, at: Map(width -> Set(theme)) }
  ab(["open", url]);
  // motion first: settle.js ends it. Reduced-motion is the second run, so anything left ignores the setting.
  const motion = [];
  ab(["set", "viewport", String(widths[0]), String(SIZES[widths[0]]?.[0] ?? 800)]);
  for (const reduced of [false, true]) {
    ab(["set", "media", themes[0], ...(reduced ? ["reduced-motion"] : [])]);
    ab(["reload"]);
    ab(["wait", "--load", "networkidle"]);
    const m = evalJson(MOTION);
    raw.push({ url, motion: reduced ? "reduced" : "normal", width: widths[0], result: m });
    const still = [...m.endless, ...m.scriptMoved];
    const lines = reduced ? { ignoresReducedMotion: still }
      : { overflowDuringMotion: m.overflowDuringMotion ? [`${m.overflowDuringMotion}px`] : [], layoutAnimated: m.layoutAnimated, flashing: m.endless.filter((e) => e.flash) };
    for (const [k, v] of Object.entries(lines)) if (v.length) motion.push(`   ${k.padEnd(22)} x${String(v.length).padEnd(3)} motion   ${label(v[0]) || v[0]}`);
  }
  for (const theme of themes) {
    ab(["set", "media", theme]);
    ab(["reload"]);
    ab(["wait", "--load", "networkidle"]);
    ab(["eval", "--stdin"], SETTLE);
    for (const w of widths) {
      const [h, name] = SIZES[w] ?? [800, `w${w}`];
      ab(["set", "viewport", String(w), String(h)]);
      ab(["wait", "300"]);
      const r = evalJson(DETECT);
      raw.push({ url, theme, width: w, bp: name, result: r });
      const f = findings(r, w);
      if (o.shots) {
        const file = join(out, `${slug(url)}-${name}-${theme}.png`);
        ab(["screenshot", ...(o.full ? ["--full"] : []), file]);
        if (Object.keys(f).length) shots.push(file);
      }
      for (const [cat, v] of Object.entries(f)) {
        const s = seen.get(cat) ?? { n: 0, ex: v.ex, at: new Map() };
        s.n = Math.max(s.n, v.n);
        s.at.set(w, (s.at.get(w) ?? new Set()).add(theme));
        seen.set(cat, s);
      }
    }
  }
  ab(["set", "media", "light"]);
  console.log(`\n== ${url}  (${widths.length} widths x ${themes.length} themes)`);
  if (!seen.size && !motion.length) console.log("   clean everywhere");
  for (const m of motion) console.log(m);
  for (const [cat, s] of [...seen].sort((a, b) => b[1].at.size - a[1].at.size)) {
    const where = widths.filter((w) => s.at.has(w)).map((w) => (s.at.get(w).size === themes.length ? w : `${w}(${[...s.at.get(w)]})`));
    const all = where.length === widths.length && where.every((x) => typeof x === "number") ? "all widths" : where.join(" ");
    console.log(`   ${cat.padEnd(22)} x${String(s.n).padEnd(3)} ${all}   ${label(s.ex).slice(0, 60)}`);
  }
}
writeFileSync(join(out, "sweep.json"), JSON.stringify(raw));
const touch = raw.some((x) => x.result.touchCheck?.length);
console.log(`\nraw: ${join(out, "sweep.json")}` + (o.shots ? `   shots with findings: ${shots.length}/${raw.filter((x) => x.theme).length} in ${out}` : ""));
if (touch) console.log("touchCheck = 24-43px targets: headless applies no touch rules (pointerCoarse=false) — verify on a device");
