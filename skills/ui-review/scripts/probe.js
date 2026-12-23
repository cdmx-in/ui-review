// ui-review behaviour probe: a write guard plus helpers for checks that click and
// type (references/behaviour.md). Installs window.__probe, DISARMED.
//   agent-browser --init-script <abs path>/probe.js open <url>   (preferred: also catches fetch refs the app saves at load)
//   agent-browser eval --stdin < probe.js                        (page already open)
// While armed, non-GET fetch/XHR/beacon/form submits and WebSocket sends are
// recorded and NOT sent, and confirm() answers "Cancel". GET side effects (a
// "/delete/5" link), iframes and workers are NOT covered — never probe those.
(() => {
  if (window.__probe) return JSON.stringify({ installed: true, armed: window.__probe.armed });

  const KEY = "__uiReviewProbe"; // our own sessionStorage flag, so a reload stays armed
  let writes = [], dialogs = [], wsBlocked = 0, saved = [];
  let state = null;
  try { state = JSON.parse(sessionStorage.getItem(KEY)); } catch { /* storage blocked */ }

  const READ = /^(get|head|options|dialog)$/i;
  const SECRET = "password|passwd|secret|token|api[_-]?key|authorization";
  const redact = (s) => s
    .replace(new RegExp(`("[\\w-]*(?:${SECRET})[\\w-]*"\\s*:\\s*)"(?:\\\\.|[^"\\\\])*"`, "gi"), '$1"***"')
    .replace(new RegExp(`((?:^|&)[\\w-]*(?:${SECRET})[\\w-]*=)[^&]*`, "gi"), "$1***");
  const bodyText = (b) => {
    if (b == null) return "";
    if (b instanceof FormData) b = new URLSearchParams([...b].map(([k, v]) => [k, v instanceof Blob ? `[file ${v.name}]` : v]));
    if (b instanceof Blob || b instanceof ArrayBuffer || ArrayBuffer.isView(b)) return `[binary ${b.size ?? b.byteLength} bytes]`;
    return redact(String(b)).slice(0, 2000);
  };
  // does the write say which version it was based on? Without that the server cannot spot a stale tab
  const VERSION_RE = /(^|[{,&"\s])"?(\w*_)?(version|rev|revision|etag|lock_?version|updated_?at|modified_?at|last_?modified)"?\s*[:=]/i;

  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const openDialogs = () => [...document.querySelectorAll("dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]")]
    .filter(shown).map((d) => d.textContent.replace(/\s+/g, " ").trim().slice(0, 200));

  // records a write; returns true when it may be sent
  const record = (method, url, headers, body) => {
    const sent = !api.armed || state.allow.some((a) => String(url).includes(a));
    const e = { method: method.toUpperCase(), url: String(url).slice(0, 200), sent, body: "", versioned: false, dialogs: openDialogs() };
    const fill = (text) => {
      e.body = text;
      e.versioned = headers.some((h) => /^if-(match|unmodified-since)$/i.test(h)) || VERSION_RE.test(text);
    };
    if (body && typeof body.then === "function") body.then((t) => fill(bodyText(t)), () => {});
    else fill(bodyText(body));
    writes.push(e);
    return sent;
  };

  const realFetch = window.fetch;
  window.fetch = function (input, init) {
    const req = input instanceof Request ? input : null;
    const method = init?.method || req?.method || "GET";
    if (!READ.test(method)) {
      const headers = [...new Headers(init?.headers || req?.headers || {}).keys()];
      const body = init?.body ?? (req ? req.clone().text() : null);
      if (!record(method, req ? req.url : input, headers, body))
        return Promise.reject(new TypeError("ui-review probe: write blocked"));
    }
    return realFetch.apply(this, arguments);
  };

  const X = XMLHttpRequest.prototype;
  const { open, send, setRequestHeader } = X;
  X.open = function (method, url) { this.__p = { method, url, headers: [] }; return open.apply(this, arguments); };
  X.setRequestHeader = function (name) { this.__p?.headers.push(name); return setRequestHeader.apply(this, arguments); };
  X.send = function (body) {
    const p = this.__p;
    if (p && !READ.test(p.method) && !record(p.method, p.url, p.headers, body)) {
      setTimeout(() => ["error", "loadend"].forEach((t) => this.dispatchEvent(new ProgressEvent(t))));
      return;
    }
    return send.apply(this, arguments);
  };

  const beacon = navigator.sendBeacon?.bind(navigator);
  if (beacon) navigator.sendBeacon = (url, data) => (record("POST", url, [], data) ? beacon(url, data) : true);

  const ws = WebSocket.prototype.send;
  WebSocket.prototype.send = function () {
    if (api.armed) { wsBlocked++; return; }
    return ws.apply(this, arguments);
  };

  const formOk = (form, button) => {
    const method = button?.getAttribute("formmethod") || form.getAttribute("method") || "get";
    return READ.test(method) || record(method, button?.getAttribute("formaction") || form.getAttribute("action") || location.href, [], new FormData(form));
  };
  // bubble phase on window: the app's own handlers run first
  addEventListener("submit", (e) => { if (!e.defaultPrevented && !formOk(e.target, e.submitter)) e.preventDefault(); });
  const submit = HTMLFormElement.prototype.submit;
  HTMLFormElement.prototype.submit = function () { if (formOk(this)) return submit.call(this); };

  const { confirm, prompt, alert } = window;
  const stub = (type, real, answer) => function (message) {
    if (!api.armed) return real.apply(window, arguments);
    dialogs.push({ type, text: String(message ?? "").slice(0, 200) });
    return answer;
  };
  window.confirm = stub("confirm", confirm, false);
  window.prompt = stub("prompt", prompt, null);
  window.alert = stub("alert", alert, undefined);
  // the real "unsaved changes" prompt freezes older agent-browser builds (even `dialog accept` hangs), so it
  // never shows. leaveGuard() asks the page's handlers with an untrusted event, which passes through here.
  addEventListener("beforeunload", (e) => { if (e.isTrusted) e.stopImmediatePropagation(); }, true);

  const FIELDS = "textarea,input:not([type]),input[type=text],input[type=url],input[type=email],input[type=search],input[type=number],input[type=tel],[contenteditable=''],[contenteditable=true]";
  const read = (el) => el.value ?? el.innerText;
  const name = (el) => el.tagName.toLowerCase() + (el.id ? "#" + el.id : el.name ? `[name=${el.name}]` : el.getAttribute("aria-label") ? `[aria-label="${el.getAttribute("aria-label")}"]` : "");
  const isJson = (s) => { try { return typeof JSON.parse(s) === "object"; } catch { return false; } };

  const api = {
    get armed() { return !!state; },
    // allow: URL substrings of writes you KNOW change nothing (preview, validate, search)
    arm({ allow = [] } = {}) {
      state = { allow };
      try { sessionStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage blocked */ }
      api.reset();
      return { armed: true, allow };
    },
    disarm() {
      state = null;
      try { sessionStorage.removeItem(KEY); } catch { /* storage blocked */ }
      return { armed: false };
    },
    reset() { writes = []; dialogs = []; wsBlocked = 0; return "reset"; },
    report() { return { armed: api.armed, url: location.href, writes, confirms: dialogs, openDialogs: openDialogs(), wsBlocked }; },
    // would closing/reloading the tab warn? (asks the handlers directly, nothing reloads)
    leaveGuard() {
      const e = new Event("beforeunload", { cancelable: true });
      Object.defineProperty(e, "returnValue", { writable: true, value: undefined });
      const returned = window.onbeforeunload?.(e);
      dispatchEvent(e);
      return { beforeunload: e.defaultPrevented || e.returnValue !== undefined || returned != null };
    },
    // snapshot() before using an insert/snippet helper, fieldDiff() after it
    snapshot() {
      saved = [...document.querySelectorAll(FIELDS)].map((el) => ({ el, name: name(el), before: read(el) }));
      return saved.length;
    },
    fieldDiff() {
      return saved.flatMap((f) => {
        const el = f.el.isConnected ? f.el : [...document.querySelectorAll(FIELDS)].find((x) => name(x) === f.name);
        if (!el) return [];
        const a = f.before, b = read(el);
        if (!a.trim() || a === b) return [];
        let position, inserted;
        if (b.startsWith(a)) { position = "end"; inserted = b.slice(a.length); }
        else if (b.endsWith(a)) { position = "start"; inserted = b.slice(0, b.length - a.length); }
        else {
          let p = 0, s = 0;
          while (p < a.length && a[p] === b[p]) p++;
          while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
          position = p + s === a.length ? "middle" : "replaced";
          inserted = b.slice(p, b.length - s);
        }
        const multiline = el.tagName !== "INPUT";
        const joinedLine = multiline && (
          (position === "start" && !inserted.endsWith("\n")) ||
          (position === "end" && !a.endsWith("\n") && !inserted.startsWith("\n")));
        const brokeJson = isJson(a) && !isJson(b);
        // meant for a field that was never focused: anything but a clean append is suspect
        const suspect = position !== "end" || joinedLine || brokeJson;
        return [{ field: f.name, position, joinedLine, brokeJson, suspect, inserted: redact(inserted).slice(0, 80) }];
      });
    },
  };
  window.__probe = api;
  return JSON.stringify({ installed: true, armed: api.armed });
})()
