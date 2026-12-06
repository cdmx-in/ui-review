// ui-review in-page defect detector. Run via: agent-browser eval --stdin < detect.js
// Returns JSON: { viewport, viewportMetaMissing, horizontalScroll, offenders,
//                 clippedText, overlaps, tinyTapTargets, brokenImages,
//                 distortedImages, overflowingMedia, smallText, wrappedControls,
//                 placeholderText, fixedOverlays, labelCasing (+ labelCasingTotal),
//                 dropdowns { count, kinds, list, truncated },
//                 textSpill, horizontalScrollLocked, tables { count, issues } }
// Pierces open shadow roots. Closed shadow roots and iframes are unreachable.
// Open dropdown menus are a separate step: scripts/detect-dropdown.js.
(() => {
  const CAP = 15; // max findings per category, keeps output readable
  const de = document.documentElement;
  const vw = de.clientWidth, vh = de.clientHeight;

  const sel = (el, noText) => {
    let s = el.tagName.toLowerCase();
    if (el.id) return s + "#" + el.id;
    if (el.classList.length) s += "." + [...el.classList].slice(0, 2).join(".");
    const t = noText ? "" : (el.textContent || "").trim().slice(0, 40);
    return t ? s + ` ("${t}")` : s;
  };

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    // 1x1 box = the sr-only / visually-hidden / skip-link pattern: never seen
    // by sighted users, so it must not count as clipped or as a tiny target
    if (r.width <= 1 && r.height <= 1) return false;
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden" && s.opacity !== "0";
  };

  const issues = {
    viewport: vw + "x" + vh,
    viewportMetaMissing: !document.querySelector("meta[name=viewport]"),
    horizontalScroll: de.scrollWidth > de.clientWidth + 1,
    offenders: [], clippedText: [], overlaps: [], tinyTapTargets: [],
    brokenImages: [], distortedImages: [], overflowingMedia: [],
    smallText: [], wrappedControls: [], placeholderText: [],
    labelCasing: [], labelCasingTotal: 0,
    dropdowns: { count: 0, kinds: [], list: [], truncated: [] },
    textSpill: [], horizontalScrollLocked: false,
    tables: { count: 0, issues: [] },
  };
  // page scrolls sideways in the layout but overflow-x:hidden on html/body hides
  // the bar — content past the edge is then unreachable, not merely scrollable
  const locked = (e) => /^(hidden|clip)$/.test(getComputedStyle(e).overflowX);
  issues.horizontalScrollLocked = issues.horizontalScroll && (locked(de) || locked(document.body));
  const TABLE_SEL = "table,[role=table],[role=grid]";
  const spills = []; // every spilling text box (textSpill itself is capped); tables aggregate from here

  // Label casing: pills/badges/chips/status cells and <option>s must start with
  // a capital (Title or Sentence case) or be ALL CAPS — which is the same test
  // as "first letter is not a lowercase letter". Judged on RENDERED text, so
  // text-transform:uppercase on "active" passes and text-transform:lowercase
  // on "Active" fails. Skips numbers ("3 new"), handles, emails and URLs.
  // ponytail: duplicated in detect-dropdown.js — eval --stdin runs each file standalone.
  const renderedCase = (t, tt) =>
    tt === "uppercase" ? t.toUpperCase() : tt === "lowercase" ? t.toLowerCase()
    : tt === "capitalize" ? t.replace(/(^|\s)(\p{L})/gu, (m, a, c) => a + c.toUpperCase()) : t;
  const badCasing = (raw, tt) => {
    const t = renderedCase(raw.replace(/\s+/g, " ").trim(), tt);
    if (!t || t.length > 40 || /^[^\p{L}\d]*\d/u.test(t) || /^[@#\/.]/.test(t) || /@|:\/\//.test(t)) return null;
    const first = (t.match(/\p{L}/u) || [""])[0];
    return first && first !== first.toUpperCase() ? t : null;
  };
  const addCasing = (el, text, kind) => {
    issues.labelCasingTotal++;
    if (issues.labelCasing.length < CAP) issues.labelCasing.push({ el, text: text.slice(0, 40), kind });
  };
  // pill-like = class says so (badge/pill/chip/tag/status/…), or a short,
  // rounded, filled, non-interactive box (Tailwind pills carry no such class)
  const PILL_RE = /badge|pill|chip|lozenge|status|choice|multi-?value|(^|[-_\s])tag([-_\s]|$)/i;
  const isPill = (el, s, r, text) => {
    if (text.length > 30 || text.split(" ").length > 4) return false;
    if (PILL_RE.test(el.getAttribute("class") || "") || el.getAttribute("role") === "status") return true;
    if (el.matches("a,button,input,select,textarea,label,[role=button],[role=link],[role=tab],[role=menuitem]")) return false;
    const bg = s.backgroundColor;
    return bg !== "transparent" && !/,\s*0\)$/.test(bg) &&
      (parseFloat(s.borderTopLeftRadius) || 0) >= 4 && r.height <= 40;
  };

  // dropdown widgets: native <select>, aria comboboxes, and the usual beautified
  // libraries (select2, chosen, selectize, tom-select, choices, antd, mui, …)
  const DD_TRIGGER = "select,[role=combobox],input[list],.select2-selection,.chosen-single,.chosen-choices,.selectize-input,.ts-control,.choices__inner,.ant-select-selector,.vs__dropdown-toggle,.p-dropdown,.MuiAutocomplete-root";
  const DD_ROOT = ".select2,.select2-container,.chosen-container,.selectize-control,.ts-wrapper,.choices,.ant-select,.MuiAutocomplete-root,.MuiSelect-root,.vs__dropdown-toggle,.p-dropdown,[class*=react-select],[role=combobox]";
  const DD_KINDS = [["select2", ".select2-container"], ["chosen", ".chosen-container"], ["selectize", ".selectize-control"],
    ["tom-select", ".ts-wrapper"], ["choices.js", ".choices"], ["antd", ".ant-select"], ["react-select", "[class*=react-select]"],
    ["mui", ".MuiAutocomplete-root,.MuiSelect-root"], ["vue-select", ".vs__dropdown-toggle"], ["primevue", ".p-dropdown"],
    ["datalist", "input[list]"], ["native-select", "select"]];

  // No leading \b on [object Object]: "[" is a non-word char, so \b would only
  // match when a word char precedes it ("Total: [object Object]" slipped by).
  const PLACEHOLDER_RE = /\b[Ll]orem [Ii]psum\b|\bundefined\b|\bNaN\b|\[object Object\]|\bTODO:/;

  const rtl = getComputedStyle(de).direction === "rtl";
  // A non-positioned element inside an overflow:hidden/auto/scroll ancestor
  // can't widen the page, so it isn't a scroll offender. Absolute/fixed ones
  // may escape their ancestor, so those still count.
  // ponytail: doesn't check whether an absolute element's containing block is
  // inside the overflow box (that would clip it too); over-reports, never hides.
  const scrollBoxed = (el) => {
    if (/^(absolute|fixed)$/.test(getComputedStyle(el).position)) return false;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement)
      if (getComputedStyle(p).overflowX !== "visible") return true;
    return false;
  };

  // walk the DOM including open shadow roots (web-component UIs are invisible
  // to a plain querySelectorAll)
  const collectAll = (root, out) => {
    for (const el of root.querySelectorAll("*")) {
      out.push(el);
      if (el.shadowRoot) collectAll(el.shadowRoot, out);
    }
    return out;
  };
  const everything = collectAll(document.body, []);
  const all = everything.filter(visible);
  const textLeaves = [];

  for (const el of all) {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    const hasText = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());

    // elements poking past the viewport edge (cause of horizontal scroll).
    // The left edge only scrolls in RTL; off-screen skip links etc. in LTR don't.
    if (issues.horizontalScroll && issues.offenders.length < CAP &&
        (r.right > vw + 1 || (rtl && r.left < -1)) && !scrollBoxed(el)) {
      issues.offenders.push({ el: sel(el), left: Math.round(r.left), right: Math.round(r.right) });
    }

    if (hasText) {
      textLeaves.push({ el, r });

      // text clipped without ellipsis (horizontal or vertical)
      const clipX = el.scrollWidth > el.clientWidth + 2 &&
        (s.overflowX === "hidden" || s.overflowX === "clip") && s.textOverflow !== "ellipsis";
      const clipY = el.scrollHeight > el.clientHeight + 4 &&
        (s.overflowY === "hidden" || s.overflowY === "clip") && s.webkitLineClamp === "none";
      if ((clipX || clipY) && issues.clippedText.length < CAP) {
        issues.clippedText.push({ el: sel(el), axis: clipX ? "x" : "y",
          scroll: clipX ? el.scrollWidth : el.scrollHeight,
          client: clipX ? el.clientWidth : el.clientHeight });
      }

      if (parseFloat(s.fontSize) < 12 && issues.smallText.length < CAP) {
        issues.smallText.push({ el: sel(el), fontSize: s.fontSize });
      }

      // dev leakage: lorem ipsum, undefined, NaN, [object Object], TODO:
      // own text nodes only — textContent would also flag every ancestor
      const txt = [...el.childNodes].filter(n => n.nodeType === 3)
        .map(n => n.textContent).join(" ").replace(/\s+/g, " ").trim().slice(0, 200);
      if (PLACEHOLDER_RE.test(txt) && issues.placeholderText.length < CAP) {
        issues.placeholderText.push({ el: sel(el), text: txt.slice(0, 80) });
      }

      // text wider than its own box with overflow:visible spills over its neighbours
      // (long unbroken strings in narrow cells/cards). Inline boxes have no box.
      if (s.display !== "inline" && s.overflowX === "visible") {
        let edge = rtl ? Infinity : -Infinity;
        for (const n of el.childNodes) {
          if (n.nodeType !== 3 || !n.textContent.trim()) continue;
          const nr = document.createRange();
          nr.selectNodeContents(n);
          const b = nr.getBoundingClientRect();
          edge = rtl ? Math.min(edge, b.left) : Math.max(edge, b.right);
        }
        const px = rtl ? r.left - edge : edge - r.right;
        if (px > 1) {
          const rec = { el: sel(el), text: txt.slice(0, 40), px: Math.round(px) };
          const tbl = el.closest(TABLE_SEL);
          if (tbl) rec.table = sel(tbl, true);
          spills.push({ tbl, rec });
          if (issues.textSpill.length < CAP) issues.textSpill.push(rec);
        }
      }

      if (isPill(el, s, r, txt)) {
        const bad = badCasing(txt, s.textTransform);
        if (bad) addCasing(sel(el), bad, "pill");
      }

      // dropdown value cut off with an ellipsis (clippedText skips ellipsis on purpose;
      // for a selected value the lost tail is usually the meaningful part)
      if (s.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1 &&
          !el.matches("input,textarea") && el.closest(DD_ROOT) && issues.dropdowns.truncated.length < CAP) {
        issues.dropdowns.truncated.push({ el: sel(el), text: txt.slice(0, 40), scroll: el.scrollWidth, client: el.clientWidth });
      }
    }
  }

  // tables: what happens to them as the viewport shrinks
  const scrollAncestor = (el) => {
    for (let p = el.parentElement; p && p !== document.body && p !== de; p = p.parentElement) {
      const o = getComputedStyle(p).overflowX;
      if (o !== "visible") return { p, o };
    }
    return null;
  };
  for (const T of all.filter((e) => e.matches(TABLE_SEL))) {
    const r = T.getBoundingClientRect();
    const out = issues.tables;
    const add = (kind, extra) => { if (out.issues.length < CAP) out.issues.push({ el: sel(T, true), kind, ...extra }); };
    out.count++;

    const anc = scrollAncestor(T);
    if (anc && /^(hidden|clip)$/.test(anc.o)) {
      const ar = anc.p.getBoundingClientRect();   // a non-scrolling box cuts the table off: columns unreachable
      if (r.right > ar.right + 1) add("clippedByAncestor", { by: sel(anc.p, true), tableRight: Math.round(r.right), boxRight: Math.round(ar.right) });
    } else if (anc) {                              // scroll wrapper: the accepted pattern, but still a sideways-scroll table
      if (anc.p.scrollWidth > anc.p.clientWidth + 1) add("scrollWrapped", { wrapper: sel(anc.p, true), table: Math.round(r.width), visible: anc.p.clientWidth });
    } else if (r.right > vw + 1) {
      add(issues.horizontalScrollLocked ? "clippedByAncestor" : "viewportOverflow",
        { right: Math.round(r.right), viewport: vw, ...(issues.horizontalScrollLocked && { by: "page overflow-x:hidden" }) });
    } else if (T.parentElement) {                  // fits the screen but pokes out of its card/panel
      const pr = T.parentElement.getBoundingClientRect();
      if (pr.right < r.right - 1 && getComputedStyle(T.parentElement).overflowX === "visible")
        add("escapesContainer", { container: sel(T.parentElement, true), tableRight: Math.round(r.right), containerRight: Math.round(pr.right) });
    }

    const cols = T.tagName === "TABLE" ? Math.max(0, ...[...T.rows].map((rw) => rw.cells.length)) : 0;
    if (cols >= 4 && r.width / cols < 48) add("denseColumns", { columns: cols, avgPx: Math.round(r.width / cols) });

    const mine = spills.filter((x) => x.tbl === T);
    if (mine.length) add("cellSpill", { cells: mine.length, maxPx: Math.max(...mine.map((x) => x.rec.px)), example: mine[0].rec.el });

    // crushed column: text-only cell whose text wraps to ~1-3 characters per line
    for (const c of T.querySelectorAll("td,th")) {
      const txt = c.textContent.replace(/\s+/g, " ").trim();
      if (txt.length < 8 || c.querySelector("img,svg,canvas,video,input,select,textarea,button,iframe") || !visible(c)) continue;
      const rg = document.createRange();
      rg.selectNodeContents(c);
      const cs = getComputedStyle(c);
      const lines = Math.round(rg.getBoundingClientRect().height / (parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2));
      if (lines >= 3 && txt.length / lines < 4) {
        add("crushedColumn", { cell: sel(c), width: Math.round(c.getBoundingClientRect().width), lines, chars: txt.length });
        break;
      }
    }
  }

  // <option>s, including a select2/chosen-hidden backing <select> and <datalist>s
  // (autocomplete suggestions) — their data is in the DOM even while the menu is closed
  for (const o of everything.filter(e => e.tagName === "OPTION")) {
    const bad = badCasing(o.textContent.trim() || o.value, getComputedStyle(o).textTransform);
    if (bad) addCasing(sel(o.closest("select,datalist") || o, true) + " option", bad, "option");
  }

  const ctx = document.createElement("canvas").getContext("2d");
  const triggers = [];
  for (const el of all) if (el.matches(DD_TRIGGER) && !triggers.some(t => t.contains(el))) triggers.push(el);
  for (const t of triggers) {
    const s = getComputedStyle(t);
    // custom combobox boxes aren't covered by the tap-target loop below (react-select's
    // 2px-wide inner <input> is a layout detail, not a target, so inputs are skipped)
    const r = t.getBoundingClientRect();
    if (!t.matches("select,input,textarea,button,a") && issues.tinyTapTargets.length < CAP && (r.width < 24 || r.height < 24)) {
      issues.tinyTapTargets.push({ el: sel(t), size: Math.round(r.width) + "x" + Math.round(r.height) });
    }
    // native select: the OS draws the text, so measure it against the room left of the arrow
    if (t.tagName === "SELECT" && !t.multiple && t.selectedOptions[0] && issues.dropdowns.truncated.length < CAP) {
      ctx.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      const text = t.selectedOptions[0].textContent.trim();
      const room = t.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - 20; // 20 ≈ native arrow
      if (ctx.measureText(text).width > room + 1) {
        issues.dropdowns.truncated.push({ el: sel(t, true), text: text.slice(0, 40), scroll: Math.round(ctx.measureText(text).width), client: Math.round(room) });
      }
    }
  }
  issues.dropdowns.count = triggers.length;
  issues.dropdowns.kinds = [...new Set(triggers.map(t =>
    (DD_KINDS.find(([, q]) => t.closest(q)) || [t.tagName === "SELECT" ? "native-select" : "combobox"])[0]))];
  issues.dropdowns.list = triggers.slice(0, 10).map(t => sel(t, true));

  // interactive elements: tap-target size + unintended multi-line wrapping
  for (const el of everything.filter(e => e.matches("a,button,input:not([type=hidden]),select,textarea,[role=button],[role=link]"))) {
    if (!visible(el)) continue;
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();

    // tap targets < 24px (WCAG 2.5.8); inline links inside prose are exempt
    if (issues.tinyTapTargets.length < CAP &&
        !(el.tagName === "A" && s.display === "inline") &&
        (r.width < 24 || r.height < 24)) {
      issues.tinyTapTargets.push({ el: sel(el), size: Math.round(r.width) + "x" + Math.round(r.height) });
    }

    // button/link text wrapped onto 2+ lines (usually a squeezed layout);
    // measure actual text rects, not element height — fixed-height icon+label
    // buttons (h-11 etc.) are single-line despite being tall
    if (issues.wrappedControls.length < CAP && (el.tagName === "BUTTON" || el.tagName === "A") &&
        s.display !== "inline" && el.textContent.trim()) {
      const lh = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.2;
      const range = document.createRange();
      range.selectNodeContents(el);
      const tops = [...range.getClientRects()].filter(x => x.width > 1 && x.height > 1).map(x => x.top);
      range.detach();
      if (tops.length && Math.max(...tops) - Math.min(...tops) > lh * 0.8) {
        issues.wrappedControls.push({ el: sel(el), height: Math.round(r.height) });
      }
    }
  }

  for (const img of everything.filter(e => e.tagName === "IMG")) {
    if (img.complete && img.naturalWidth === 0 && img.src && issues.brokenImages.length < CAP) {
      issues.brokenImages.push({ src: img.src.slice(0, 120) });
    }
    if (!visible(img)) continue;
    const r = img.getBoundingClientRect();

    // stretched/squashed: rendered aspect ratio off from natural by >3%
    if (img.naturalWidth > 0 && r.width > 20 && r.height > 20 &&
        getComputedStyle(img).objectFit === "fill" && issues.distortedImages.length < CAP) {
      const natural = img.naturalWidth / img.naturalHeight;
      const rendered = r.width / r.height;
      if (Math.abs(natural - rendered) / natural > 0.03) {
        issues.distortedImages.push({ el: sel(img),
          natural: img.naturalWidth + "x" + img.naturalHeight,
          rendered: Math.round(r.width) + "x" + Math.round(r.height) });
      }
    }

    const p = img.parentElement;
    if (p && issues.overflowingMedia.length < CAP) {
      const pr = p.getBoundingClientRect();
      if (r.width - pr.width > 4) {
        issues.overflowingMedia.push({ el: sel(img), width: Math.round(r.width), container: Math.round(pr.width) });
      }
    }
  }

  // viewport area covered by fixed/sticky bars (headers, cookie banners,
  // bottom navs) — flag >25% on mobile/tablet as degraded
  // ponytail: plain area sum of outermost bars, not a rect union — stacked
  // bars rarely overlap each other
  const bars = [];
  for (const el of all) {
    const s = getComputedStyle(el);
    if (s.position !== "fixed" && s.position !== "sticky") continue;
    if (bars.some(b => b.el.contains(el))) continue;
    const r = el.getBoundingClientRect();
    const w = Math.min(r.right, vw) - Math.max(r.left, 0);
    const h = Math.min(r.bottom, vh) - Math.max(r.top, 0);
    if (w > 0 && h > 0) bars.push({ el, area: w * h });
  }
  issues.fixedOverlays = {
    pct: Math.round(100 * bars.reduce((a, b) => a + b.area, 0) / (vw * vh)),
    bars: bars.filter(b => b.area / (vw * vh) > 0.05).slice(0, CAP)
      .map(b => ({ el: sel(b.el), pct: Math.round(100 * b.area / (vw * vh)) })),
  };

  // overlapping text elements (skip ancestor/descendant pairs)
  // ponytail: O(n²) capped at 300 leaves; spatial index if pages get huge
  const leaves = textLeaves.slice(0, 300);
  outer:
  for (let i = 0; i < leaves.length; i++) {
    for (let j = i + 1; j < leaves.length; j++) {
      if (issues.overlaps.length >= CAP) break outer;
      const a = leaves[i], b = leaves[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (x <= 0 || y <= 0) continue;
      const overlap = x * y;
      const smaller = Math.min(a.r.width * a.r.height, b.r.width * b.r.height);
      if (smaller > 0 && overlap / smaller > 0.3) {
        issues.overlaps.push({ a: sel(a.el), b: sel(b.el) });
      }
    }
  }

  return JSON.stringify(issues);
})()
