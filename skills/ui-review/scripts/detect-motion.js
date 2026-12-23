// ui-review motion detector. Run after load and BEFORE settle.js (which stops all motion):
//   agent-browser eval --stdin < detect-motion.js
// Returns JSON: { reducedMotion, overflowDuringMotion, endless, layoutAnimated, scriptMoved, capped }
//   overflowDuringMotion  px of sideways page scroll that comes and goes while things move
//   endless               infinite animations that move, resize or flash (flash:true = over 3 a second)
//   layoutAnimated        animations of width/height/top/margin/…: re-layout every frame, so they stutter
//   scriptMoved           elements that moved with no CSS/Web animation on them (GSAP, timers)
// Run it again under `set media light reduced-motion` + reload: whatever is still in
// `endless` or `scriptMoved` ignores the user's reduced-motion setting.
// Takes ~1.2s. Read-only. A carousel that moves every few seconds can fall between samples.
(async () => {
  const CAP = 15;
  const de = document.documentElement;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const sel = (el) => {
    if (el.id) return el.tagName.toLowerCase() + "#" + el.id;
    return [el.tagName.toLowerCase(), ...[...el.classList].slice(0, 2)].join(".");
  };
  const LAYOUT = /^(width|height|(min|max)(Width|Height)|top|left|right|bottom|inset.*|margin.*|padding.*|fontSize|lineHeight|border.*Width|flex.*|grid.*|gap)$/;
  const MOVES = /^(transform|translate|rotate|scale|offset.*|backgroundPosition.*)$/;
  const FLASH = /^(opacity|visibility|backgroundColor|filter)$/;

  const collectAll = (root, out) => {
    for (const el of root.querySelectorAll("*")) { out.push(el); if (el.shadowRoot) collectAll(el.shadowRoot, out); }
    return out;
  };
  const all = collectAll(document.body, []);
  const seen = (el) => el.checkVisibility({ checkVisibilityCSS: true }) && el.getBoundingClientRect().width > 0;

  const endless = new Map(), layout = new Map(); // element -> finding
  const record = (el, name, ms, infinite, props) => {
    const lay = props.filter((p) => LAYOUT.test(p));
    if (lay.length) layout.set(el, { el: sel(el), name, props: lay });
    const flash = ms > 0 && ms <= 333 && props.some((p) => FLASH.test(p));
    if (infinite && (flash || lay.length || props.some((p) => MOVES.test(p))))
      endless.set(el, { el: sel(el), name, ms, ...(flash && { flash: true }) });
  };
  const propsOf = (frames) => [...new Set(frames.flatMap((k) => Object.keys(k)))]
    .filter((k) => !/^(offset|computedOffset|easing|composite)$/.test(k));

  // everything live now: CSS animations, CSS transitions, the Web Animations API
  for (const a of document.getAnimations()) {
    const el = a.effect?.target;
    if (!el || a.playState !== "running" || !seen(el)) continue;
    const t = a.effect.getTiming();
    record(el, a.animationName || a.transitionProperty || a.id || "script", Math.round(+t.duration || 0), t.iterations === Infinity, propsOf(a.effect.getKeyframes()));
  }
  // an entrance animation that already finished is no longer listed, but its keyframes still are.
  // Cross-origin stylesheets can't be read and are skipped.
  const frames = {};
  const scan = (rules) => {
    for (const r of rules) {
      if (r instanceof CSSKeyframesRule) {
        frames[r.name] = [...new Set([...r.cssRules].flatMap((k) => [...k.style]))].map((p) => p.replace(/-(\w)/g, (m, c) => c.toUpperCase()));
      } else if (r.cssRules) scan(r.cssRules);
    }
  };
  for (const s of document.styleSheets) { try { scan(s.cssRules); } catch { /* cross-origin */ } }
  for (const el of all) {
    const names = getComputedStyle(el).animationName;
    if (names === "none" || layout.has(el) || !seen(el)) continue;
    for (const n of names.split(", ")) record(el, n, 0, false, frames[n] ?? []);
  }

  // sample: sideways page scroll, and what moves without an animation on it or above it
  const animated = new Set(document.getAnimations().map((a) => a.effect?.target));
  const pos = () => all.map((e) => { const r = e.getBoundingClientRect(); return [r.left + scrollX, r.top + scrollY, r.width]; });
  const before = pos(), over = [], hits = new Map();
  for (let i = 0; i < 12; i++) {
    await wait(100);
    over.push(de.scrollWidth - de.clientWidth);
    if (i % 4 !== 3) continue;
    pos().forEach((p, k) => { if (Math.abs(p[0] - before[k][0]) + Math.abs(p[2] - before[k][2]) > 2) hits.set(all[k], (hits.get(all[k]) ?? 0) + 1); });
  }
  const above = (el, test) => { for (let p = el; p; p = p.parentElement ?? p.getRootNode().host) if (test(p)) return true; return false; };
  const moved = [...hits.keys()].filter((el) => seen(el) && !above(el, (p) => animated.has(p)) &&
    !(el.parentElement && above(el.parentElement, (p) => hits.has(p))) && // outermost only
    ![...animated].some((a) => a && el.contains(a)));                     // resized by an animated child

  const lists = { endless: [...endless.values()], layoutAnimated: [...layout.values()], scriptMoved: moved.map((el) => ({ el: sel(el) })) };
  const capped = {};
  for (const [k, v] of Object.entries(lists)) if (v.length > CAP) { capped[k] = v.length; v.length = CAP; }
  const most = Math.max(...over), least = Math.min(...over);
  return JSON.stringify({
    reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
    overflowDuringMotion: most > 1 && most - least > 1 ? most : 0, // constant overflow is detect.js's horizontalScroll
    ...lists, capped,
  });
})()
