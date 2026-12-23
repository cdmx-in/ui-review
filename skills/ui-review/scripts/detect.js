// ui-review in-page defect detector. Run via: agent-browser eval --stdin < detect.js
// Returns JSON: { viewport, viewportMetaMissing, horizontalScroll, offenders,
//                 clippedText, overlaps, tinyTapTargets, brokenImages,
//                 distortedImages, overflowingMedia, smallText, wrappedControls,
//                 placeholderText, fixedOverlays, labelCasing (+ labelCasingTotal),
//                 dropdowns { count, kinds, list, truncated },
//                 textSpill, horizontalScrollLocked, tables { count, issues },
//                 scrollBoxes, truncatedText, touchCheck, pointerCoarse, longLists, noFilter,
//                 emptySelection, internalErrors, invalidJson, statusMismatch }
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
    if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false;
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

    // scrollable box whose content is wider than it: the hidden part is reachable only by
    // scrolling that box (month grids, kanban boards, wide cards) — page-level checks miss it
    if (/^(auto|scroll)$/.test(s.overflowX) && !el.matches("input,textarea,select") &&
        el.scrollWidth > el.clientWidth + 1 && issues.scrollBoxes.length < CAP) {
      issues.scrollBoxes.push({ el: sel(el, true), hidden: el.scrollWidth - el.clientWidth,
        scroll: el.scrollWidth, client: el.clientWidth, ...(el.querySelector(TABLE_SEL) && { table: true }) });
    }

    if (hasText) {
      let fixed = false; // inside a fixed/sticky bar? (overlaps below ignore bar-vs-content pairs)
      for (let p = el; p && !fixed; p = p.parentElement) fixed = /^(fixed|sticky)$/.test(getComputedStyle(p).position);
      textLeaves.push({ el, r, fixed });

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
      if (s.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1 && !el.matches("input,textarea")) {
        if (el.closest(DD_ROOT)) {
          if (issues.dropdowns.truncated.length < CAP)
            issues.dropdowns.truncated.push({ el: sel(el), text: txt.slice(0, 40), scroll: el.scrollWidth, client: el.clientWidth });
        } else if (el.clientWidth < el.scrollWidth * 0.4 && issues.truncatedText.length < CAP) {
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
    if ((rows >= 20 || (round && el.matches("tbody,[role=rowgroup],ul,ol,[role=list]"))) && !hasPager(el) && issues.longLists.length < CAP)
      issues.longLists.push({ ...rec, ...(round && { round: true }) });
    if (rows >= 20 && !hasFilter(el) && issues.noFilter.length < CAP) issues.noFilter.push(rec);
  }

  // a selection control with nothing selected: often a saved value that no longer exists
  const empty = (el, kind) => {
    if (issues.emptySelection.length < CAP) issues.emptySelection.push({ el: sel(el, true), kind });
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
    if (m && issues.internalErrors.length < CAP) issues.internalErrors.push({ el: sel(el, true), text: m[0].slice(0, 60) });
  }
  // ponytail: a block holding "..." or a comment is taken as a doc sample and skipped, even if it is real output
  for (const el of blocks) {
    const t = blockText(el).trim();
    if (!/^(\{\s*"|\[\s*[[{"])[\s\S]*[\]}]$/.test(t) || /\.\.\.|…|\/\*|(^|\s)\/\/\s|\{\{|\$\{/.test(t)) continue;
    const parses = (x) => { try { JSON.parse(x); return ""; } catch (e) { return e.message; } };
    const error = parses(t);
    if (error && t.split("\n").some(parses) && issues.invalidJson.length < CAP) // not newline-delimited JSON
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
      if ((ERROR_BODY_RE.test(blockText(body)) || INTERNAL_RE.test(blockText(body))) && issues.statusMismatch.length < CAP &&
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

    // tap targets: < 24px fails WCAG 2.5.8; 24-43px passes it but is under the 44px touch
    // guideline — "check on touch". Inline links inside prose are exempt.
    if (!(el.tagName === "A" && s.display === "inline")) {
      const m = Math.min(r.width, r.height), size = Math.round(r.width) + "x" + Math.round(r.height);
      if (m < 24) { if (issues.tinyTapTargets.length < CAP) issues.tinyTapTargets.push({ el: sel(el), size }); }
      else if (m < 44 && issues.touchCheck.length < CAP) issues.touchCheck.push({ el: sel(el), size });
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
      // a fixed/sticky bar over scrolling content is scroll-dependent: fixedOverlays + the screenshots cover it
      if (a.fixed !== b.fixed) continue;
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
