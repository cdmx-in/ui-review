// ui-review open-dropdown inspector. Open a dropdown first (click select2/chosen/
// react-select/…, or type into an autocomplete), then run:
//   agent-browser eval --stdin < detect-dropdown.js
// Returns JSON: { count, popups: [ { popup, trigger, offscreen?, occluded?,
//   narrowerThanTrigger?, emptyMenu?, clippedOptions[], labelCasing[] } ] }
// Only keys that fired are present, so an empty popup entry means "healthy".
// count 0 = no open menu was found (open one, or the library isn't recognised).
// Closed menus are detect.js's job (it reports `dropdowns`); this is the open state.
(() => {
  const CAP = 15;
  const de = document.documentElement;
  const vw = de.clientWidth, vh = de.clientHeight;

  const sel = (el, noText) => {
    let s = el.tagName.toLowerCase();
    if (el.id) return s + "#" + el.id;
    if (el.classList.length) s += "." + [...el.classList].slice(0, 2).join(".");
    const t = noText ? "" : (el.textContent || "").trim().slice(0, 40);
    return t ? s + ` ("${t}")` : s;
  };
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return false;
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden" && s.opacity !== "0";
  };

  // ponytail: same casing rule as detect.js (eval --stdin runs each file standalone)
  const renderedCase = (t, tt) =>
    tt === "uppercase" ? t.toUpperCase() : tt === "lowercase" ? t.toLowerCase()
    : tt === "capitalize" ? t.replace(/(^|\s)(\p{L})/gu, (m, a, c) => a + c.toUpperCase()) : t;
  const badCasing = (raw, tt) => {
    const t = renderedCase(raw.replace(/\s+/g, " ").trim(), tt);
    if (!t || t.length > 40 || /^[^\p{L}\d]*\d/u.test(t) || /^[@#\/.]/.test(t) || /@|:\/\//.test(t)) return null;
    const first = (t.match(/\p{L}/u) || [""])[0];
    return first && first !== first.toUpperCase() ? t : null;
  };

  const POPUP = "[role=listbox],.select2-dropdown,.chosen-drop,.selectize-dropdown,.ts-dropdown,.choices__list--dropdown,.ant-select-dropdown,.vs__dropdown-menu,.p-dropdown-panel,.MuiAutocomplete-popper,.MuiMenu-paper,.ui-autocomplete,.tt-menu,.dropdown-menu.show";
  const found = [...document.querySelectorAll(POPUP)].filter(vis);
  const popups = found.filter((p) => !found.some((q) => q !== p && q.contains(p))); // outermost only

  // trigger = whatever points at the popup (or one of its listboxes) via
  // aria-controls / aria-owns; else the expanded element; else the focused one
  const triggerFor = (p) => {
    const ids = [p.id, ...[...p.querySelectorAll("[role=listbox][id]")].map((e) => e.id)].filter(Boolean);
    for (const id of ids) {
      const t = document.querySelector(`[aria-controls~="${CSS.escape(id)}"],[aria-owns~="${CSS.escape(id)}"]`);
      if (t) return t;
    }
    const t = document.querySelector('[aria-expanded="true"]') || document.activeElement;
    return t && t !== document.body ? t : null;
  };
  // react-select's focusable <input> is ~2px wide; climb to the box the user sees
  const boxOf = (t) => {
    let e = t;
    for (let i = 0; i < 3 && e.getBoundingClientRect().width < 60 && e.parentElement; i++) e = e.parentElement;
    return e;
  };

  const results = popups.map((p) => {
    const r = p.getBoundingClientRect();
    const t = triggerFor(p);
    const out = { popup: sel(p, true), trigger: t ? sel(t, true) : null, clippedOptions: [], labelCasing: [] };

    // pushed off the side of the screen
    if (r.left < -1 || r.right > vw + 1) {
      out.offscreen = { left: Math.round(r.left), right: Math.round(r.right), viewport: vw };
    }

    let opts = [...p.querySelectorAll("[role=option]")].filter(vis);
    if (!opts.length) opts = [...p.querySelectorAll("li,.option")].filter(vis);

    // clipped/covered: hit-test the first options. If the element painted at an
    // option's centre isn't part of the popup, an overflow:hidden ancestor
    // (modal, table, card) or another layer is hiding the menu.
    const host = p.getRootNode().host;
    const inside = (n) => !!n && (p.contains(n) || (host && host.contains(n)));
    const sample = (opts.length ? opts.filter((o) => {
      const b = o.getBoundingClientRect();
      return b.top >= r.top - 1 && b.bottom <= r.bottom + 1;   // skip options scrolled out of the list
    }).slice(0, 3) : [p]);
    let bad = 0, total = 0, cover = null;
    for (const e of sample) {
      const b = e.getBoundingClientRect();
      const x = b.left + b.width / 2, y = b.top + b.height / 2;
      if (x < 0 || y < 0 || x >= vw || y >= vh) continue;      // can't hit-test off-screen
      total++;
      const hit = document.elementFromPoint(x, y);
      if (!inside(hit)) { bad++; cover = cover || hit; }
    }
    if (bad) out.occluded = { points: `${bad}/${total}`, coveredBy: cover ? sel(cover, true) : null };

    const tb = t && boxOf(t).getBoundingClientRect();
    if (tb && r.width < tb.width - 2) {
      out.narrowerThanTrigger = { popup: Math.round(r.width), trigger: Math.round(tb.width) };
    }
    if (!opts.length && !p.textContent.trim()) out.emptyMenu = true;

    for (const o of opts.slice(0, 200)) {
      if (out.clippedOptions.length < CAP) {
        const cut = [o, ...o.querySelectorAll("*")].find((e) =>
          e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible");
        if (cut) out.clippedOptions.push({ el: sel(o), scroll: cut.scrollWidth, client: cut.clientWidth });
      }
      const text = badCasing(o.textContent, getComputedStyle(o).textTransform);
      if (text && out.labelCasing.length < CAP) out.labelCasing.push({ el: sel(o, true), text: text.slice(0, 40) });
    }
    return out;
  });

  return JSON.stringify({ count: results.length, popups: results });
})()
