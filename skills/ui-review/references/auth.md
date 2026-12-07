# Reviewing an app behind a login

> Load when: the target redirects to a login page, or the page only renders with a session.

The Boundaries in SKILL.md still apply: credentials the user gave you for this
review, never printed, never written into `.ui-review/`.

## Own session, credentials never echoed

Use a named session so you never touch (or `close`) the user's own browser, and
read the credentials from the env file **inside the same command** that uses
them. Each Bash call is a fresh shell, so the `source` and the `fill`s must be
one call; variable values never appear in the command text or the output
(`fill` prints only `✓ Done`).

```bash
export AGENT_BROWSER_SESSION=ui-review          # your own session, not the default
( set -a; . /abs/path/.env.review; set +a       # the file the user named; no `cat`, no `set -x`, no `echo $VAR`
  agent-browser open "$URL/login"
  agent-browser fill "input[name=email]" "$REVIEW_EMAIL"
  agent-browser fill "input[name=password]" "$REVIEW_PASSWORD"
  agent-browser click "button[type=submit]"
  agent-browser wait --load networkidle )
agent-browser get url                            # confirm you left /login — never read cookies or storage
```

- Find the variable names without the values: `cut -d= -f1 /abs/path/.env.review`.
- Selectors come from `agent-browser snapshot -i`; the field names above are examples.
- Keep the session (and its login) for the whole review: every later command
  in the sweep runs with `AGENT_BROWSER_SESSION` set, `close` only at the end.
- Login failed or MFA/captcha appears: stop and ask; don't try other credentials.

## Review without deploying each fix

When the frontend is local but the data lives on a live/staging backend, run
the dev server with its API proxy pointed at that backend. Each fix
hot-reloads and is re-measured immediately — no deploy per iteration.

```js
// vite.config.js — local edit for the review, don't commit it
server: { proxy: { "/api": { target: "https://staging.example.com", changeOrigin: true, cookieDomainRewrite: "localhost" } } }
```

(CRA: `"proxy"` in package.json; Next: `rewrites()`; webpack-dev-server:
`devServer.proxy`.) Log in through the **dev-server origin** so the session
cookie lands on localhost.

Because requests are real, this is read-only review: detect.js and screenshots
only. No form submits, no deletes, and no stress injection from
[content-stress.md](content-stress.md) against a backend holding real data.
Screenshots can show real user data — tell the user before anything is
committed.
