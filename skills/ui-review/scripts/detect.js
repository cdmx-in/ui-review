// ui-review in-page defect detector. Run via: agent-browser eval --stdin < detect.js
// Returns JSON: { viewport, viewportMetaMissing, horizontalScroll, offenders,
//                 clippedText, overlaps, tinyTapTargets, brokenImages,
//                 distortedImages, overflowingMedia, smallText, wrappedControls,
//                 placeholderText, fixedOverlays, labelCasing (+ labelCasingTotal),
//                 dropdowns { count, kinds, list, truncated },
//                 textSpill, horizontalScrollLocked, tables { count, issues },
//                 scrollBoxes, truncatedText, touchCheck, pointerCoarse, longLists, noFilter,
//                 emptySelection, internalErrors, invalidJson, statusMismatch,
//                 clippedPlaceholder, invisibleContent, overlayCutOff, coveredControls,
//                 misaligned, squashedRound, lowContrast (+ contrastUnknown),
//                 capped { category: real total, for every list cut to 15 entries } }
// Scrolls through the page and back (hit-testing only works on screen); changes nothing else.
// Pierces open shadow roots. Closed shadow roots and iframes are unreachable.
// Open dropdown menus are a separate step: scripts/detect-dropdown.js.
(() => {
  const CAP = 15; // max findings per category, keeps output readable
  const de = document.documentElement;
  const vw = de.clientWidth, vh = de.clientHeight;
  const rtl = getComputedStyle(de).direction === "rtl";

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
    // covers ancestors: a closed menu faded to opacity:0 hides its children, whose own opacity is still 1
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    // sr-only variants that aren't 1x1: clip:rect(0,0,0,0) / clip-path:inset(50%)
    if (s.clip === "rect(0px, 0px, 0px, 0px)" || s.clipPath === "inset(50%)") return false;
    // parked beyond the page's top/left edge (skip links at left:-9999px / top:-40px):
    // unreachable by scrolling, so never seen. Page coordinates, so scroll position doesn't matter.
    return !(r.bottom + scrollY <= 0 || (rtl ? r.left + scrollX >= vw : r.right + scrollX <= 0));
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
    scrollBoxes: [], truncatedText: [], touchCheck: [], longLists: [], noFilter: [],
    emptySelection: [], internalErrors: [], invalidJson: [], statusMismatch: [],
    clippedPlaceholder: [], invisibleContent: [], overlayCutOff: [], coveredControls: [],
    misaligned: [], squashedRound: [], lowContrast: [], contrastUnknown: 0, capped: {},
    // headless Chrome never applies touch rules (@media (pointer:coarse), hover:none)
    pointerCoarse: matchMedia("(pointer: coarse)").matches,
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
    issues.labelCasing.push({ el, text: text.slice(0, 40), kind });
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

  const up = (el) => el.parentElement || el.getRootNode().host || null;

  // box of el's own text nodes (null = nothing rendered). An element's box is often far larger
  // than its text, so the cut / spill / overlap checks compare the text itself.
  const textRects = (el) => [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).flatMap((n) => {
    const g = document.createRange();
    g.selectNodeContents(n);
    return [...g.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
  });
  const union = (rs) => rs.length ? { left: Math.min(...rs.map((r) => r.left)), top: Math.min(...rs.map((r) => r.top)),
    right: Math.max(...rs.map((r) => r.right)), bottom: Math.max(...rs.map((r) => r.bottom)) } : null;

  // What el's overflow-clipping ancestors leave of `from`: { box (null = nothing), cut }, where
  // cut.x / cut.y name the first overflow:hidden ancestor that cuts it and by how many px.
  // A scroller ends the walk on its axis: what it hides can be scrolled to.
  const clip = (el, from) => {
    const b = { left: from.left, top: from.top, right: from.right, bottom: from.bottom };
    const cut = {}, reachable = {};
    let pos = getComputedStyle(el).position;
    for (let p = up(el); p && p !== document.body && p !== de; p = up(p)) {
      const s = getComputedStyle(p);
      // an absolute/fixed box is only clipped from its containing block upwards
      if (s.transform === "none" && (pos === "fixed" || (pos === "absolute" && s.position === "static"))) continue;
      pos = s.position;
      if (s.display === "inline" || s.display === "contents" || (s.overflowX === "visible" && s.overflowY === "visible")) continue;
      const r = p.getBoundingClientRect();
      for (const [axis, lo, hi, o] of [["x", "left", "right", s.overflowX], ["y", "top", "bottom", s.overflowY]]) {
        if (o === "visible") continue;
        const px = Math.max(r[lo] - b[lo], b[hi] - r[hi]);
        if (/auto|scroll/.test(o)) reachable[axis] = true;
        else if (px > 0 && !reachable[axis]) cut[axis] ??= { by: p, px };
        b[lo] = Math.max(b[lo], r[lo]);
        b[hi] = Math.min(b[hi], r[hi]);
      }
    }
    return { box: b.right > b.left && b.bottom > b.top ? b : null, cut };
  };
  // is el on a carousel/ticker track inside box? (a sibling on the way up is parked fully outside it)
  const onTrack = (el, box) => {
    const b = box.getBoundingClientRect();
    for (let p = el; p && p !== box; p = up(p))
      if ([...(p.parentElement?.children ?? [])].some((c) => {
        const r = c.getBoundingClientRect();
        return r.width > 0 && (r.left >= b.right - 1 || r.right <= b.left + 1);
      })) return true;
    return false;
  };
  // the outermost fixed/sticky layer el lives in, or null. Two different layers over each other (a cookie
  // banner above a sticky sidebar) are stacked by design, like a bar over scrolling content.
  const layerOf = (el) => { let top = null; for (let p = el; p; p = up(p)) if (/^(fixed|sticky)$/.test(getComputedStyle(p).position)) top = p; return top; };

  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const textWidth = (text, s) => {
    ctx.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    return ctx.measureText(text).width + text.length * (parseFloat(s.letterSpacing) || 0);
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
  const textLeaves = [];           // { el, r: the visible part of its text, lines, fixed }
  const cutBy = new Set(), spilled = new Set();

  for (const el of all) {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    const hasText = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());

    // elements poking past the viewport edge (cause of horizontal scroll).
    // The left edge only scrolls in RTL; off-screen skip links etc. in LTR don't.
    if (issues.horizontalScroll &&
        (r.right > vw + 1 || (rtl && r.left < -1)) && !scrollBoxed(el)) {
      issues.offenders.push({ el: sel(el), left: Math.round(r.left), right: Math.round(r.right) });
    }

    // scrollable box whose content is wider than it: the hidden part is reachable only by
    // scrolling that box (month grids, kanban boards, wide cards) — page-level checks miss it
    if (/^(auto|scroll)$/.test(s.overflowX) && !el.matches("input,textarea,select") &&
        el.scrollWidth > el.clientWidth + 1) {
      issues.scrollBoxes.push({ el: sel(el, true), hidden: el.scrollWidth - el.clientWidth,
        scroll: el.scrollWidth, client: el.clientWidth, ...(el.querySelector(TABLE_SEL) && { table: true }) });
    }

    if (hasText) {
      const lines = textRects(el), t = union(lines);
      let cut = {};
      if (t) {
        // start from what el's own overflow leaves, so a tidy ellipsis isn't blamed on its parent
        const own = { left: s.overflowX === "visible" ? t.left : Math.max(t.left, r.left), right: s.overflowX === "visible" ? t.right : Math.min(t.right, r.right),
          top: s.overflowY === "visible" ? t.top : Math.max(t.top, r.top), bottom: s.overflowY === "visible" ? t.bottom : Math.min(t.bottom, r.bottom) };
        const c = clip(el, own);
        if (c.box) { cut = c.cut; textLeaves.push({ el, r: c.box, lines, fixed: layerOf(el) }); } // fixed: in a pinned bar, see overlaps
      }

      // text clipped without ellipsis (horizontal or vertical)
      const clipX = el.scrollWidth > el.clientWidth + 2 &&
        (s.overflowX === "hidden" || s.overflowX === "clip") && s.textOverflow !== "ellipsis";
      const clipY = el.scrollHeight > el.clientHeight + 4 &&
        (s.overflowY === "hidden" || s.overflowY === "clip") && s.webkitLineClamp === "none";
      if ((clipX || clipY)) {
        issues.clippedText.push({ el: sel(el), axis: clipX ? "x" : "y",
          scroll: clipX ? el.scrollWidth : el.scrollHeight,
          client: clipX ? el.clientWidth : el.clientHeight });
      }

      // text in a child, cut by a fixed-size overflow:hidden ancestor (a card, a panel). One entry per ancestor.
      for (const axis of clipX || clipY ? [] : ["y", "x"]) {
        const c = cut[axis];
        if (!c || cutBy.has(c.by) || c.px <= Math.max(4, parseFloat(s.fontSize) / 4)) continue;
        const cs = getComputedStyle(c.by);
        if (axis === "y" ? cs.webkitLineClamp !== "none" : (cs.textOverflow === "ellipsis" && s.display === "inline") || onTrack(el, c.by)) continue;
        cutBy.add(c.by);
        issues.clippedText.push({ el: sel(c.by, true), axis, text: el.textContent.trim().slice(0, 40), cut: Math.round(c.px),
          scroll: axis === "x" ? c.by.scrollWidth : c.by.scrollHeight, client: axis === "x" ? c.by.clientWidth : c.by.clientHeight });
      }

      if (parseFloat(s.fontSize) < 12) {
        issues.smallText.push({ el: sel(el), fontSize: s.fontSize });
      }

      // dev leakage: lorem ipsum, undefined, NaN, [object Object], TODO:
      // own text nodes only — textContent would also flag every ancestor
      const txt = [...el.childNodes].filter(n => n.nodeType === 3)
        .map(n => n.textContent).join(" ").replace(/\s+/g, " ").trim().slice(0, 200);
      if (PLACEHOLDER_RE.test(txt)) {
        issues.placeholderText.push({ el: sel(el), text: txt.slice(0, 80) });
      }

      // text wider than its own box with overflow:visible spills over its neighbours
      // (long unbroken strings in narrow cells/cards). Inline boxes have no box.
      // A label in a child (<button><span>) is measured against the control, and other inline
      // text against the block it sits in, because the child's own box simply grows with the text.
      const past = (box) => { const b = box.getBoundingClientRect(); return rtl ? b.left - t.left : t.right - b.right; };
      let box = s.display !== "inline" ? el : null;
      if (t && s.overflowX === "visible" && !(box && past(box) > 1)) {
        box = el.parentElement?.closest("a,button,[role=button],[role=tab]");
        if (!box || getComputedStyle(box).display === "inline") {
          box = null;
          if (s.display === "inline") for (box = up(el); box && getComputedStyle(box).display === "inline"; ) box = up(box);
        }
        for (let p = el; box && p !== box; p = up(p)) { // only when nothing on the way clips it or takes it out of the flow
          const ps = getComputedStyle(p);
          if (ps.overflowX !== "visible" || ps.transform !== "none" || /^(absolute|fixed)$/.test(ps.position)) box = null;
        }
      }
      if (t && box && box !== document.body && getComputedStyle(box).overflowX === "visible" && !spilled.has(box) && !(cut.x && cutBy.has(cut.x.by))) {
        const px = past(box);
        if (px > 2) {
          spilled.add(box);
          const rec = { el: sel(box), text: txt.slice(0, 40), px: Math.round(px) };
          const tbl = el.closest(TABLE_SEL);
          if (tbl) rec.table = sel(tbl, true);
          spills.push({ tbl, rec });
          issues.textSpill.push(rec);
        }
      }

      if (isPill(el, s, r, txt)) {
        const bad = badCasing(txt, s.textTransform);
        if (bad) addCasing(sel(el), bad, "pill");
      }

      // dropdown value cut off with an ellipsis (clippedText skips ellipsis on purpose;
      // for a selected value the lost tail is usually the meaningful part)
      if (s.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1 && !el.matches("input,textarea")) {
        if (el.closest(DD_ROOT)) {
          issues.dropdowns.truncated.push({ el: sel(el), text: txt.slice(0, 40), scroll: el.scrollWidth, client: el.clientWidth });
        } else if (el.clientWidth < el.scrollWidth * 0.4) {
          // an ellipsis that leaves under ~40% of the text is a squeezed layout, not tidy truncation
          issues.truncatedText.push({ el: sel(el), text: txt.slice(0, 40), visible: el.clientWidth, full: el.scrollWidth });
        }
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
    const add = (kind, extra) => { out.issues.push({ el: sel(T, true), kind, ...extra }); };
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

    // long table whose header scrolls out of view. Sticky must have a `top` and a scrolling box to
    // stick to: position:sticky inside an overflow-x:auto wrapper that never scrolls vertically is inert.
    const heads = [...T.querySelectorAll("thead,thead tr,th,[role=columnheader]")];
    const bodyRows = T.tagName === "TABLE" ? [...T.tBodies].reduce((a, b) => a + b.rows.length, 0) : Math.max(0, T.querySelectorAll("[role=row]").length - 1);
    let vScroller = null, view = vh; // nearest vertical clipper; it limits the view only if it really scrolls
    for (let p = T.parentElement; p && p !== document.body && p !== de; p = p.parentElement)
      if (getComputedStyle(p).overflowY !== "visible") { vScroller = p; break; }
    const scrolls = vScroller && vScroller.scrollHeight > vScroller.clientHeight + 1;
    if (scrolls) view = vScroller.clientHeight;
    if (heads.length && bodyRows >= 10 && r.height > view) {
      const pinned = heads.some((h) => { const hs = getComputedStyle(h); return /^(sticky|fixed)$/.test(hs.position) && hs.top !== "auto"; });
      if (!pinned) add("noStickyHeader", { rows: bodyRows, tableHeight: Math.round(r.height), viewHeight: view });
      else if (vScroller && !scrolls) add("stickyHeaderInert", { by: sel(vScroller, true), rows: bodyRows });
    }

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

  // long lists/tables with no pager: >=20 repeated rows, or a "page-size" count (10/20/25/50/100)
  // that suggests the data is silently capped. A pager = pagination/load-more/"1-10 of 237" within
  // a few ancestors of the list. Infinite scroll can't be seen statically — verify by scrolling.
  // ponytail: scope is "4 ancestors up", not the real data-source boundary; fooled by two lists in one card.
  const PAGER_SEL = "[class*=pagina i],[class*=pager i],[aria-label*=pagina i],[aria-label*='next page' i],[aria-label*='previous page' i],[rel=next],[class*=load-more i],[class*=loadmore i]";
  const PAGER_BTN = /^(next|prev(ious)?|older|newer|(load|show|view) more|more)\b/i;
  const PAGER_TXT = /\bpage \d+ (of|\/) \d+\b|\b\d+\s*[-–]\s*\d+\s+of\s+[\d,]+\b|\b\d+ (of|\/) \d+ pages\b/i;
  const inScope = (el, levels, test) => {
    for (let p = el.parentElement, i = 0; p && p !== document.body && i < levels; p = p.parentElement, i++) if (test(p)) return true;
    return false;
  };
  const btnText = (b) => (b.textContent || b.getAttribute("aria-label") || "").trim();
  const hasPager = (el) => inScope(el, 4, (p) => p.querySelector(PAGER_SEL) || PAGER_TXT.test(p.innerText || "") ||
    [...p.querySelectorAll("a,button,[role=button]")].some((b) => PAGER_BTN.test(btnText(b))));
  // search/filter control near a long list (a toolbar above a table is usually one level above the card)
  const FILTER_SEL = "input[type=search],[role=searchbox],[role=search],input[placeholder*=search i],input[placeholder*=filter i],input[placeholder*=find i],[aria-label*=search i],[aria-label*=filter i],[class*=search i],[class*=filter i]";
  const FILTER_BTN = /^(filters?|search)\b/i;
  const hasFilter = (el) => inScope(el, 5, (p) => [...p.querySelectorAll(FILTER_SEL)].some(visible) ||
    [...p.querySelectorAll("button,[role=button]")].some((b) => FILTER_BTN.test(btnText(b))));
  for (const el of all) {
    if (el.children.length < 10 ||
        el.matches("select,datalist,nav,menu,ol.breadcrumb,[role=menu],[role=listbox],[role=tablist],[role=navigation]") ||
        el.closest("nav,header,footer,aside,menu,select,datalist,[role=menu],[role=listbox],[role=tablist],[role=navigation],[role=combobox]")) continue;
    const kids = [...el.children].filter(visible);
    const groups = {};
    for (const k of kids) { const g = k.tagName + "." + k.className; groups[g] = (groups[g] || 0) + 1; }
    const rows = Math.max(0, ...Object.values(groups));
    if (rows < 10 || rows < kids.length * 0.9) continue;
    const avgH = kids.reduce((a, k) => a + k.getBoundingClientRect().height, 0) / kids.length;
    const round = [10, 15, 20, 25, 50, 100].includes(rows);
    if (avgH < 24) continue;
    const rec = { el: sel(el, true), rows, height: Math.round(el.getBoundingClientRect().height) };
    if ((rows >= 20 || (round && el.matches("tbody,[role=rowgroup],ul,ol,[role=list]"))) && !hasPager(el))
      issues.longLists.push({ ...rec, ...(round && { round: true }) });
    if (rows >= 20 && !hasFilter(el)) issues.noFilter.push(rec);
  }

  // a selection control with nothing selected: often a saved value that no longer exists
  const empty = (el, kind) => {
    issues.emptySelection.push({ el: sel(el, true), kind });
  };
  // custom-styled radios are often opacity:0 with a visible label
  const onScreen = (el) => visible(el) || [...(el.labels || [])].some(visible);
  const radios = new Map();
  for (const r of everything.filter(e => e.matches("input[type=radio]") && onScreen(e))) {
    const scope = r.form || r.getRootNode();
    const groups = radios.get(scope) || radios.set(scope, {}).get(scope);
    (groups[r.name] ||= []).push(r);
  }
  for (const groups of radios.values())
    for (const g of Object.values(groups))
      if (g.length > 1 && !g.some(r => r.checked)) empty(g[0].closest("fieldset") || g[0].parentElement, "radios");
  for (const [group, item, attr] of [["[role=radiogroup]", "[role=radio]", "aria-checked"], ["[role=tablist]", "[role=tab]", "aria-selected"]])
    for (const g of all.filter(e => e.matches(group))) {
      const items = [...g.querySelectorAll(item)].filter(visible);
      if (items.length && !items.some(i => i.getAttribute(attr) === "true")) empty(g, item.slice(6, -1) + "s");
    }
  for (const el of all) {
    if (el.matches("select:not([multiple])") && el.options.length && el.selectedIndex === -1) empty(el, "select");
    else if (el.matches("[role=combobox]:not(input):not(select):not(textarea)") && !el.textContent.trim()) empty(el, "blank combobox");
  }

  // error output shown to the user: internal type names / stack traces, JSON that
  // does not parse, and a success status sitting over an error body
  const INTERNAL_RE = /\*(main\.\w+|[a-z]\w*\.[A-Z]\w+)\b|goroutine \d+ \[|\bpanic: |runtime error: |Traceback \(most recent call last\)|\b(java|javax|org|com|System)\.[\w.]*(Exception|Error)\b|\b(TypeError|ReferenceError|SyntaxError): |\bat [\w.$<>]+ \([^)]*:\d+:\d+\)|SQLSTATE|\bORA-\d{5}|json: cannot unmarshal|\btemplate: [\w.-]+:\d+|<nil>/;
  const ERROR_BODY_RE = /"(error|errors|exception)"\s*:\s*(?!null|false|""|\[\s*\]|\{\s*\})\S|executing template|can't evaluate field|^\s*(error|exception|fatal)\b/im;
  const BLOCK = "pre,output,textarea[readonly],code";
  const blocks = all.filter(e => e.matches(BLOCK) && !e.parentElement.closest("pre,output"));
  const blockText = (e) => e.value ?? e.textContent;
  const ownText = (e) => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(" ");
  for (const el of [...blocks, ...all.filter(e => !e.closest(BLOCK) && !e.matches("script,style,textarea"))]) {
    const m = (blocks.includes(el) ? blockText(el) : ownText(el)).match(INTERNAL_RE);
    if (m) issues.internalErrors.push({ el: sel(el, true), text: m[0].slice(0, 60) });
  }
  // ponytail: a block holding "..." or a comment is taken as a doc sample and skipped, even if it is real output
  for (const el of blocks) {
    const t = blockText(el).trim();
    if (!/^(\{\s*"|\[\s*[[{"])[\s\S]*[\]}]$/.test(t) || /\.\.\.|…|\/\*|(^|\s)\/\/\s|\{\{|\$\{/.test(t)) continue;
    const parses = (x) => { try { JSON.parse(x); return ""; } catch (e) { return e.message; } };
    const error = parses(t);
    if (error && t.split("\n").some(parses)) // not newline-delimited JSON
      issues.invalidJson.push({ el: sel(el, true), error: error.slice(0, 100) });
  }
  for (const el of all) {
    if (el.children.length > 2) continue;
    const t = el.textContent.replace(/\s+/g, " ").trim();
    // a bare "200" counts only when the class says it is a status (not a price or a count)
    if (t.length > 30 || !/^((status|http)[:\s\/\d.]*)?2\d\d(\s*(ok|created|accepted))?$/i.test(t) ||
        (/^\d+$/.test(t) && !/status|code/i.test(el.getAttribute("class") || ""))) continue;
    for (let p = el.parentElement, i = 0; p && i < 4; p = p.parentElement, i++) {
      const body = blocks.find(b => p.contains(b));
      if (!body) continue;
      if ((ERROR_BODY_RE.test(blockText(body)) || INTERNAL_RE.test(blockText(body))) &&
          !issues.statusMismatch.some(x => x.status === t))
        issues.statusMismatch.push({ el: sel(body, true), status: t });
      break;
    }
  }

  // <option>s, including a select2/chosen-hidden backing <select> and <datalist>s
  // (autocomplete suggestions) — their data is in the DOM even while the menu is closed
  for (const o of everything.filter(e => e.tagName === "OPTION")) {
    const bad = badCasing(o.textContent.trim() || o.value, getComputedStyle(o).textTransform);
    if (bad) addCasing(sel(o.closest("select,datalist") || o, true) + " option", bad, "option");
  }

  const triggers = [];
  for (const el of all) if (el.matches(DD_TRIGGER) && !triggers.some(t => t.contains(el))) triggers.push(el);
  for (const t of triggers) {
    const s = getComputedStyle(t);
    // custom combobox boxes aren't covered by the tap-target loop below (react-select's
    // 2px-wide inner <input> is a layout detail, not a target, so inputs are skipped)
    const r = t.getBoundingClientRect();
    if (!t.matches("select,input,textarea,button,a") && (r.width < 24 || r.height < 24)) {
      issues.tinyTapTargets.push({ el: sel(t), size: Math.round(r.width) + "x" + Math.round(r.height) });
    }
    // native select: the OS draws the text, so measure it against the room left of the arrow
    if (t.tagName === "SELECT" && !t.multiple && t.selectedOptions[0]) {
      const text = t.selectedOptions[0].textContent.trim();
      const room = t.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - 20; // 20 ≈ native arrow
      if (textWidth(text, s) > room + 1) {
        issues.dropdowns.truncated.push({ el: sel(t, true), text: text.slice(0, 40), scroll: Math.round(textWidth(text, s)), client: Math.round(room) });
      }
    }
  }
  issues.dropdowns.count = triggers.length;
  issues.dropdowns.kinds = [...new Set(triggers.map(t =>
    (DD_KINDS.find(([, q]) => t.closest(q)) || [t.tagName === "SELECT" ? "native-select" : "combobox"])[0]))];
  issues.dropdowns.list = triggers.slice(0, 10).map(t => sel(t, true));

  // interactive elements: tap-target size + unintended multi-line wrapping
  const controls = [];
  for (const el of everything.filter(e => e.matches("a,button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=switch],[role=checkbox],[role=radio],[role=menuitem]"))) {
    if (!visible(el)) continue;
    controls.push(el);
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();

    // tap targets: < 24px fails WCAG 2.5.8; 24-43px passes it but is under the 44px touch
    // guideline — "check on touch". Inline links inside prose are exempt.
    if (!(el.tagName === "A" && s.display === "inline")) {
      // a checkbox/radio is also toggled by its label, so the target is both boxes together
      const u = el.matches("[type=checkbox],[type=radio]") ? union([r, ...[...(el.labels || [])].filter(visible).map((l) => l.getBoundingClientRect())]) : r;
      const w = u.right - u.left, h = u.bottom - u.top;
      const m = Math.min(w, h), size = Math.round(w) + "x" + Math.round(h);
      if (m < 24) { issues.tinyTapTargets.push({ el: sel(el), size }); }
      else if (m < 44) issues.touchCheck.push({ el: sel(el), size });
    }

    // button/link text wrapped onto 2+ lines (usually a squeezed layout);
    // measure actual text rects, not element height — fixed-height icon+label
    // buttons (h-11 etc.) are single-line despite being tall
    // a linked heading or a drop zone is text that may wrap, not a label
    if (el.matches("button,a,[role=button],[role=tab]") && !el.closest("h1,h2,h3,h4,h5,h6") && !el.querySelector("h1,h2,h3,h4,h5,h6") &&
        (el.matches("button,a") || el.textContent.trim().length <= 60) &&
        s.display !== "inline" && el.textContent.trim()) {
      const lh = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.2;
      // text only: an icon above the label or a corner badge isn't a second line
      const floats = (e) => { for (let p = e; p && p !== el; p = up(p)) if (/^(absolute|fixed)$/.test(getComputedStyle(p).position)) return true; return false; };
      const tops = [el, ...el.querySelectorAll("*")].filter((e) => visible(e) && !floats(e)).flatMap(textRects).filter(x => x.width > 1).map(x => x.top);
      if (tops.length && Math.max(...tops) - Math.min(...tops) > lh * 0.8) {
        issues.wrappedControls.push({ el: sel(el), height: Math.round(r.height) });
      }
    }
  }

  for (const img of everything.filter(e => e.matches("img,video,iframe,canvas,embed,object"))) {
    // absolute video/canvas = a cropped background, cut on purpose
    if (img.tagName !== "IMG" && /^(absolute|fixed)$/.test(getComputedStyle(img).position)) continue;
    if (img.complete && img.naturalWidth === 0 && img.src) {
      issues.brokenImages.push({ src: img.src.slice(0, 120) });
    }
    if (!visible(img)) continue;
    const r = img.getBoundingClientRect();

    // stretched/squashed: rendered aspect ratio off from natural by >3%
    if (img.naturalWidth > 0 && r.width > 20 && r.height > 20 &&
        getComputedStyle(img).objectFit === "fill") {
      const natural = img.naturalWidth / img.naturalHeight;
      const rendered = r.width / r.height;
      if (Math.abs(natural - rendered) / natural > 0.03) {
        issues.distortedImages.push({ el: sel(img),
          natural: img.naturalWidth + "x" + img.naturalHeight,
          rendered: Math.round(r.width) + "x" + Math.round(r.height) });
      }
    }

    const p = img.parentElement;
    if (p) {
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

  const gap = (n) => Math.round(n);
  const area = (r) => (r.right - r.left) * (r.bottom - r.top);
  const shared = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const within = (l, r) => ({ left: Math.max(l.left, r.left), right: Math.min(l.right, r.right), top: Math.max(l.top, r.top), bottom: Math.min(l.bottom, r.bottom) });
  // a line's box is taller than its letters, so tight headings would "overlap" what is above them: trim it to the font size
  const letters = (it, l) => { const cut = Math.max(0, l.bottom - l.top - parseFloat(getComputedStyle(it.el).fontSize)) / 2; return { left: l.left, right: l.right, top: l.top + cut, bottom: l.bottom - cut }; };
  const seenLines = (it) => (it.seen ??= it.lines.map((l) => within(letters(it, l), it.r)).filter((l) => l.right > l.left && l.bottom > l.top));
  const ink = (it) => (it.ink ??= seenLines(it).reduce((a, l) => a + area(l), 0));
  const inkShared = (a, b) => seenLines(a).reduce((sum, l) => sum + seenLines(b).reduce((x, m) => x + shared(l, m), 0), 0);
  const items = textLeaves.map((l) => ({ ...l }));

  // placeholders wider than their input; typed/placeholder text also joins the overlap check (search icons)
  for (const el of all.filter((e) => e.matches("input") && /^(text|search|email|tel|url|number)$/.test(e.type) && (e.value || e.placeholder))) {
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    const need = textWidth(el.value || el.placeholder, el.value ? s : getComputedStyle(el, "::placeholder"));
    const padL = parseFloat(s.paddingLeft), room = el.clientWidth - padL - parseFloat(s.paddingRight);
    if (!el.value && need > room + 1)
      issues.clippedPlaceholder.push({ el: sel(el), text: el.placeholder.slice(0, 40), needs: gap(need), room: gap(room) });
    if (rtl || !/^(start|left)$/.test(s.textAlign)) continue;
    const left = r.left + parseFloat(s.borderLeftWidth) + padL, mid = (r.top + r.bottom) / 2, half = parseFloat(s.fontSize) / 2;
    const line = { left, right: left + Math.min(need, room), top: mid - half, bottom: mid + half };
    if (line.right > line.left) items.push({ el, r: line, lines: [line], fixed: layerOf(el) });
  }
  for (const el of all.filter((e) => e.matches("svg,img,i:empty,[class*=icon i]:empty") && !e.parentElement?.closest("svg"))) {
    const r = el.getBoundingClientRect();
    if (Math.min(r.width, r.height) < 8 || Math.max(r.width, r.height) > 48) continue;
    const { box } = clip(el, r);
    if (box) items.push({ el, r: box, icon: true, fixed: layerOf(el), floats: /^(absolute|fixed)$/.test(getComputedStyle(el).position) });
  }

  // overlapping text, or an icon on top of text (sorted by top, so each item only meets its own rows)
  items.sort((a, b) => a.r.top - b.r.top);
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length && items[j].r.top < items[i].r.bottom; j++) {
      const a = items[i], b = items[j];
      // a fixed/sticky bar over scrolling content is scroll-dependent: fixedOverlays + the screenshots cover it
      if (a.fixed !== b.fixed || (a.icon && b.icon)) continue;
      const icon = a.icon ? a : b.icon ? b : null, text = icon === a ? b : a;
      // ancestor/descendant boxes always overlap; an icon floating over its own container's text is still a defect
      if ((a.el.contains(b.el) || b.el.contains(a.el)) && !(icon?.floats && text.el.contains(icon.el))) continue;
      if (!shared(a.r, b.r)) continue;
      // line by line: the box around an inline link that wraps also covers its neighbours' words
      const hit = icon ? text.lines.some((l) => shared(l, icon.r) > 0.3 * area(icon.r))
        : inkShared(a, b) > 0.3 * Math.min(ink(a), ink(b));
      if (hit) issues.overlaps.push({ a: sel(text.el), b: sel(icon ? icon.el : b.el), ...(icon && { icon: true }) });
    }
  }

  // text or controls inside a fixed layer (toast, dialog, drawer, menu) that lie past the screen edge.
  // Fixed layers don't scroll with the page, so nothing brings that part back.
  const layers = new Map(), isControl = new Set(controls);
  for (const { el, r } of [...textLeaves, ...controls.map((el) => ({ el, r: clip(el, el.getBoundingClientRect()).box }))]) {
    if (!r || !layerOf(el)) continue;
    let F = el, scrollX = false, scrollY = false;
    for (; F; F = up(F)) {
      const s = getComputedStyle(F);
      if (/auto|scroll/.test(s.overflowX) && F.scrollWidth > F.clientWidth + 1) scrollX = true;
      if (/auto|scroll/.test(s.overflowY) && F.scrollHeight > F.clientHeight + 1) scrollY = true;
      if (s.position === "fixed") break;
    }
    if (!F) continue;
    const f = F.getBoundingClientRect(); // parked off-screen (a closed drawer) is fine
    if (Math.min(f.right, vw) - Math.max(f.left, 0) < 8 || Math.min(f.bottom, vh) - Math.max(f.top, 0) < 8) continue;
    for (const [axis, px, scrolls] of [["x", Math.max(r.right - vw, -r.left), scrollX], ["y", Math.max(r.bottom - vh, -r.top), scrollY]]) {
      if (px <= 4 || scrolls) continue;
      const key = layers.get(F) ?? layers.set(F, {}).get(F);
      const rec = (key[axis] ??= { el: sel(F, true), axis, px: 0, items: 0, example: sel(el) });
      rec.items++;
      rec.px = Math.max(rec.px, gap(px));
      if (isControl.has(el)) rec.control = sel(el);
    }
  }
  for (const v of layers.values()) issues.overlayCutOff.push(...Object.values(v));

  // form rows / toolbars: neighbouring controls that share a row but not a height or a line
  const BOXED = "button,select,[role=button],[role=combobox],input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=hidden]):not([type=color]):not([type=file])";
  const FIELD = "input,select,[role=combobox]";
  // a control without a border or fill of its own (MUI draws it on a wrapper) has no visible edge to line up
  const edged = (c) => { const s = getComputedStyle(c); return parseFloat(s.borderTopWidth) > 0 || !/^rgba\(.*, 0\)$|^transparent$/.test(s.backgroundColor); };
  const asControl = (c) => { // the child itself, or the one control a wrapper div holds
    if (c.matches(BOXED)) return edged(c) ? c : null;
    const inside = [...c.querySelectorAll(BOXED)].filter(visible);
    return inside.length === 1 && edged(inside[0]) && c.getBoundingClientRect().height - inside[0].getBoundingClientRect().height <= 4 ? inside[0] : null;
  };
  for (const row of new Set(controls.flatMap((c) => [c.parentElement, c.parentElement?.parentElement]).filter(Boolean))) {
    if (row === document.body || row.children.length < 2 || row.children.length > 12) continue;
    const cs = [...row.children].filter(visible).map(asControl).filter(Boolean).map((el) => ({ el, r: el.getBoundingClientRect() }));
    for (let i = 1; i < cs.length; i++) {
      const [a, b] = [cs[i - 1], cs[i]];
      const lap = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (lap < Math.min(a.r.height, b.r.height) / 2 || Math.min(a.r.height, b.r.height) < 20) continue; // not on one row
      const d = Math.abs(a.r.height - b.r.height), top = Math.abs(a.r.top - b.r.top), bottom = Math.abs(a.r.bottom - b.r.bottom);
      const offset = Math.min(top, bottom, Math.abs(a.r.top + a.r.bottom - b.r.top - b.r.bottom) / 2) > 2;
      // a height difference only looks wrong next to a field, and only when it is small enough to look like a mistake
      const height = d > 2 && d <= 12 && (a.el.matches(FIELD) || b.el.matches(FIELD));
      if (!offset && !height) continue;
      issues.misaligned.push({ a: sel(a.el, true), b: sel(b.el, true), heights: gap(a.r.height) + "/" + gap(b.r.height), ...(offset && { offset: gap(Math.min(top, bottom)) }) });
      break; // one per row
    }
  }

  // avatars / round icon buttons squeezed into ovals (usually flex-shrink). A pill is never narrower
  // than tall, so for "fully rounded" px radii only that direction counts.
  for (const el of all) {
    const s = getComputedStyle(el), r = el.getBoundingClientRect(), rad = s.borderTopLeftRadius;
    if (r.height < 16 || r.height > 160 || r.width > 160) continue;
    const pct = rad.endsWith("%");
    if (pct ? parseFloat(rad) < 50 : !(parseFloat(rad) >= Math.min(r.width, r.height) / 2 && parseFloat(rad) > 0)) continue;
    const text = el.textContent.trim(), art = el.matches("img") || !!el.querySelector("img,svg");
    if (!art && (!text || text.length > 3)) continue;
    if (r.width < r.height * 0.9 || (pct && !text && r.height < r.width * 0.9))
      issues.squashedRound.push({ el: sel(el), size: gap(r.width) + "x" + gap(r.height) });
  }

  // content still at opacity:0 after settling, with its space reserved: an entrance animation that never
  // ran, or one that hides again off-screen. Nothing inside it was measured, and screenshots show a hole.
  const hidden = everything.filter((e) => getComputedStyle(e).opacity === "0" && !e.matches("input,select,textarea") && !e.closest("[aria-hidden=true],[inert]"));
  for (const el of hidden) {
    const r = el.getBoundingClientRect(), text = el.textContent.trim();
    if (r.width * r.height < 2000 || (text.length < 20 && !el.querySelector("img,video"))) continue;
    if (hidden.some((h) => h !== el && h.contains(el)) || getComputedStyle(el).visibility === "hidden") continue;
    let inFlow = true;
    for (let p = el; p && inFlow; p = up(p)) inFlow = !/^(absolute|fixed)$/.test(getComputedStyle(p).position);
    if (inFlow) issues.invisibleContent.push({ el: sel(el), size: gap(r.width) + "x" + gap(r.height) });
  }

  // Hit-testing only works on screen, so step through the page (or, on an app shell, its main
  // scroller) and put it back. All synchronous: nothing repaints and no page code runs in between.
  const rootScroller = document.scrollingElement || de;
  const scroller = rootScroller.scrollHeight > vh + 1 ? rootScroller : all
    .filter((e) => e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY))
    .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  const eachScreen = (fn) => {
    if (!scroller) return fn();
    const start = scroller.scrollTop, end = scroller.scrollHeight;
    // ponytail: at most 40 stops; on a page over ~32 screens long some controls and text go untested
    const step = Math.max(Math.min(scroller.clientHeight, vh) * 0.8, end / 40);
    for (let y = 0; y < end; y += step) { scroller.scrollTo({ top: y, behavior: "instant" }); fn(); }
    scroller.scrollTo({ top: start, behavior: "instant" });
  };
  const middle = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  const onView = ({ x, y }) => x >= 0 && y >= 0 && x < vw && y < vh;

  // controls that something else sits on: a click at their centre never reaches them
  const covers = new Map(), tested = new Set();
  const looksEmpty = (e) => { // an invisible full-screen layer, as opposed to a modal's visible backdrop
    const s = getComputedStyle(e);
    if (!e.checkVisibility({ checkOpacity: true })) return true;
    return /^rgba\(.*, 0\)$|^transparent$/.test(s.backgroundColor) && s.backgroundImage === "none" && s.backdropFilter === "none" &&
      !(e.innerText || "").trim() && !e.querySelector("img,svg,video,canvas");
  };
  eachScreen(() => {
    for (const el of controls) {
      if (tested.has(el) || el.closest("[inert],:disabled") || el.closest(DD_ROOT) || getComputedStyle(el).pointerEvents === "none") continue;
      const rect = el.getClientRects()[0], c = rect && middle(rect);
      if (!c || !onView(c)) continue;
      const hit = el.getRootNode().elementFromPoint(c.x, c.y);
      if (!hit) continue;
      const label = hit.closest("label");
      if (el.contains(hit) || hit.contains(el) || hit.shadowRoot?.contains(el) || label?.contains(el) || [...(el.labels || [])].includes(label)) { tested.add(el); continue; }
      const box = clip(el, rect).box; // scrolled or clipped out of its own container
      if (!box || c.x < box.left || c.x > box.right || c.y < box.top || c.y > box.bottom) continue;
      // a transparent native input laid over a styled button on purpose; a stretched link to the same place
      if ((hit.matches("input,select") && !visible(hit)) || (el.href && el.href === hit.closest("a")?.href)) { tested.add(el); continue; }
      const pin = layerOf(hit);
      if (pin && pin !== layerOf(el)) {
        const p = pin.getBoundingClientRect();
        // a bar only covers it at this scroll position; a visible backdrop covers it because a modal is open
        if (p.width * p.height < vw * vh * 0.9 || !looksEmpty(pin)) continue;
      }
      tested.add(el);
      const rec = covers.get(hit) ?? covers.set(hit, { el: sel(el), by: sel(hit, true), count: 0 }).get(hit);
      rec.count++;
    }
  });
  issues.coveredControls = [...covers.values()];

  // text that is nearly invisible against what is painted behind it (contrast under 3:1, which fails
  // at every size). Text over an image, gradient or video can't be judged here: contrastUnknown.
  const colors = new Map();
  const rgba = (c) => { // via canvas, so oklch()/color() work too
    if (!colors.has(c)) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000"; ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      colors.set(c, [d[0], d[1], d[2], d[3] / 255]);
    }
    return colors.get(c);
  };
  const over = (f, b, a = f[3]) => [0, 1, 2].map((i) => f[i] * a + b[i] * (1 - a));
  const lum = (c) => { const [r, g, b] = c.slice(0, 3).map((n) => { n /= 255; return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const paints = new Map(); // element -> its background colour, or null when it paints something unjudgeable
  const paintOf = (e) => {
    if (!paints.has(e)) {
      const s = getComputedStyle(e);
      const pseudo = ["::before", "::after"].some((p) => {
        const x = getComputedStyle(e, p);
        return x.content !== "none" && x.content !== "normal" && x.position === "absolute" && (x.backgroundImage !== "none" || rgba(x.backgroundColor)[3] > 0);
      });
      paints.set(e, e.matches("img,video,canvas,iframe,embed,object") || e.closest("svg") || pseudo || s.backgroundImage !== "none" ||
        s.filter !== "none" || s.mixBlendMode !== "normal" ? null : rgba(s.backgroundColor));
    }
    return paints.get(e);
  };
  const darkCanvas = /dark/.test(getComputedStyle(de).colorScheme) && matchMedia("(prefers-color-scheme: dark)").matches;
  const judged = new Set();
  // see through pointer-events:none layers (hero images) while looking at what is behind the text
  const reveal = new CSSStyleSheet();
  reveal.replaceSync("*{pointer-events:auto!important}");
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, reveal];
  eachScreen(() => {
    for (const { el } of textLeaves) {
      if (judged.has(el)) continue;
      const rect = textRects(el)[0], c = rect && middle(rect);
      if (!c || !onView(c)) continue;
      const stack = el.getRootNode().elementsFromPoint(c.x, c.y), at = stack.indexOf(el);
      if (at < 0) continue;
      judged.add(el);
      const s = getComputedStyle(el);
      if (!/[\p{L}\p{N}]/u.test(el.textContent) || el.closest(":disabled,[aria-disabled=true],[aria-hidden=true]") || el.closest("label")?.control?.disabled) continue;
      let alpha = 1, unknown = s.textShadow !== "none", base = null;
      const tints = [];
      for (const l of stack.slice(at)) {
        const ls = getComputedStyle(l), p = paintOf(l);
        if (!p || /text/.test(ls.webkitBackgroundClip)) { unknown = true; break; }
        if (p[3] > 0.99) { base = p; break; }
        if (p[3] > 0) tints.unshift(p);
        if (l === el || l.contains(el)) alpha *= +ls.opacity;
      }
      if (unknown) { issues.contrastUnknown++; continue; }
      const back = tints.reduce((b, t) => over(t, b), base ?? (darkCanvas ? [18, 18, 18] : [255, 255, 255]));
      const ink = rgba(s.webkitTextFillColor || s.color), fore = over(ink, back, ink[3] * alpha);
      const [hi, lo] = [lum(fore), lum(back)].sort((a, b) => b - a), ratio = (hi + 0.05) / (lo + 0.05);
      if (ratio < 3) issues.lowContrast.push({ el: sel(el), ratio: +ratio.toFixed(2), color: s.color, behind: `rgb(${back.slice(0, 3).map(Math.round)})` });
    }
  });
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== reveal);

  // cut long lists, and say so: a list of 15 with no total reads as "15 found"
  const cap = (list, name) => { if (list.length > CAP) { issues.capped[name] = list.length; list.length = CAP; } };
  for (const [k, v] of Object.entries(issues)) if (Array.isArray(v)) cap(v, k);
  cap(issues.tables.issues, "tables");
  cap(issues.dropdowns.truncated, "dropdowns.truncated");

  return JSON.stringify(issues);
})()
