# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Repository purpose

A Claude Code plugin marketplace (`.claude-plugin/marketplace.json`) with one plugin, `plugins/workdesk`. It writes work up as markdown documents in fixed layouts and serves them in a local web app. Installed plugins never run `npm install`; `install.sh` installs and updates via `curl | sh` in POSIX `sh`. When a plugin leaves the marketplace, add its name to `OLD_PLUGINS` in `install.sh`.

**Before adding a new document kind, layout flag, hook, skill, or CLI command, read [docs/architecture.md](docs/architecture.md).** It holds the full per-kind rules, document homes, cost/efficiency invariants, and detailed traps.

## Commands

Run from the repository root. `npm run check` runs lint, typecheck, builds with clean-diff checks on `plugins/workdesk/scripts` and `plugins/workdesk/web`, script/app/install tests, and hooks tests + plugin validation when `claude` is on `PATH`. Run `npm run setup:hooks` to activate `.githooks/` (`pre-commit` and Conventional Commits `commit-msg`).

```sh
npm run lint
npm run typecheck
npm run build:scripts && git diff --exit-code plugins/workdesk/scripts
npm run test:scripts
npm run test:app
npm run test:hooks
npm run validate:plugin
npm run test:install
npm --prefix plugins/workdesk/app run build && git diff --exit-code plugins/workdesk/web
```

Single test at a time:

```sh
node --test --test-name-pattern "<pattern>" plugins/workdesk/tests/save-and-layouts.test.mjs
npm --prefix plugins/workdesk/app test -- -t "<pattern>"
```

`npm run test:hooks` (`claude plugin test plugins/workdesk`) has no filter and runs every `*.test.ts`/`*.test.tsx` under `plugins/workdesk`.

Type-check hooks with `plugins/workdesk/app/node_modules/.bin/tsc -p plugins/workdesk` (needs git-ignored `plugins/workdesk/.claude-plugin/types/`, written by `claude --plugin-dir plugins/workdesk`). The web app supports `npm run dev` (proxies `/api` to port 4747) and `npm run lint` in `plugins/workdesk/app`.

## Architecture overview

- **`src/*.mts` -> `scripts/*.mjs`** — Zero-dependency Node CLI (`bin/workdesk` -> `scripts/workdesk.mjs`), compiled from strict TypeScript via `npm run build:scripts` (`plugins/workdesk/tsconfig.scripts.json`). Both `src/` and `scripts/` are committed. Core modules: `markdown-parser`, `layout`, `document-tidy`, `documents` (re-exports public surface), `server` (HTTP, routing, CSP, `WEB_FILE_CONTENT_TYPES`), `workdesk` (CLI dispatch, lazy imports), `places`/`moves`/`organise`/`organise-report`/`answers`, `api`, `spend`, `park`, `collectors`, `build-packet`, `stuck-packet`, `build-lessons`, `browser*.mts`.
- **`app/` -> `web/`** — Next.js App Router static export (Tailwind, shadcn). Built files in `web/` are normalized by `app/scripts/normalize-web.mjs` and committed; `workdesk serve` serves `web/` and `/api` on `127.0.0.1:4747`. Read `plugins/workdesk/app/AGENTS.md` before changing Next.js code.
- **`hooks/`** — `hooks.json` points to `hooks/register.tsx`, backed by `constants.ts`, `atoms.ts`, `guardrails.ts`, and `picker.ts`. State stored in `$.state` is typed in `types/index.d.ts` (referenced by `plugin.json`).
- **`skills/`, `layouts/`, `agents/`** — Each document kind is `layouts/<kind>.json` + `skills/<kind>/SKILL.md` (command `/workdesk:<kind>`). Saving never depends on the web app; `--no-open` skips launching it.
- **`tests/`** — CLI/script tests in `plugins/workdesk/tests/*.test.mjs`, built on `tests/helpers/sandbox.mjs`, `tests/contracts.test.mjs`, and 6 parallel domain suites (`plans-and-build`, `epics-tools-raw`, `tidy-and-names`, `server-and-api`, `cli-and-versions`, `save-and-layouts`), plus specialized suites (`browser.test.mjs`, `organise`, `owners`, `removed-worktrees`, `build-packet`, `build-lessons`, `spend-*`). Installer tests live in `tests/install.test.sh`.

Documents live at `~/Documents/Workdesk/<home>/<Folder>/<YYYY-MM-DD>-<HHMMSS>-<slug>.md` (`Projects/<repo>`, `Epics/<name>`, `Tools/<name>`, or `Personal`). See `plugins/workdesk/README.md` for all commands, layout fields, settings, and validation rules.

## High-frequency invariants and traps

1. **Bump `plugin.json` version when shipping changes.** `claude plugin update` and `workdesk update` skip downloads if `version` in `plugins/workdesk/.claude-plugin/plugin.json` is unchanged. Put update-time migrations in `install` (like `addClaudeSettings` in `src/claude-settings.mts`) and keep auto-handoff defaults synced between `src/claude-settings.mts` and `hooks/`.
2. **Edit `src/*.mts`, never `scripts/*.mjs` directly.** Run `npm run build:scripts` and commit both. Run `workdesk stop` before manual testing after changing `scripts/`, because a running server keeps old code.
3. **Commit `app/` and `web/` together.** Keep `@import "tailwindcss" source("..")` in `app/src/app/globals.css` (otherwise Tailwind scans skill prose). If `web/index.html` head tags reorder spuriously, rebuild once. Register new asset extensions in `WEB_FILE_CONTENT_TYPES` in `src/server.mts`. Do not put `style` attributes in built HTML or use `data:` images (CSP rejects both).
4. **Only hooks tests may be named `*.test.tsx`.** Web app tests must be `*.spec.tsx` and CLI tests `*.test.mjs`, because `claude plugin test` runs every `*.test.ts`/`*.test.tsx` under `plugins/workdesk`.
5. **Node 18+ and zero runtime npm dependencies.** Keep CLI/server code compatible with Node 18 built-ins only; installed plugins never run `npm install`.
6. **Hooks static-analyzer rules.** Keep the 5 `atom(...)` declarations in `hooks/register.tsx`, and write exported helpers that take `$` as `function` declarations so Claude Code's static analyzer accepts them.
7. **Warm-cache and inline skill models.** `/workdesk:build` sets `model: haiku` with `disable-model-invocation: true` because Claude Code applies a skill's `model` only when invoked directly by the user. Keep build helpers in the foreground, never fan out routine steps to subagents, and keep non-core skills out of the always-on system prompt with `disable-model-invocation: true`.
8. **`install.sh` must be POSIX `sh` and redirect `</dev/null`.** Under `curl | sh`, stdin is the script itself, so every `claude` and `loco` call needs `</dev/null`. Try all three scopes on uninstall, never hide failure output in `/dev/null`, and verify loco by reading its plugin records rather than trusting exit codes.
9. **Activate git hooks with `npm run setup:hooks`.** `.githooks/pre-commit` runs lint, typecheck, build clean-diff checks, `test:app`, all fast `plugins/workdesk/tests/*.test.mjs`, and runs the ~2-minute Chromium `browser.test.mjs` only when `src/browser*`, `app/`, `web/`, or `tests/browser.test.mjs` are staged.
10. **Contract parity and public-repo care.** `tests/contracts.test.mjs` checks that every skill appears in `.claude-plugin/marketplace.json` and both READMEs, every layout matches a skill + `pickup` + autocomplete, and shared `SKILL.md` sections match word-for-word. This repository is public: add no personal details or someone else's writing without user approval.
