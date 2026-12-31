# claude-work-plugins

Claude Code plugins for work.

## Install

To set up a whole machine in one line, with the `workdesk` command on your PATH (zsh, bash or fish):

```
curl -fsSL https://raw.githubusercontent.com/jorden-parker/claude-work-plugins/main/install.sh | sh
```

It installs the `workdesk` plugin and its command. Run it again to update. It stops a web app that is running, so the next `workdesk` starts the new version. It also removes the old plugins that are no longer here, and says which: `handoff`, `work-log`, `ticket`, `pr-review` and `journal`, which are all part of `workdesk` since version 1.0.0, and `plugin-sync`. If one cannot be removed, the last lines name it and show what Claude Code answered.

When the `loco` command is on your PATH, the installer does the same inside loco, which keeps its own plugins: it removes the old plugins there, installs or updates `workdesk`, and then reads loco's own record to check that every copy loco holds is on the version `claude` has. If an old plugin is still there or a copy is on another version, it exits with an error: the last lines name the plugin or both versions, show what loco answered, and say what to run. A loco older than its commit `a3857ee` (9 December 2026) changes only one of its two copies, so update loco first with `loco update`, then run the installer again. `workdesk update` also updates and verifies loco when `loco` is on your PATH (while only `install.sh` removes old pre-1.0 plugins).

To install the plugin alone, on Claude Code 2.1.275 or later:

```
/plugin install workdesk --marketplace jorden-parker/claude-work-plugins
```

On an older version, add the marketplace first:

```
/plugin marketplace add jorden-parker/claude-work-plugins
/plugin install workdesk@claude-work-plugins
```

To have Claude Code update the plugin by itself, run `/plugin`, open **Marketplaces**, pick `claude-work-plugins`, and turn on auto-update.

## The plugin

| Plugin                       | What it does                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| [workdesk](plugins/workdesk/) | Writes up work in fixed layouts and shows it in one local web app, with a Copy button on every field and checklists that can be ticked. Run the app with `workdesk` in a terminal |

### Start here

1. Once, run `/workdesk:setup` in Claude Code and answer its questions.
2. In a project, run `/workdesk:plan <the work>` in Claude Code, and say what to change until the plan is right. Then type `/clear` and `/workdesk:build` to have the work done.
3. When you want to stop, run `/workdesk:handoff`.
4. In a new session, run `/workdesk:pickup` to carry on.

To set up a tool from an existing repository, run `/workdesk:tool Release Helper in "/Users/sam/work tools/dev-tools"`, or `/workdesk:setup tools Release Helper in "/Users/sam/work tools/dev-tools"`, from any folder. Claude reads the repository first and asks only about details it cannot find, with choices you can click when available. The same works for epics with `/workdesk:epic` or `/workdesk:setup epics`.

The [usage guide](plugins/workdesk/README.md#how-to-use-it) shows what to type for everything else: epics, tools you build, raw documents, tickets, pull requests, your days and performance reviews.

### The commands of workdesk

| Command               | What it writes or does                                                    |
| --------------------- | ------------------------------------------------------------------------- |
| `/workdesk:setup`     | Asks a few questions, then sets up the terminal command, your tone of voice, your goals, your epics and the tools you build |
| `/workdesk:handoff`   | A handoff of this session, so a new session can continue the work. It names the saved plan of the work, and replaces the handoff it carried on from, which is kept as an earlier version |
| `/workdesk:pickup`    | Loads a saved handoff, or any other saved document, picked from a list    |
| `/workdesk:pickup-haiku` | Carries out a fully Haiku-ready non-plan handoff directly on Haiku 5.5 in a fresh session, escalating a blocked item to Opus and finishing with independent read-only Sonnet verification |
| `/workdesk:tidy`      | Brings older documents up to date mechanically, links saved plans on handoffs that name none, and tidies already-created handoffs and plans via `--replaces` (keeping earlier versions). Takes people's names out of every saved document |
| `/workdesk:organise`  | Moves saved documents to the folder of their epic, tool or repository, once you have seen the list of moves. It can be undone (runs on Sonnet) |
| `/workdesk:log`       | A work log: what was done and what is left                                |
| `/workdesk:plan`      | A plan for a piece of work, in small steps that rest on checked facts     |
| `/workdesk:build`     | Carries out a saved plan on Haiku, escalates blocked steps, has Sonnet verify the result from focused evidence or a full review, and puts screenshots in the plan |
| `/workdesk:verify`    | Verifies, screenshots or interactively tests a local loopback web app with `workdesk browser` instead of third-party browser tools |
| `/workdesk:redesign`  | Redesigns or visually upgrades any web UI using real `workdesk browser` baselines, an anti-slop Design Contract, and an independent read-only Sonnet visual critic (`workdesk:ui-critic`) |
| `/workdesk:ticket`    | A Shortcut ticket draft. Nothing is sent to Shortcut                      |
| `/workdesk:review`    | A pull request review in Conventional Comments, forked onto Sonnet. Nothing is posted |
| `/workdesk:pr-guide`  | A guide that explains a pull request and the order to read it in          |
| `/workdesk:day`       | A record of a day's work from evidence, filed under your goals            |
| `/workdesk:goals`     | The goals that day records are filed under                                |
| `/workdesk:progress`  | A summary of a period by goal, for a performance review                   |
| `/workdesk:epic`      | The notes, documents and repositories of an epic, found from any folder. Drop documents in its raw folder to have them taken in |
| `/workdesk:tool`      | The same for a tool you build and share with teammates, with who it is for and how to install and use it |
| `/workdesk:doc`       | Code-verified documentation of an aspect of one or more codebases for an epic or tool, searchable with `workdesk search` |
| `/workdesk:context`   | A raw document, such as a Word file, a PDF or pasted notes, as clean and correctly spelled markdown |
| `/workdesk:draft`     | A message, comment, email or document in your own tone of voice, saved with its project. Nothing is sent |
| `/workdesk:voice`     | How you write, learned from your own pull requests and comments at work. The first draft sets it up |
| `/workdesk:park [thought]` | 0-token quick capture to the Parking Lot, hidden from Claude's system prompt (`--list` shows open items) |
| `/workdesk:trim [status \| apply \| allow \| off \| reset]` | 0-token tool trimmer (also `workdesk trim` in your terminal): auto-snapshots live Claude Code tools and enforces an allowlist via `tool.offer` so unused or newly added tools stay out of context |

Type `#` in a message to refer to a saved document: `#handoff:<id>`, `#plan:<id>` and so on for every kind. Claude reads it beside your message.

In a terminal, `workdesk spend --top` lists your costliest recent sessions, including 1h-aware `Idle >1h cache rewrites:` diagnostics and spend tips. Run `workdesk spend --project .` from a repository or one of its worktrees to see the project's estimated spend across its worktrees. In Claude Code, Workdesk also protects both edit-heavy and read-heavy sessions with:

- **Pit-Stop guardrail:** fires before long sessions or heavy exploration burn through context or Opus turns (default `100000` tokens on 200k windows / `150000` on 1M windows, or `25` turns on Opus, configurable via `WORKDESK_PITSTOP_TOKENS`, `WORKDESK_PITSTOP_TURNS`, and `WORKDESK_PITSTOP_USD`; set `0` to disable). Choosing **Save handoff now** flows directly into the 1-click **Baton Pass** pane; on Opus it also offers a 1-click **Turn into `/workdesk:plan` for Haiku build (~5x cheaper)** pivot.
- **Auto-Handoff & compact fast-path:** triggers mid-turn at 150k tokens or half the context window, whichever comes first (`WORKDESK_AUTO_HANDOFF_TOKENS`, default `150000`; `WORKDESK_AUTO_HANDOFF_PCT`, default `50`; `0` turns it off) using a compact fast-path prompt and opening the 1-click **Baton Pass** pane (skipped when all next steps are complete; offers 1-click **Clear & plan for Haiku build (~5x cheaper)** on Opus non-plan handoffs, and opens a **Plan saved — build on Haiku (~5x cheaper)?** 1-click pane right after `/workdesk:plan` saves). Both Auto-Handoff and manual `/workdesk:handoff` update the session's active handoff (picked up, opened, `#handoff:`-referenced, plan-linked via `/workdesk:build`, or saved earlier) via `workdesk save --replaces <id>` instead of creating a duplicate, keeping the earlier version in History (pass `/workdesk:handoff --new` for unrelated work).
- **Goal-locked handoffs & milestone progress:** handoffs lock `## Goal`, preserve a concise milestone ledger in `## Done` plus `- **Progress:**` in `## Current state`, and write `None.` in `## Next steps` once done instead of inventing follow-up chores.
- **Prompt-cost hygiene:** automatic `5m`/`1h` prompt cache TTL detection (from live `promptCache`, turn usage, and transcripts) driving cache-cooling timers, cold-cache Pit-Stop triggers (`80k+` tokens), and `workdesk spend` tips; automatic low-effort dialing for handoffs/logs/housekeeping (`WORKDESK_LOW_EFFORT_BOOKKEEPING=0` to disable; `/workdesk:pickup` stays at full effort); a zero-token Opus multi-step toast pointing to `/workdesk:plan` + `/workdesk:build` instead of pushing `/model sonnet` (`WORKDESK_OPUS_TOAST=0` to disable; suppressed after `/workdesk:pickup`); the opt-in `workdesk:focus` output style (`/output-style workdesk:focus` or `"outputStyle": "workdesk:focus"` in `settings.json`, combining low-token silent tool loops and progressive disclosure with ADHD-friendly answer-first chunks, bold scan anchors, bounded choices, and cache-safe adaptive anti-drift reminders via `WORKDESK_STYLE_REMINDER=0` to disable, while preserving full detail in saved Workdesk documents and errors); and explicit-command skills hidden from the always-on model system prompt (`disable-model-invocation: true`).
- **Lean handoff pickup & Opus-to-Haiku builds:** `/workdesk:pickup` batches git checks, skips redundant full check re-runs on clean unchanged commits, supports `--step <N>` for targeted steps, stays scoped to `## Goal`, keeps noisy check output out of context, and suggests `/workdesk:plan #handoff:<id>` for non-plan handoffs with 3+ coding steps; non-checklist `#kind:<id>` references use a compact 1-sentence wrapper, and Sonnet code editing (`step-recovery`) is removed — blocked Haiku build steps escalate straight to `workdesk:hard-step` (Opus), while Sonnet stays read-only for verification and PR reviews.
- **Deterministic check receipts & cache-safe hooks (`1.64.0`):** `workdesk run-check` executes checks in a private per-document ledger with working-tree hashes, normalized error signatures, and bounded summaries (`workdesk build-packet --from-ledger`, `workdesk stuck-packet --from-ledger`, `workdesk show --next`), while `workdesk tick` enforces `Depends on:` and saves non-invasive git checkpoints. Cache-safe hooks budget oversized Bash outputs before entering the prompt cache, skip wasted background/auto compaction, suppress billed prompt suggestions on Bedrock, guard plan contracts and premature `mark-verified` calls, persist escalation caps across `/clear`, add tick-boundary Build Resets (`70k` on Haiku 5.5), exempt plan-mode/critique sessions from Auto-Handoff hijacking, and show a live status line with T-45s 5m-cache expiry warnings.

Run `workdesk build-lessons` in a repository to see which plan steps needed a stronger model or failed Sonnet's review, why, and what future plans could do differently. `/workdesk:plan` uses your selected session model, including Opus when selected, and reads these lessons automatically when making or refining a plan.

When a new plan needs broad source discovery across files, modules, or named checkouts, `/workdesk:plan` can use a single read-only Haiku scout (`WORKDESK_PLAN_SCOUT=0` disables) before Opus plans. See [planning across several checkouts](plugins/workdesk/README.md#planning-across-several-checkouts).

For routine builds, Workdesk prepares a focused review for Sonnet containing the plan, actual changes, relevant code and fresh check results (including plans with `#epic:`/`#doc:` links and `### Assumptions` sections). It uses a full independent review when the changes or the evidence need closer inspection. See [how builds are verified](plugins/workdesk/README.md#carrying-out-a-plan-at-a-lower-cost).

Every document is a markdown file in `~/Documents/Workdesk`. It is saved whether or not the web app is running: the app is only where you read it.

## Layout of this repository

```
.claude-plugin/marketplace.json   lists the plugins
package.json                      unified scripts (check, build, lint, typecheck, test, setup:hooks)
.githooks/                        pre-commit and commit-msg hooks (Conventional Commits, lint, typecheck, tests)
install.sh                        sets up a machine in one line
plugins/workdesk/
  .claude-plugin/plugin.json
  skills/<kind>/SKILL.md          one command for each kind of document, setup, pickup, tidy and organise
  output-styles/                  opt-in Claude Code output styles (workdesk:focus)
  layouts/<kind>.json             the layout of each kind of document
  hooks/                          the picker, # references, completions, guardrails, tick check, and their tests
  src/                            TypeScript sources for the workdesk CLI and web app server
  scripts/                        compiled zero-dependency .mjs output committed for install without npm install
  bin/                            commands Claude can run by name
  app/                            the web app's source (Next.js, shadcn)
  web/                            the web app's built files, committed
  tests/                          parallel domain test files, contract parity tests, and helpers/sandbox.mjs
tests/install.test.sh             the installer's tests
```

## Checks

Run `npm run check` from the repository root (runs lint, typecheck, builds with clean-diff checks on `scripts/` and `web/`, all test suites, and plugin validation when `claude` is installed). To enable the git hooks locally, run `npm run setup:hooks`.

Individual commands:

```
npm run lint
npm run typecheck
npm run build
node --test plugins/workdesk/tests/*.test.mjs
claude plugin test plugins/workdesk
claude plugin validate .
claude plugin validate plugins/workdesk
npm --prefix plugins/workdesk/app test
npm --prefix plugins/workdesk/app run build && git diff --exit-code plugins/workdesk/web
bash tests/install.test.sh
```

## Licence

MIT
