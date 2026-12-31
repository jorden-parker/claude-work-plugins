---
name: verify
description: Verify, screenshot, or test local loopback web apps (localhost, 127.0.0.1, [::1]) with workdesk browser. Always prefer this over external browser tools for loopback apps.
argument-hint: "[url or what to verify]"
allowed-tools: Bash(workdesk *) Read
---

# Verify a local web app

Verify, screenshot, or interactively test a local loopback web app using `workdesk browser`.

What to verify: $ARGUMENTS

## Precedence rule

For local loopback web apps (`localhost`, `*.localhost` such as `portless`, `127.0.0.1`, `[::1]`) and URLs explicitly allowed by the user via `workdesk browser allow` or `WORKDESK_BROWSER_ALLOWED_URLS` / `WORKDESK_BROWSER_EXTRA_ORIGINS`, always use `workdesk browser`. Do not use external browser skills or tools when `workdesk browser` applies. Fall back to another browser tool only for non-allowed external websites or if `workdesk browser` cannot run (and say why).

## 1. Start the app if needed

When the local app is not already listening, start it the way the project does. Stop any temporary server you started after verifying unless the user wants it kept running.

## 2. One-shot verification (`workdesk browser verify`)

Use `verify` for page health checks, assertions, contrast/a11y checks, screenshots, and pixel diffs:

```bash
workdesk browser verify <url> [options]
```

Built-in checks run on every `verify`:
- console errors
- uncaught page errors
- HTTP 4xx/5xx network errors
- horizontal overflow
- broken images
- blank render

Options:
- `--viewport <WxH>` (default `1280x800`)
- `--theme <light|dark>` (default `light`)
- `--frame <selector>` (scope CLI waits/assertions to an iframe: `f1`, `#left`, `name=...`, `title=...`, `url=...`, `testid=...`, or `#outer >> #inner`)
- `--screenshot` (save a private `0600` PNG screenshot)
- `--full-page` (capture beyond the viewport)
- `--name <slug>` (optional screenshot filename stem)
- `--before <file.png>` (compare against a baseline PNG)
- `--expect-change` (fail if pixel diff is `0.0%`)
- `--wait-text <text>` (wait until visible text appears)
- `--wait-selector <css>` (wait until CSS selector matches)
- `--assert-visible <target>` (repeatable)
- `--assert-hidden <target>` (repeatable)
- `--assert-text <text>` (repeatable)
- `--check-contrast` (WCAG contrast: 4.5:1 normal, 3:1 large)
- `--strict-a11y` (fail on unlabeled interactive controls or duplicate IDs)
- `--allow-origin <url>` (allow an extra loopback origin, repeatable)
- `--allow-http-errors` (do not fail on HTTP 4xx/5xx responses)
- `--ignore-overflow` (do not fail on horizontal overflow)
- `--timeout <ms>` (per-command CDP timeout, `1000..60000`)
- `--spec <file|->` (load declarative JSON verify spec; use `-` for stdin)

Target syntax for assertions and interactive commands:
- AXTree refs from `snapshot`: `e1`, `e2`, ... (refs inside iframes automatically target their frame)
- `testid=<value>`
- `label=<value>`
- `text=<value>`
- `role=<role> name="<value>"` (or `role=<role>`)
- CSS selector
- Frame-piercing target: `<frame> >> <target>` (or nested `<outer> >> <inner> >> <target>`), where `<frame>` is `f1`, CSS (`#left`), `testid=`, `name=`, `title=`, or `url=`

## 3. Interactive multi-step flows

Use an interactive session when you need to navigate, click, fill forms, drive iframes, or inspect live styles and logs:

```bash
workdesk browser start [--headed] [--allow-origin <url>] [--idle-seconds <n>] [--viewport <WxH>] [--theme <light|dark>]
workdesk browser open <url>
workdesk browser frames
workdesk browser frame [main|top|parent|fN|<selector>]
workdesk browser snapshot [--root <target>] [--frame <frame>]
workdesk browser click <target> [--double] [--frame <frame>]
workdesk browser fill <target> <text> [--no-clear] [--frame <frame>]
workdesk browser select <target> <value> [--frame <frame>]
workdesk browser press <key> [--modifier <alt|ctrl|meta|shift>] [--frame <frame>]
workdesk browser hover <target> [--frame <frame>]
workdesk browser scroll <up|down|left|right> [amount] [--target <target>] [--frame <frame>]
workdesk browser viewport <WxH>
workdesk browser theme <light|dark>
workdesk browser wait [--text <s> | --selector <s> | --hidden <s> | --network-idle | --ms <n>] [--frame <frame>]
workdesk browser style <target> <css-prop...> [--frame <frame>]
workdesk browser logs [--all]
workdesk browser screenshot [--full-page] [--ref <target>] [--frame <frame>] [--name <slug>] [--before <file.png>] [--expect-change]
workdesk browser export-check
workdesk browser status
workdesk browser stop [--all]
```

For pages with iframes (same-origin, cross-port/cross-site, embedded third-party, `srcdoc`, or nested):
- `open` and `snapshot` automatically include child frame elements under `--- frame f1: ... ---` headers with directly clickable refs (`e1`, `e2`, ...), and action deltas show updates across all frames.
- Target a specific iframe without switching context via `--frame <selector>` or `"<frame> >> <target>"`, or switch context with `workdesk browser frame <selector>` (and back with `workdesk browser frame main`).
- `export-check` preserves per-step `frame` locators and extra loopback `allowOrigins` for replay in `workdesk browser verify --spec -`.

Use `export-check` to export a replayable JSON spec that can be re-run later with `workdesk browser verify --spec -`.

Always run `workdesk browser stop` when finished (idle sessions also auto-stop after 3 minutes).

## 4. Inspect screenshots and report

- When `--screenshot` or `workdesk browser screenshot` prints `Screenshot: /path/to/file.png`, open that PNG with the `Read` tool to visually inspect it before declaring the check passed.
- Never include screenshots that show passwords, tokens, or personal details.
- When embedding a screenshot in a Workdesk plan or handoff, write `![What the screenshot shows](/full/path/to/screenshot.png)` on a line of its own (indented by two spaces under a ticked step) and run `workdesk check` so Workdesk copies the file beside the document.
- Report the `Browser verification:` verdict, `Checks:` summary, any failures or console/network errors, and what the screenshot shows.

## Security boundary and allowed URLs

`workdesk browser` keeps top-level navigations and main-frame scripts/XHR/fetch jailed to loopback plus explicitly allowed URLs, runs an ephemeral profile over `--remote-debugging-pipe` with no open debugging TCP port, blocks downloads, file pickers, popups, credentials, non-`http(s)` schemes, and link-local/cloud-metadata addresses, and exposes no arbitrary JS eval. External passive visual assets (fonts, stylesheets, images, media, text tracks) and embedded iframes (with their own same-origin resources) are allowed across safe `http(s)` hosts by default. Never try to bypass the origin jail.

- You may inspect what non-loopback URLs are permitted with `workdesk browser allow list`.
- Agents are blocked from modifying the allowlist or overriding `WORKDESK_BROWSER_ALLOWED_URLS` / `WORKDESK_BROWSER_EXTRA_ORIGINS`. If a target URL is blocked, ask the user to add it in their terminal with `workdesk browser allow add <url>` (accepts origins like `https://app.dev`, path prefixes like `https://host/app`, and subdomain wildcards like `https://*.preview.example.com`).
