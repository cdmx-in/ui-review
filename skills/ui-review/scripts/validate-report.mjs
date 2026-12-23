#!/usr/bin/env node
// Validates .ui-review/<slug>/report.json (shape SKILL.md "Report" defines).
// Zero dependencies. Exit 0 = valid, 1 = invalid (reasons on stderr).
//   node validate-report.mjs <report.json>      validate a report
//   node validate-report.mjs --self-test        prove the validator itself works
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const SEVERITIES = ["broken", "degraded", "polish"];
const MODES = ["standard", "thorough", "compare", "behaviour", "components"];
const BREAKPOINTS = ["mobile", "tablet", "tablet-l", "laptop-s", "laptop", "desktop", "all"];

export function validate(r) {
  const errs = [];
  const str = (v) => typeof v === "string" && v.trim() !== "";
  if (!r || typeof r !== "object") return ["report is not an object"];
  for (const k of ["url", "date"]) if (!str(r[k])) errs.push(`${k}: required string`);
  if (!MODES.includes(r.mode)) errs.push(`mode: must be one of ${MODES}`);
  if (!Array.isArray(r.findings)) return [...errs, "findings: required array"];

  const tally = { broken: 0, degraded: 0, polish: 0 };
  r.findings.forEach((f, i) => {
    const at = `findings[${i}]`;
    if (!SEVERITIES.includes(f?.severity)) errs.push(`${at}.severity: must be one of ${SEVERITIES}`);
    else tally[f.severity]++;
    if (!BREAKPOINTS.includes(f?.breakpoint)) errs.push(`${at}.breakpoint: must be one of ${BREAKPOINTS}`);
    for (const k of ["category", "selector", "fix"]) if (!str(f?.[k])) errs.push(`${at}.${k}: required string`);
  });

  // The CI gate trusts counts; a mismatch (or a missing count) must not pass.
  for (const s of SEVERITIES)
    if (r.counts?.[s] !== tally[s])
      errs.push(`counts.${s}: is ${r.counts?.[s]}, findings contain ${tally[s]}`);
  return errs;
}

if (process.argv[2] === "--self-test") {
  const f = { severity: "broken", breakpoint: "mobile", category: "horizontalScroll", selector: "div.hero", fix: "max-width:100%" };
  const ok = { url: "http://x", date: "2026-01-01", mode: "standard", counts: { broken: 1, degraded: 0, polish: 0 }, findings: [f] };
  assert.ok(validate(ok).length === 0, "valid report rejected");
  assert.ok(validate({ ...ok, counts: { broken: 0, degraded: 0, polish: 0 } }).length === 1, "count mismatch accepted");
  for (const mode of MODES) assert.ok(validate({ ...ok, mode }).length === 0, `mode ${mode} rejected`);
  assert.ok(validate({ ...ok, counts: undefined }).length === 3, "missing counts accepted");
  assert.ok(validate({ ...ok, findings: [{ ...f, severity: "bad" }] }).length >= 1, "bad severity accepted");
  assert.ok(validate({}).length > 0, "empty report accepted");
  console.log("validate-report self-test OK");
} else if (process.argv[2]) {
  let r;
  try { r = JSON.parse(readFileSync(process.argv[2], "utf8")); }
  catch (e) { console.error(`${process.argv[2]}: ${e.message}`); process.exit(1); }
  const errs = validate(r);
  if (errs.length) { console.error("report.json invalid:\n- " + errs.join("\n- ")); process.exit(1); }
  console.log(`report.json OK: ${r.counts.broken} broken, ${r.counts.degraded} degraded, ${r.counts.polish} polish`);
}
