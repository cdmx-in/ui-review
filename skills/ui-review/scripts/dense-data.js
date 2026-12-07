// ui-review dense-data mock: inflates JSON GET responses on the page, backend untouched.
// Must be registered by the command that LAUNCHES the browser (before the app loads):
//   agent-browser close; agent-browser --init-script <abs path to this file> open <url>
// Edit MATCH (which URLs), N (rows) and KEY (which string fields get stretched) for the app.
(() => {
  const MATCH = /\/api\//, N = 40, KEY = /name|title|label|description|email/i, TAIL = " " + "Wide".repeat(12);
  const fat = (v, k) => typeof v === "string" ? (KEY.test(k) ? v + TAIL : v)
    : Array.isArray(v) ? v.map((x) => fat(x, k))
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k2, x]) => [k2, fat(x, k2)])) : v;
  const grow = (v) => Array.isArray(v) ? (v.length && typeof v[0] === "object" ? Array.from({ length: N }, (_, i) => fat(v[i % v.length], "")) : v)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, grow(x)])) : v;
  const F = window.fetch;
  // ponytail: fetch only. axios/XHR apps: `network route --body` (build-dependent) or a stub behind the dev-server proxy.
  window.fetch = async (input, init) => {
    const r = await F(input, init);
    const url = input instanceof Request ? input.url : String(input);
    const method = (init && init.method) || (input instanceof Request && input.method) || "GET";
    if (method !== "GET" || !MATCH.test(url) || !/json/.test(r.headers.get("content-type") || "")) return r;
    return new Response(JSON.stringify(grow(await r.clone().json())), { status: r.status, headers: r.headers });
  };
})();
