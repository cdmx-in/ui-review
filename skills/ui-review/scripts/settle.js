// ui-review settle step: put the page in its final, motionless state before measuring.
// Run after every load/reload: agent-browser eval --stdin < settle.js   -> "settled"
// Animations are shortened, not removed: `animation:none` sends anything that fades in
// (opacity:0 + fill-mode forwards) back to invisible, so its defects vanish with it.
// Then the page is scrolled through once, which fires scroll-reveal and lazy images.
// Run detect-motion.js BEFORE this; afterwards there is no motion left to measure.
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // scroll-reveal observers run when a frame is drawn, which takes longer on a busy machine: wait for
  // real frames, not a guess in ms (the 500ms is only for a tab that isn't drawing at all)
  const frames = async () => {
    await Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))), wait(500)]);
    await wait(20);
  };
  const de = document.scrollingElement || document.documentElement; // <body> on a page without a doctype

  if (!window.__uiReviewSettled) {
    window.__uiReviewSettled = true;
    // a constructed sheet, because a strict CSP silently drops an injected <style>
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`*,*::before,*::after{animation-duration:.001ms!important;animation-delay:0s!important;
      animation-iteration-count:1!important;animation-timeline:auto!important;
      transition-duration:0s!important;transition-delay:0s!important}`);
    const adopt = (root) => {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
      for (const el of root.querySelectorAll("*")) if (el.shadowRoot) adopt(el.shadowRoot);
    };
    adopt(document);
  }
  // script-driven animations (Web Animations API, framer-motion) ignore the CSS above
  const finish = () => {
    for (const a of document.getAnimations()) {
      try { a.finish(); } catch { a.currentTime = 0; a.pause(); } // infinite ones can't finish
    }
  };

  await document.fonts.ready;
  finish();

  // the window, plus the main inner scroller on app-shell layouts
  const inner = [...document.querySelectorAll("body *")]
    .filter((e) => e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY))
    .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  for (const s of [de, inner].filter(Boolean)) {
    const start = s.scrollTop, end = s.scrollHeight; // `end` is fixed up front: infinite lists would grow forever
    const step = Math.max(s.clientHeight * 0.8, end / 40);
    for (let y = 0; y < end; y += step) { s.scrollTo({ top: y, behavior: "instant" }); await frames(); }
    s.scrollTo({ top: start, behavior: "instant" });
  }
  await frames();
  finish();
  return "settled";
})()
