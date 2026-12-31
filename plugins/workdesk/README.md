# workdesk

One plugin for writing up work and reading it back. Claude writes each document in a fixed layout and saves it as a markdown file. A web app on this computer shows them all in one place, with a Copy button on every section and checklists you can tick.

Saving never needs the web app. A document is saved first, and the app is only where you read it. When the app cannot be opened, Claude says so in one line and carries on.

## Install

```
/plugin install workdesk --marketplace jorden-parker/claude-work-plugins
```

It needs Node 18 or later and `git`. The web app has no dependencies to install.

Then type `/workdesk:setup`. Claude asks you a few questions and sets up the rest: the `workdesk` command for your terminal, your tone of voice, your goals, and the epics you are working on and the tools you build, with their notes, documents and repositories. You can skip any part, and run it again later.

## How to use it

Type a command in Claude Code, inside the project you are working on. You can also ask in your own words, such as "write a handoff". Claude saves the document and opens its page in the browser.

### Which command do I need?

| I want to…                                        | Type                                             |
| ------------------------------------------------- | ------------------------------------------------ |
| Be asked a few questions and have it all set up   | `/workdesk:setup`                                |
| Stop now and carry on in a new session            | `/workdesk:handoff`                              |
| Carry on from where I stopped                     | `/workdesk:pickup`                               |
| Break a piece of work into steps                  | `/workdesk:plan add discount codes to checkout`  |
| Have a plan carried out                           | `/workdesk:build`                                |
| Do one step of a plan                             | `/workdesk:build only step 3`                    |
| Have Sonnet do a full review of a build            | `/workdesk:build full review`                    |
| Verify or screenshot a local web app              | `/workdesk:verify http://localhost:3000`         |
| Redesign or visually upgrade a web UI             | `/workdesk:redesign http://localhost:3000`       |
| Write down what this session did                  | `/workdesk:log`                                  |
| Keep the notes and context of an epic             | `/workdesk:epic faster checkout`                 |
| Take in the documents I dropped in the raw folder | `/workdesk:epic`                                 |
| Keep the notes of a tool I build for teammates    | `/workdesk:tool release helper`                  |
| Document how part of a codebase works             | `/workdesk:doc payment retry flow`               |
| Re-verify a codebase doc after code changes       | `/workdesk:doc refresh`                          |
| Turn a raw document into clean markdown           | `/workdesk:context ~/Downloads/brief.docx`       |
| Write something that sounds like me               | `/workdesk:draft tell Sam we need a higher limit` |
| Draft a Shortcut ticket                           | `/workdesk:ticket reset email is never sent`     |
| Understand a pull request before I review it      | `/workdesk:pr-guide 123`                         |
| Draft my review of a pull request                 | `/workdesk:review 123`                           |
| Save the goals I am measured on                   | `/workdesk:goals <paste your goals>`             |
| Record my day                                     | `/workdesk:day`                                  |
| Get ready for a performance review                | `/workdesk:progress this quarter`                |
| Tidy up documents saved by an older version       | `/workdesk:tidy all`                             |
| Trim unused Claude Code tools to save context     | `/workdesk:trim`                                 |
| Move documents to where they belong               | `/workdesk:organise`                             |
| Make a plan I already have simple and right       | `/workdesk:plan simplify`                        |
| Ask about a saved document                        | Type `#` and pick it, then ask                   |
| Read everything I have saved                      | `workdesk` in a terminal                         |

### Work that takes more than one session

1. Run `/workdesk:plan <the work>`. Read the plan in the browser, and tell Claude what to change.
2. Type `/clear`, then `/workdesk:build`. Claude carries out the plan on Haiku, ticks each step as it finishes it, and has Sonnet verify the work. It puts screenshots of the result in the plan. Review the work from the plan's page.
3. When you want to stop, run `/workdesk:handoff`. It ticks what is done, and names the plan in its first next step.
4. Open a new session in the same project and run `/workdesk:pickup`. Claude reads the handoff back to you and starts on its first step that is not ticked. When that step is the plan, it tells you to type `/workdesk:build`.

If you find something new on the way, say so: "add to the handoff that checkout breaks on an empty basket". Claude puts it where the work needs it. For work people can see, ask "update the handoff with evidence", and the screenshots go in.

### An epic

1. Run `/workdesk:epic <the epic>` in any folder. Give it what you have: the goal, notes, files, links and repositories. With a repository path, such as `/workdesk:epic Faster Checkout in "/Users/sam/work projects/checkout"`, Claude reads the repository first and asks about what is still unclear, with choices you can click when available.
2. Add to it whenever you learn something: `/workdesk:epic billing caps requests at 50 a second`, or `/workdesk:epic add ~/Downloads/brief.docx`.
3. Drop documents into the epic's raw folder, such as `~/Documents/Workdesk/Epics/faster-checkout/Raw/`, and type `/workdesk:epic`. Claude takes in every new or changed one.
4. In a new session, in any folder, ask about the epic by its name, run `/workdesk:pickup epic`, or type `#epic` and pick it.

A raw file is turned into clean markdown first, as `/workdesk:context` does, and the epic links to the clean copy. The raw file is kept in the raw folder, so everything lives in Workdesk. See [Epics and their documents](#epics-and-their-documents).

### A tool you build

`/workdesk:tool <the tool>` does the same for a project of your own that serves your work, such as a developer tool you share with teammates. Its document also says who the tool is for and how to install and use it. Start from an existing checkout with `/workdesk:tool Release Helper in "/Users/sam/work tools/dev-tools"` or `/workdesk:setup tools Release Helper in "/Users/sam/work tools/dev-tools"` from any folder. Everything under [An epic](#an-epic) works the same way: `/workdesk:tool the installer needs Node 18` adds a note, `/workdesk:tool` alone takes in its raw folder, and `/workdesk:pickup tool` or `#tool` loads it in a new session.

### Documenting aspects of a codebase

`/workdesk:doc <aspect>` writes code-verified technical documentation for an aspect of one or more codebases tied to an epic or tool (or standalone), saved with that epic or tool.

- **Cross-repository by default.** When tied to an epic or tool, Claude reads its listed repositories and documents the aspect across every relevant one. Ask for one repository (for example, "only in `billing`") to scope inspection and `## Repositories` strictly to that repository.
- **Linked both ways.** Each doc names `#epic:<id>` or `#tool:<id>` under `## Epic or tool`, and adds `#doc:<id>` under that epic or tool's `## Documents`.
- **Easy to find and keep fresh.** Use `workdesk search --kind doc "<terms>"` to search across docs, `#doc:<id>` to load one in a message, and `/workdesk:doc refresh` to check `git` changes since each repository's `Verified commit` and update what drifted.

### A message, a comment or an email

1. Run `/workdesk:draft <what to say, and to whom>`. The first time, Claude learns how you write before it drafts anything. See [Drafts in your own voice](#drafts-in-your-own-voice).
2. Copy the text from the page. Nothing is sent for you.
3. Tell Claude what does not sound like you. It changes the draft, and remembers it for the next one.

### A pull request

1. Run `/workdesk:pr-guide 123`. Read the files in the order it gives, and tick each one off.
2. Run `/workdesk:review 123`. Claude drafts the comments.
3. Use the Copy buttons on the page to paste each part into GitHub. Nothing is posted for you.

With no number, both use the pull request of the branch you are on.

### A ticket

1. Run `/workdesk:ticket <what is wrong or wanted>`. To turn a plan into tickets, say "draft tickets from the plan".
2. Use the Copy buttons on the page to paste each field into Shortcut. Nothing is sent for you.

### Your days and your performance review

1. Once per review period, run `/workdesk:goals <paste your goals>`.
2. At the end of each day, run `/workdesk:day`. It asks one question afterwards: what did you do that left no trace? You can also say it straight away: `/workdesk:day helped Sam with the release`. For a day you missed, `/workdesk:day yesterday`.
3. Before a review, run `/workdesk:progress`. It covers the whole period, or the one you name, such as `last month`.

### Good to know

- **To change a saved document**, tell Claude what to change.
- **To pick an older document**, run `/workdesk:pickup plan` and choose from the list. It works for every kind.
- **To load a document without starting its work**, type `#` and pick it.
- **To see what is saved**, run `/workdesk:pickup list`.
- **Automatic mid-turn handoff at 150k tokens or 50% context:** After 4+ work tool calls (including heavy exploration/reads, not only file edits), when live session context reaches `150000` tokens (`WORKDESK_AUTO_HANDOFF_TOKENS`) or `50%` of the window (`WORKDESK_AUTO_HANDOFF_PCT`), whichever comes first, Workdesk triggers a 2-stage soft-to-hard pivot using a compact fast-path prompt: first warning Claude to wrap up, then after 3 grace work calls or `+3%` headroom blocking non-handoff edits and commands (with a `classic.Stop` backstop if the turn tries to end without saving). Both Auto-Handoff and manual `/workdesk:handoff` update the session's active handoff in this project (picked up, opened, `#handoff:`-referenced, plan-linked via `/workdesk:build`, or saved earlier in the session) via `workdesk save --replaces <id>` instead of creating a new one, keeping the earlier version in History (pass `/workdesk:handoff --new` for unrelated work). Handoffs lock `## Goal`, keep a milestone ledger in `## Done` plus `- **Progress:**` in `## Current state`, and write `None.` in `## Next steps` when complete. Once idle, a 1-click **Baton Pass** pane opens (`1` clear & plan for Haiku build on Opus non-plan handoffs, clear & pick up, or prefill `/workdesk:build` when a plan is linked; falling back gracefully to a toast/log outside the terminal; skipped entirely when all next steps are complete). Saving a plan via `/workdesk:plan` also opens a 1-click **Plan saved — build on Haiku (~5x cheaper)?** pane when idle.
- **Automatic Pit-Stop guardrail:** After 4+ work tool calls (including read-heavy exploration) in a session, Workdesk checks session size before running your next prompt and opens a quick Pit-Stop prompt when context reaches `100000` tokens (`150000` on 1M windows) or an Opus session reaches `25` turns (offering **Save handoff now**, which flows directly into the 1-click **Baton Pass** pane; on Opus, **Turn into `/workdesk:plan` for Haiku build (~5x cheaper)**; **Continue**; or **Silence for this session**). Configure thresholds with `WORKDESK_PITSTOP_TOKENS`, `WORKDESK_PITSTOP_TURNS`, and `WORKDESK_PITSTOP_USD`, or set any of them to `0` to disable it.
- **Prompt-cache and effort efficiency:** Workdesk detects your actual `5m` vs `1h` prompt cache TTL from live `promptCache`, turn usage, and session transcripts to drive cache-cooling timers, proactive cold-cache Pit-Stop triggers (80k+ tokens), and tailored `workdesk spend` tips. Handoffs, logs and housekeeping automatically dial down effort (`WORKDESK_LOW_EFFORT_BOOKKEEPING=0` to disable), while `/workdesk:pickup` stays at full reasoning effort. Multi-step un-planned work on Opus triggers a zero-token toast pointing to `/workdesk:plan` + `/workdesk:build` (`WORKDESK_OPUS_TOAST=0` to disable; suppressed after `/workdesk:pickup`). Sonnet code editing (`step-recovery`) is removed — blocked Haiku build steps escalate straight to `workdesk:hard-step` (Opus), while Sonnet stays read-only for verification and PR reviews. Explicit-command skills use `disable-model-invocation: true` so they stay out of the always-on model system prompt.
- **Focus output style (`workdesk:focus`):** Workdesk bundles an opt-in, low-token, ADHD-friendly engineering output style (`output-styles/focus.md`, keeping Claude Code's coding instructions, replacing `workdesk:terse`) designed for both lower token spend and lower cognitive load: silent tool loops (0 prose before/between tool calls, batched targeted commands), bottom-line-first outcomes, scannable chunks with bold 1–3 word lead-in anchors (no prose walls), `path:line` and check-count citations instead of code/diff/doc echoes, summary-before-depth progressive disclosure, bounded choices (max 2–3 options with **Recommended:** first), calm neutral errors, and crisp **Done** closure or one **Next:** step—while explicitly preserving full detail inside saved Workdesk documents (`plan`, `handoff`, `draft`, `review`, `doc`, `ticket`), errors, and safety warnings. When `workdesk:focus` is active, cache-safe hooks detect tool-narration or prose-wall drift (plus long-session drift every 4 plain turns at `>= 25k` tokens) and attach a tiny one-line reminder on the next plain prompt (`WORKDESK_STYLE_REMINDER=0` disables). Enable it with `/output-style workdesk:focus`, via `/config` → **Output style**, or persistently in `~/.claude/settings.json` with `"outputStyle": "workdesk:focus"` (takes effect after `/clear` or in a new session).

## Commands

| Command                        | What it does                                                                                   |
| ------------------------------ | ---------------------------------------------------------------------------------------------- |
| `/workdesk:setup [part]`       | Ask a few questions, then set up the terminal command, your tone of voice, your goals, your epics and the tools you build. A part is `command`, `voice`, `goals`, `epics` or `tools` |
| `/workdesk:handoff [--new] [focus]` | Save a handoff of this session so a new session can continue the work. Updates the active session handoff via `--replaces` unless `--new` is passed |
| `/workdesk:pickup`             | Load this project's newest unfinished handoff, check it against the repository, and continue              |
| `/workdesk:pickup <kind> [id]` | Load a saved document of any kind: the newest unfinished one, or the one whose id contains `[id]`             |
| `/workdesk:pickup-haiku [id]`  | Carry out a fully Haiku-ready non-plan handoff directly on Haiku 5.5 in a fresh session, escalating at most one blocked item to Opus and finishing with read-only Sonnet verification |
| `/workdesk:tidy [kind] [id \| all \| names]` | Bring older documents up to date mechanically, link saved plans on handoffs that name none, and tidy already-created handoffs and plans using `--replaces` so earlier versions are kept. Take people's names out of every saved document |
| `/workdesk:organise [kind \| folder \| undo]` | Move saved documents to the folder of their epic, tool or repository, after questions about what is unclear and your yes to the list of moves (runs on Sonnet). Copy in documents from a folder outside Workdesk. Undo the last clean-up |
| `/workdesk:log [focus]`        | Write a work log: what was done, with evidence, and what is still to do                        |
| `/workdesk:plan <work>`        | Plan a piece of work: goal, scope, approach, a checklist of steps with time estimates, risks   |
| `/workdesk:plan simplify [id]` | Make a saved plan again in simple steps, with every fact proven anew. The earlier version is kept |
| `/workdesk:build [id] [only step 3] [full review]` | Carry out a saved plan on Haiku, with stronger models for blocked steps, focused or full Sonnet verification and screenshots of the result in the plan |
| `/workdesk:verify [url or what to verify]` | Verify, screenshot, or interactively test a local loopback web app with `workdesk browser` |
| `/workdesk:redesign [url, page, or what to redesign]` | Redesign or visually upgrade any web UI with real browser baselines, an anti-slop Design Contract, and an independent read-only Sonnet `workdesk:ui-critic` review |
| `/workdesk:ticket <what>`      | Draft a Shortcut story with every field. Nothing is sent to Shortcut                           |
| `/workdesk:review [pr]`        | Draft a pull request review in [Conventional Comments](https://conventionalcomments.org/), forked onto Sonnet. Nothing is posted |
| `/workdesk:pr-guide [pr]`      | Explain a pull request and the order to read it in. Nothing is posted                          |
| `/workdesk:day [day] [what else you did]` | Record a day's work from the evidence, filed under your goals                       |
| `/workdesk:goals [goals]`      | Save or show the goals that day records are filed under                                        |
| `/workdesk:progress [period]`  | Sum up the day records by goal, for a performance review                                       |
| `/workdesk:epic [epic, or what to add]` | Keep an epic's notes, documents and repositories in one document, take in its raw folder, or show it |
| `/workdesk:tool [tool, or what to add]` | Keep the notes, audience, install steps, documents and repositories of a tool you build in one document, take in its raw folder, or show it |
| `/workdesk:doc [aspect \| refresh [id]]` | Document or look up how an aspect of one or more codebases works for an epic or tool, across repositories unless scoped to one |
| `/workdesk:context [file, link or text]` | Turn a raw document into clean, correctly spelled markdown, and save it. With nothing named: what waits in the raw folder |
| `/workdesk:draft <what to write>` | Draft a text in your own tone of voice, and save it with the project it is about. Nothing is sent |
| `/workdesk:voice [texts, notes, or what to change]` | Learn how you write, or show or correct what was learned                |
| `/workdesk:park [thought]`     | 0-token quick capture to the Parking Lot, hidden from Claude's system prompt (`--list` shows open items) |
| `/workdesk:trim [status \| apply [--web] \| allow <name...> \| off <name...> \| reset]` | 0-token tool trimmer (also `workdesk trim` in your terminal): auto-snapshots your live Claude Code tool list on session start (`~/.local/share/workdesk/tool-catalog.json`) and enforces an allowlist via `tool.offer` so only core coding tools + your allowed list are offered (override path with `WORKDESK_TRIM_FILE`) |

- Each command that writes a document saves it and opens its page in the web app.
- Ask Claude to change a saved document and it edits the file, checks it against the layout, and opens it again.
- `[pr]` is a number, a URL or a branch. With none, it is the current branch's pull request.
- The kinds are `handoff`, `log`, `plan`, `ticket`, `review`, `pr-guide`, `day`, `goals`, `progress`, `epic`, `tool`, `doc`, `context`, `voice` and `draft`. Each command is named after the kind it writes.
- The parts of `/workdesk:setup` complete as you type: after the command, type the first letter of a part, such as `e`, and Tab writes `epics`. Before the first letter, Claude Code shows the names of the parts but no list. Like the picker, this needs a Claude Code version that loads hooks modules.

### The picker

`/workdesk:pickup` typed alone opens a list of the project's handoffs when there are two or more, showing checklist progress on documents that have checklists. `/workdesk:pickup plan` does the same for plans, and so on for every kind. `/workdesk:build` typed alone opens the list of plans, and builds the one you pick. `/workdesk:plan simplify` opens the same list, and makes the one you pick again. `/workdesk:doc refresh` opens the list of codebase docs, and re-verifies the one you pick. The arrow keys move, Enter picks, the digits 1 to 9 pick a row directly, and Esc cancels. Documents with every item ticked come last.

- With one document of the kind, it loads that one.
- `/workdesk:build` with words after it opens no list. It builds the plan whose id you typed, or the newest unfinished one when the words are an instruction, such as `only step 3`.
- `/workdesk:plan simplify` with words after it opens no list either. It takes the plan whose id you typed.
- `/workdesk:doc refresh` with words after it opens no list either. It takes the codebase doc whose id you typed.
- `/workdesk:pickup <kind> list` prints the documents instead.
- The picker needs a Claude Code version that loads hooks modules. Where it cannot be shown, the newest document that is not finished is loaded, or the newest one when all are.

A handoff or a work log is checked against the repository, read back to you, and continued from its first unticked item. To keep pickup lean, `/workdesk:pickup` batches git checks, skips redundant full check re-runs on clean unchanged commits, supports `--step <N>` for targeted handoff steps, keeps noisy check output out of context, and stays at full reasoning effort. A plan is checked and read back, and `/workdesk:build` carries it out. Claude ticks each item in the document's file as it finishes it, as "Ticking off what is done" below says. Any other kind is loaded as reference (using a compact one-sentence wrapper for non-checklist `#kind:<id>` references).

### Ticking off what is done

Claude ticks an item in the document's file as soon as it is finished and checked. This holds for a document it picked up, one it saved in the same session, and one you named with `#` and asked it to work on.

With each tick, Claude also corrects what the document says about where the work stands: Current state in a handoff, Summary in a work log. So that section agrees with the ticks. When you tick a box yourself in the web app, only the box changes.

Workdesk checks the ticks when Claude finishes its turn. If Claude opened a document with items left, then did work, and no item in it changed, Workdesk sends it back once to look again. Claude then ticks what is done, writes what is left as subtasks, or says that nothing in the document was finished.

- It asks once. After Claude answers that nothing was finished, it does not ask about that document again until the document is opened again.
- It sees that something was ticked, not that everything was. When Claude finishes three items and ticks two, it does not notice. It does not check that Current state was corrected either.
- Reading, `git add`, `git commit`, `git push` and `workdesk` commands do not count as work.
- Like the picker, it needs a Claude Code version that loads hooks modules.

### A handoff and its plan

Each command has one job, and none does the job of another:

| Command | Its one job |
| :- | :- |
| `/workdesk:plan` | Decides the steps. It never does them. |
| `/workdesk:build` | Does the steps of a plan. It never changes them. |
| `/workdesk:handoff` | Records where you stopped. |
| `/workdesk:pickup` | Carries on a handoff. It never loads the plan. |

- When a plan of the work is saved, the handoff names it in one line, its first next step: `Continue #plan:<id> by typing /workdesk:build`. It holds nothing else of the plan.
- The handoff ticks the plan's finished steps, so that build does not do them again.
- When no plan is saved, the unfinished steps go in the handoff itself. No command but `/workdesk:plan` makes or offers a plan.
- When a handoff's next step is the plan, pickup stops and tells you to type `/workdesk:build <id>`. Type it in the same session, so that what the handoff says still counts.
- What you say about a plan changes the plan, and "looks good" does not start the work. You start it with `/workdesk:build`.
- `/workdesk:tidy` links a saved plan to a handoff that names none. It never makes one. It also tidies already-created handoffs and plans into the current scannable layout—saving each replacement with `--replaces` so the earlier version stays intact. Pass no arguments (the newest handoff and its linked plan), `plan [id]`, `handoff [id]`, `<id>`, or `all`. It runs `workdesk tidy` first.
- In the web app, the reference in the handoff is a link to the plan.

### How a plan stays simple and right

A plan goes wrong when it rests on a guess, or when its steps are too vague to follow. `/workdesk:plan` works against both:

- **It proves the facts first.** Before it writes a step, it opens the code, runs the commands the plan will name, makes a bug happen, and searches for every place the change touches.
- **It asks you only what is yours to decide.** Each question comes with what it found, two or three answers with what each costs, and a recommendation. It waits for your answer, and never saves a plan with a guess in its place.
- **What only the work can show becomes step 1.** The plan then ends where the answer starts to matter.
- **Each step is one small change** that a small model such as Haiku could make without deciding or looking for anything. It says what changes and how to tell that it is done. Three to seven steps is usual, and above ten the plan covers only the first useful part.
- **Haiku proves comprehension before you see the plan.** The subagent `workdesk:plan-reader` sees only the plan and the repository, and returns a 3-line Teach-Back per unticked step (`Anchor:`, `Test:`, `Gap/Guess:`) from actual files. Warm Opus grades every claim against the code, tightens blind spots, and records verified test/mock harnesses in `## Background`.
- **The plan is written once.** Workdesk allocates a private draft, Claude writes the Markdown using its file tool, and a short `workdesk save` command validates and saves it. If the save is denied or validation fails, the draft can be corrected or retried without generating the whole plan again. The same workflow is used when simplifying a plan.
- **The planner reads build lessons first.** It runs on your selected session model, including Opus when you select it. It uses earlier escalations and verification findings from the repository to spot assumptions, missing cases and underspecified steps, and checks those observations against the current code. When refining a plan, it also reads the lessons from that plan and its earlier versions.
- **Steps are in the order to do them,** and `save` refuses a plan where they are not.
- **A change touches only what it is about.** The other steps keep their words and their order, and Claude tells you which ones changed.

None of this makes a wrong plan impossible. When `/workdesk:build` finds that a fact the later steps rest on is wrong, it stops and tells you, and does not work around it. `/workdesk:plan <what is true>` then corrects the plan in one go.

### Planning across several checkouts

`/workdesk:plan` uses your selected model for planning. On a new plan with several checkouts to investigate, it can call one read-only Haiku scout during a paid Opus session when that would help gather source facts. For example, from your gateway worktree:

```
/workdesk:plan Plan an API contract update across this gateway, ../../web-client/current and ../../shared-contracts/current
```

- Give the actual checkout or worktree paths, relative to the current checkout or absolute, so the scout reads the versions you mean. It examines the current checkout and the relevant sibling paths you name. Share only source you want the model to see; do not name credential stores, personal document folders or secrets.
- The scout gathers source facts and references, and Opus keeps responsibility for interpreting them, checking uncertain or consequential facts, choosing the design, proving checks and writing the plan. The separate plan-reader still reviews it. The scout does not implement the plan or change files.
- The planner handles small or single-checkout plans directly. Sessions launched through loco and local-model sessions use direct discovery. If Opus or a paid scout is unavailable, the scout is denied, or its evidence is incomplete, it continues with direct discovery. Plan corrections and `simplify` also use direct discovery.

In one synthetic multi-repository planning comparison, the scout lowered estimated model cost by about 15% while taking longer and producing a plan that needed more corrections. Savings and quality depend on the task; Opus must still establish every decisive fact and step dependency.

### Making an existing plan simple

`/workdesk:plan simplify` makes a plan you already have again. It opens the list of plans to pick from when there are two or more. To name one yourself, type part of its id: `/workdesk:plan simplify gateway`.

- It keeps the goal, the scope and what you decided. It proves every fact again, against the code as it is now, and writes the steps new.
- A ticked step is checked too. When its result is there, it leaves the list. When it is not, it becomes a step again, and Claude tells you.
- The new plan replaces the old one, which is kept as an earlier version with its ticks and pictures.
- Claude tells you which facts in the old plan were wrong, and what it left out and why.
- `/workdesk:tidy` is not the same: it changes how a plan reads, and checks nothing in it. It does link a handoff to the new plan.

### Carrying out a plan at a lower cost

`/workdesk:build` works through a saved plan's unticked steps from the top. A step that depends on another waits until that one is ticked. You type it once: it does not wait for you between steps.

- **It runs on Haiku** by default. Your own model is back with your next message.
- **A blocked step, plan update, or review repair goes to Opus with a bounded packet.** `Needs judgement:` steps, security/data-loss risks, and Section 3 review repairs escalate to `workdesk:hard-step` (Opus) with a `<=48 KB` diagnostic packet from `workdesk stuck-packet` (diff, raw log tail, and `±40`-line stack-trace slices). When Haiku gets stuck on a routine step (after two genuine failed checks, or immediately if a cited file, symbol, or command is missing), it sends a `workdesk stuck-packet` to `workdesk:plan-updater` (`agents/plan-updater.md` on Opus, capped at 1 replan per step and 2 per cold build run): `plan-updater` is strictly read-only on repository code, records the build lesson first before editing, and updates only the saved plan in place when `## Goal` and `## Scope` hold (with at most one unplanned fallback to `hard-step`). If the blocker requires changing goal or scope or a user trade-off, it leaves the plan untouched and returns `Result: needs-user`, opening Baton Pass in `replan` mode for 1-click `/workdesk:plan`. Cold builds cap unplanned `hard-step` escalations at 1 per run (exempting `Needs judgement:` steps). Sonnet stays strictly read-only for independent verification.
- **The build records why a step escalated**, and what would have made it easier to carry out (`plan-updater` records its build lesson before editing, enforced by hooks, and `/workdesk:plan` also records one before editing or simplifying when updating a plan because a build got stuck). A substantive Sonnet verification finding also becomes a planning lesson.
- **Every step is checked** before it is ticked. After escalation the build runs the step's `Done when:` again.
- **The plan becomes the document to review.** Under each step that changed something you can see, it puts a screenshot of the result. When the plan's Background has a picture from before the work, the two show the same page at the same width.
- **Sonnet reviews the work independently** at the end. For an ordinary whole-plan build started from the saved commit with a clean checkout and every step unticked, Workdesk gathers the complete plan, the actual Git changes, relevant source and fresh check results into a focused review packet (including plans containing `#epic:`/`#doc:` links or `### Assumptions` sections). Sonnet checks the evidence against the plan and looks for defects and missing cases. This saves the repeated source-reading requests of a full review.
- **A full review is used when needed.** A resumed or partial build, unrelated changes, missing evidence, or a request from Sonnet for more context goes through the full independent review. So do changes needing judgement, changes to security, sensitive data or migrations, irreversible effects, or visual and manual checks. Ask for one at any time with `/workdesk:build full review`, or `/workdesk:build <id> full review` for a particular plan.
- **The verification standard stays the same.** A whole-plan build must pass every `Done when:` and `## Checks` requirement, the plan layout check and independent Sonnet review of the unchanged result. A failed or unavailable review leaves verification pending until resolved. A partial build reviews the selected completed work.
- **The checks must run the intended tests.** The build keeps private, complete check logs from the first step, including required failures before implementation. For a focused review it runs fresh final checks after recording the implementation fingerprint. Sonnet checks the failing assertion and final test results. An empty selection, unexpected skips or a passing test file that ran no tests cannot establish verification.

It stops for you when a step deploys, sends, posts, deletes data or needs an answer, and when a fact the plan rests on turns out to be wrong. Claude Code's usual permission questions still appear.

- Type `/clear` first. The plan holds what the work needs, and a short session costs less on every request.
- Type the command yourself to use the build's Haiku model setting.
- Answer a question it asks with `/workdesk:build <your answer>`. A plain reply goes to your session's own model.
- With two or more plans saved, `/workdesk:build` typed alone lets you pick one.
- To do part of a plan, say which steps: `/workdesk:build only step 3`. Put part of the plan's id first when it is not the newest one.
- To carry on later, type `/workdesk:build` again and pick the plan. The ticks say where it stopped.
- In auto mode, or where your organisation limits the models, Claude Code can keep the session's own model. The build states the model when it knows it. In a local-only session it keeps the work local and reports a pending verification when Sonnet is unavailable.

### How build lessons improve future plans

`workdesk build-lessons` shows the latest escalation and verification lessons for the current Git repository. Each entry names the saved plan and step, the model or tier involved, the reason, and a concrete improvement for future plans. A whole-plan issue is recorded as a review finding.

- New plans read the recent lessons automatically. Plan refinements and simplifications prioritize the plan's own history, including earlier versions.
- Lessons are kept across sessions and linked worktrees in private Markdown files under `~/Documents/Workdesk/.build-lessons/`. The command prints the repository's history folder if you want to inspect every earlier record. A custom Workdesk folder uses its own history.
- Repeated identical records are deduplicated. A diagnosis refined after escalation is retained alongside the earlier observation. The short list uses the latest observation for each step revision and model route.
- The stored text is a short diagnosis and planning improvement. The build leaves raw logs, code, prompts, credentials and personal details out.
- In the web app, build lessons appear in a **Plan sidebar card** on each plan's page and in a **collapsible panel on the Index page** so you can inspect lessons without leaving Workdesk.

### One current handoff, and its earlier versions

A saved handoff keeps its steps. Its ticks and its Current state follow the work, and new steps wait for the next handoff.

While Claude works from a handoff, a plan or a work log, it changes the document in four ways only:

- It ticks an item that is finished and checked.
- It puts a screenshot of the result under a ticked item, when the item changed something you can see.
- It writes what is left of an item under it as indented `- [ ]` subtasks, and leaves the item unticked. It never adds, rewords or reorders an item.
- It corrects Current state in a handoff, or Summary in a work log, so that it agrees with the ticks.

Work that belongs to no item is not written into the document. Claude tells you about it when it stops.

When the session stops, `/workdesk:handoff` saves a new handoff that replaces the one it carried on from:

- The new handoff is written whole, from the state as it is then. Finished steps leave Next steps, and new work takes its place in order.
- **Nothing is deleted.** The earlier handoff is kept as it was, with its ticks and its last Current state.
- The picker, the `#` typeahead, `workdesk list` and the web app's list show the newest one only.
- Asking Claude to update a handoff after more work does the same. A correction, such as a wrong path, is still made in the file.

To read the history:

- In the web app, the newest handoff's page lists its earlier versions as links, and an earlier version links to the one that replaced it.
- `workdesk list handoff --history` prints the earlier versions too, each with the id of the one that replaced it.
- `/workdesk:pickup handoff <id>` and `#handoff:<id>` still load an earlier version. Claude says that a newer one replaced it.

### Referring to a saved document

Type `#` in a message and the typeahead lists this project's saved documents of every kind, newest first. Taking a row writes `#<kind>:<id>`, for example `#plan:2026-12-21-112315-gateway-plan`, and Claude reads that document beside your message.

- A whole id also loads a document of another project. The typeahead lists this project's first, then the epics, tools, context documents and voice profile, which belong to no project.
- `#pl` narrows the list to plans. `#handoff:cache` narrows it to the handoffs whose id contains `cache`.
- A row writes the whole id, so the reference names one document. Typed by hand, part of an id is enough when only one document has it: `#plan:gateway`. When several have it, nothing is loaded and Claude tells you which ids matched.
- A reference is for reading. Claude answers from the document and does not continue its work unless you ask it to, such as `do step 2 of #plan:gateway`. Then it ticks the step. To continue the whole of it, use `/workdesk:pickup`.
- Several references in one message each load. A `#` word whose first part is not a kind with saved documents, such as `#red:500`, is left alone.
- Like the picker, references need a Claude Code version that loads hooks modules.
- A reference written inside a saved document is a link to that document in the web app. It must give the whole id of a document, and not be in backticks. The document may be saved in another project.

### Adding a step to a saved handoff or plan

Ask Claude to add what you found, such as "add to the handoff that checkout breaks on an empty basket". The steps are kept in the order to do them, so the new step goes where the work needs it, not at the end.

- A plan is changed in its file. The steps are numbered again from the top, and the step numbers in `Depends on:` lines and in other sections, and the total of the estimates, are corrected with it.
- A handoff is saved again as a new version with the step in its place, or `/workdesk:plan` puts the step into the plan the handoff links.
- What needs another person, such as a key or an answer, becomes an early step, so the wait does not hold up the end.

### Step numbers and steps that depend on others

The steps of a plan, the next steps of a handoff and the to-do list of a work log have their number in the line, so "step 3" is the line that starts with 3:

```markdown
- [ ] 1. **Add session middleware** in `src/gateway/auth.ts` (about 15 minutes)
- [ ] 2. **Remove old check** in `src/routes/session.ts` (about 45 minutes)
  - Depends on: step 1
```

- `save` and `check` write the numbers that are missing. Subtasks have none.
- A step can depend on any step above it. `save` and `check` refuse one that depends on an unticked step further down.
- It waits until the steps it names are ticked: `/workdesk:build` and `/workdesk:pickup` pass over it until then, and the web app's highlight does too.
- Documents saved before this get their numbers when they are next checked. `workdesk tidy` numbers all active plans, handoffs and work logs at once.

### No quotes of you

Handoffs and plans state what you asked for and decided as plain rules, and never quote you. To take the quotes out of the ones already saved, run `/workdesk:tidy all` in each project. It saves a new version of each document it changes, and the earlier version keeps the quotes.

### No names of people

Documents say what someone does, such as the designer or a reviewer, and never who they are. Email addresses and user names are left out too.

- **To take names out of what is already saved,** run `/workdesk:tidy names`. It covers every kind of document in every project, with archived documents, earlier versions and the change logs. `/workdesk:tidy` and `/workdesk:tidy all` do it as their last step.
- Claude shows you each name and what it will write instead, and changes nothing before you agree. It cannot be undone.
- **Two places keep names,** because they are sent with them: the text of a draft, and the requester, owners and followers of a ticket.
- A name in a path, a branch, a command or a link stays, because it would stop working. So does one in a file's own name. Claude tells you which.

### Names, spelling and grammar

You can type fast or dictate. Claude corrects the spelling, grammar and capital letters of what it saves, and keeps every exact value.

- **The names of epics, tools, codebase docs and context documents are in title case**, such as Faster Checkout. `save` and `check` refuse one that is not. The titles of other documents say what the work is, so they are written as sentences, such as "Move sign-in to the gateway".
- **Project and repository names stay exactly as written, in backticks**, in titles, sentences, and across the web app (for example `` `checkout-web` `` and `` `acme-api` ``), and the web app renders backticked spans in titles as inline code. Editing a file's `# Title` line takes effect immediately on refresh (run `workdesk check` to validate and sync front matter `title:`). The filter finds a project by either exact name or with spaces instead of dashes.
- Folders, branches, paths, commands and code stay exactly as they are.
- `/workdesk:tidy all` corrects the handoffs and plans you saved before.

### Screenshots in a document

Every kind of document can hold screenshots that Claude took. Ask for one, such as "put a screenshot of the login page in the plan", or let Claude add one where the reader needs it.

- When a handoff or a plan is about something you can see, such as a page, a design or the data on it, Claude takes the screenshot without being asked. It shows the page as it is now, and the result under each finished item. When it cannot take one, the document says `No screenshot:` and why.
- A document that only names a screenshot is not saved: the picture itself has to be in it.
- Claude writes `![What it shows](/full/path/to/screenshot.png)` in a section. Saving copies the file beside the document, so the original can be deleted.
- The web app shows the picture in its section, as wide as the section. A tall picture scrolls in its own frame. Click it to see it at the size of the window, and press Escape to close it.
- A session that picks the document up, or is given it with `#`, is told the path of each picture and can open it.
- The screenshot must be a file. A picture that Claude only saw in the conversation cannot be added until it is taken again into a file.

### Documents a document names

A document never sends you to a file in your Downloads folder. When it names one, such as a PDF or a Word file, `save` and `check` copy the file into Workdesk and change the path to the copy. The original stays, and you can delete it.

- The copy goes beside the document, into the folder that also holds its screenshots. What an epic or a tool names goes into its raw folder instead.
- It works for documents: PDF, Word, Excel, PowerPoint, Pages, Numbers, OpenDocument, RTF, markdown, text, CSV, HTML, email and subtitle files. It never copies settings, keys or code, a file in a hidden folder, or a file in a git repository.
- The command prints `Kept in Workdesk:` with both paths for each file it copied, and `Not kept in Workdesk:` with the reason when it could not.
- `workdesk tidy` does the same for every document that is already saved. Documents that a newer one replaced, and archived ones, stay as they are.

### When something is not working

| What is wrong                                   | What happens                                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| The web app cannot start, or its port is taken  | The document is saved. The command says `Not opened in the app:` and why, and Claude carries on   |
| The `workdesk` command cannot run at all        | Claude writes the file itself into the kind's folder, and says it was saved without the layout check |
| The picker cannot be shown                      | `/workdesk:pickup`, `/workdesk:build` and `/workdesk:plan simplify` load the newest unfinished document |

A file Claude wrote itself still shows in the web app, and `workdesk check <layout> <file>` checks it later.

## What each document records

| Kind       | Sections                                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------------------- |
| `handoff`  | Goal, Current state, Done, Next steps (a checklist), User instructions and constraints, Decisions and dead ends, Files, commands and checks, Open questions |
| `log`      | Summary, Done, To do (a checklist), Decisions, Blockers and open questions, References                     |
| `plan`     | Goal, Background, Scope, Approach, Steps (a checklist), Risks, Checks, Open questions                      |
| `ticket`   | One section for each field of a Shortcut story, from Story type to External links. Tasks is a checklist    |
| `review`   | Pull request, Verdict (`approve`, `comment` or `request changes`), Summary, Comments, Not checked          |
| `pr-guide` | Pull request, In short, Reading order (a checklist), Walkthrough, How to try it, Where to look closely     |
| `day`      | Summary, Work by goal, Other work, Not checked                                                             |
| `goals`    | Period, Goals                                                                                              |
| `progress` | Period, Summary, By goal, Other work, Before the review (a checklist), Sources                             |
| `epic`     | Epic link, Goal, Background, Repositories, Documents, Notes, Open questions                                |
| `tool`     | Link, Goal, Audience, Background, Install and usage, Repositories, Documents, Notes, Open questions       |
| `doc`      | Epic or tool, In short, Repositories, How it works, Key files and symbols, Constraints and gotchas, Related documents, Open questions |
| `context`  | Source, In short, Document, Unclear                                                                        |
| `voice`    | In short, Habits, Words, By kind of text, Examples, Based on                                               |
| `draft`    | For, Text, Check before you send it, Based on                                                              |

A section with nothing to record holds the line `None.` The file `layouts/<kind>.json` holds the layout of each kind, and `workdesk template layouts/<kind>.json` prints it.

- **A handoff** is a briefing for the remaining work, not a record of the session. It leaves out what the next session is given anyway, such as `CLAUDE.md`, the code and `git log`.
- **A ticket draft** fills in a team, an epic, a person or a label only when you named it. Claude never looks anything up in Shortcut.
- **A review or a guide** is read with `gh pr view` and `gh pr diff`, or `git diff` without a pull request.

### The journal: goals, days and progress

`/workdesk:day` reads, for the one day: every document saved in Workdesk that day in every project, including those a later one replaced, your commits, your pull requests and reviews on GitHub through `gh`, the session it runs in, and what you tell it. It saves the record from the evidence first and asks its question afterwards. Running it again for the same day adds to that day's record.

- It does not read your calendar, chat or tickets. Tell it about those.
- A day record's title must start with its day, such as `2026-12-16: …`. That is how a day's record is found again.
- A goal keeps one name for the whole period, because days are filed under it. The newest goals document is the one in use.

### Epics and their documents

An epic is one document for a larger piece of work: its goal, background, repositories, documents to read, dated notes and open questions.

- **It belongs to no repository.** An epic has a folder of its own, such as `Epics/faster-checkout`, wherever you were, and the folder you were in is not recorded. What belongs to the epic is saved in there too. Ask about an epic by its name from anywhere, your home folder too.
- **The epics that list the repository you are in come first,** in `workdesk list`, `/workdesk:pickup epic` and the `#` typeahead. The others follow, the one that was changed last first. When you do not say which epic you mean, Claude goes by the repository and by what you worked on last, and asks when that does not settle it.
- The name under Repositories must be the name of the repository's main folder. An epic without a repository is fine. In the web app, an epic is also listed under each of its repositories.
- **Epics and context documents saved by an older version stay where they are** and work as before, until you run `/workdesk:organise`.
- It holds no steps and does not say where the work stands. Plans, work logs and handoffs do, and the epic links to them, also to those of another repository.
- `/workdesk:plan` reads the epic of the work before it plans.
- Notes are added to the same file. Archive the epic with `workdesk archive epic <id>` or in the web app when it is finished.

**A tool works like an epic.** `/workdesk:tool` keeps one document for a tool you build and share with teammates, in `Tools/Workdesk`. All of the above holds for it too. It also has Audience, for the teams and roles that use it, and Install and usage, for the commands a teammate runs.

`/workdesk:context` makes a context document from a raw one: a Word file, a PDF, an export, a transcript, an email, or text you paste.

- It corrects spelling, grammar and formatting, and gives the text real headings, lists and tables. It is the whole document, not a summary.
- It never changes a name, a number, a date or code. What looks wrong, could not be read or was a guess is listed under Unclear, for you to settle.
- The raw file is left as it is. A copy is kept in the raw folder, and Source says where.
- What it can read depends on the tools of the session. When it cannot read a file, it says so.
- Text you paste has no file, and a link often has none. Then the clean copy is all that Workdesk keeps.

**Each epic and tool has a raw folder,** `Raw` in its own folder, such as `~/Documents/Workdesk/Epics/faster-checkout/Raw`. One that an older version saved has it in `~/Documents/Workdesk/Raw` until `/workdesk:organise` moves it. Drop documents there, in any state, and type `/workdesk:epic` for an epic or `/workdesk:tool` for a tool. Each command takes in only the folders of its own kind.

- Saving an epic or a tool makes its folder and prints it. The folder keeps its name when the document gets another title or a newer version.
- A file dropped directly in `~/Documents/Workdesk/Raw` is taken in too. With several epics or tools, Claude asks which one it is for when that is not clear.
- `workdesk raw` lists the files, each with a word in front: `waiting` (nothing was made from it yet), `saved`, `changed` (the file is newer than the document made from it) or `missing` (a document names a file that is no longer there).
- A changed file is taken in again as a newer version, and the earlier one stays as history. A file is recognized by its content, so moving or renaming it in the raw folder does not take it in twice.
- `workdesk raw` first copies in the raw files of the documents you saved before there was a raw folder, as long as they are still where Source says. A file that was edited after it was taken in is marked `changed`. For one that is gone, drop it into the raw folder and type `/workdesk:epic` or `/workdesk:tool`.
- **Links that were taken out are found again.** The first time that `workdesk raw` or `workdesk tidy` runs, it looks for the raw files that epics, tools and context documents no longer name. It reads the versions that a newer one replaced, and the records Claude Code keeps of its sessions on this computer, but only the parts that hold the text of those documents. A file that is still there goes into the raw folder, ready for `/workdesk:epic` or `/workdesk:tool`. One that is not there is named. Claude Code deletes old session records, after 30 days unless you changed that, so do this soon.

### Drafts in your own voice

`/workdesk:draft` writes from a voice profile: one document, used in every project, that says how you write.

- **The first draft makes the profile.** Claude reads your own pull requests, reviews and comments at work on GitHub through `gh`, asks you for a few texts you like, saves the profile and then writes the draft. Claude Code asks you before it runs the GitHub command, which only reads.
- **Only work counts.** Claude asks which organization is your work, and leaves personal repositories out. Run it where `gh` is signed in to your work account. When this computer cannot reach your work, Claude says so.
- Already have a profile? `/workdesk:voice learn it again from my work` makes a new one in its place.
- Texts that an AI wrote are left out, such as pull requests marked `Generated with`. When little is left, the texts you give count most.
- **The profile is made once.** After that, `/workdesk:voice` works from the saved profile and never reads GitHub again, unless you ask it to learn your voice again.
- **It is saved in `Personal`,** and not under the project you were in.
- **The plugin brings notes about how its owner writes,** in `skills/voice/voice-notes.md`. `/workdesk:voice` merges them into the saved profile once. They hold habits and made-up examples, and name nobody. If you are someone else, put your own notes there or empty the file.
- **Your own notes can be added** in the same way: `/workdesk:voice ~/Downloads/my-notes.md`. That file and the profile stay on your computer.
- **The profile names nobody.** `/workdesk:voice` takes out any name of a person it finds in it, and otherwise leaves it as it is.
- The profile is a document like any other. Read it, and say what is wrong with it: `/workdesk:voice I never say cheers`.
- **Every draft is checked against a list of signs of AI writing**, in `skills/draft/signs-of-ai-writing.md`. It is based on [Wikipedia's guide](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing). Where you really write that way, your profile wins.
- **A draft is saved with the project it is about**, also when you ask for it somewhere else. When the work belongs to a saved epic or tool, that document links to it.
- Facts Claude could not confirm are listed under Check before you send it. Your spelling mistakes are not copied.

## Run the web app yourself

1. Once on each computer, in Claude Code, run `! workdesk install`.
2. Open a new terminal and run `workdesk`.

| Command              | What it does                                                          |
| -------------------- | --------------------------------------------------------------------- |
| `workdesk`           | Start the web app if it is not running, and open it in the browser    |
| `workdesk serve`     | Run the web app in this terminal until you press Ctrl-C               |
| `workdesk stop`      | Stop the web app that `workdesk` started                              |
| `workdesk list`      | List the documents of the project you are in, then the epics, tools and other documents that belong to no project (`--fast` skips refiling and change log updates) |
| `workdesk list --all` | List the documents of every project                                  |
| `workdesk show <kind>` | Print the newest unfinished document of a kind in the project you are in |
| `workdesk archive <kind> <id>` | Archive a saved document without deleting it (`--restore` to unarchive; also accepts `#<kind>:<id>` or a file path) |
| `workdesk tick <file\|#kind:id> <step...>` | Tick or untick (`--undo`) top-level checklist steps (`--force`, `--manual <reason>`, `--require-receipt`, `--screenshot <path>`), enforcing `Depends on:`, auto-attaching passing `workdesk browser verify` screenshots from the step's check ledger, and saving private git checkpoints |
| `workdesk run-check <file> -- <cmd...>` | Run a check command, save its sanitized log and receipt with working-tree hash, and print a bounded summary (`--step <N>`, `--red`, `--command <cmd>`) |
| `workdesk search <query>` | Search saved documents by text, title, branch or repository (`--kind <kind>`, `--archived`) |
| `workdesk show plan <id> --step <n>` | Focus a saved plan on step `n` and its dependencies             |
| `workdesk mark-verified <file\|#plan:id> [commit]` | Record the commit at which a checked plan passed all verification checks (`--clear` to clear the earlier mark, `--revision <revision>` to check the reviewed plan is unchanged) |
| `workdesk build-lessons [plan file]` | Show recent planning lessons from this repository, prioritizing a named plan and its earlier versions |
| `workdesk build-packet <plan file>` | Prepare evidence for a focused independent review (`--from-ledger` or check logs JSON on stdin), with plan revision and Git baseline |
| `workdesk stuck-packet <plan or handoff file>` | Prepare a bounded `<=48 KB` cold-safe diagnostic packet (`--step <N>` or `--review`, `--from-ledger`) with diff, redacted log excerpt, and `±40`-line stack-trace slices for Opus escalations |
| `workdesk browser <verify\|allow\|start\|...>` | Verify or interactively drive a local loopback or allowed web app in a sandboxed Chromium browser (`--remote-debugging-pipe`, no TCP port), or manage allowed URLs |
| `workdesk park <text>` | Append a quick thought to the Parking Lot without starting Claude (`--list` shows open items) |
| `workdesk collect-day` | Collect today's Workdesk docs, parked items, git commits and GitHub activity in one command |
| `workdesk digest-days` | Group saved day records by goal for a period (`--since`, `--until`)  |
| `workdesk spend [id]` | Summarize recent Claude Code token spend from local session logs (`--days 7`, `--top`, `--project <name or folder>`) |
| `workdesk raw`       | List what is in the raw folder of each epic and tool, and what was made from it |
| `workdesk tidy`      | Bring documents saved by older versions up to date with their layout, and copy in the files they name elsewhere |
| `workdesk organise`  | List what is in the wrong place and where it belongs, without moving anything. `/workdesk:organise` asks the questions |
| `workdesk names`     | List the words in your documents that may be the name of a person     |
| `workdesk update`    | Update the plugin through Claude Code, install the command again, and restart the web app if it is running |
| `workdesk uninstall` | Remove the command, its completions and the settings it added to Claude Code. Documents and the plugin stay |
| `workdesk help`      | Print every command                                                   |

`workdesk spend --project .` estimates spend for the repository you are in, including its main checkout and linked worktrees. You can also give the project's folder path or its main folder name. Write relative folder paths with a slash, such as `--project ./feature`, since a bare word selects a project by name. If unrelated repositories share a folder name, use the full folder path. The web app's project filter uses the project name and includes projects identified from session logs, including those without a saved document. The default period is a rolling seven days. `workdesk spend --top` includes 1h-aware `Idle >1h cache rewrites:` diagnostics and spend tips. Workdesk reads the local Claude Code logs in its configured directories (`CLAUDE_CONFIG_DIRS`, `CLAUDE_CONFIG_DIR`, the default Claude directory and loco's configured directory). The estimate uses published token prices, including recorded fast mode, explicit US inference and web-search calls. Models with no known price are shown separately. Older logs whose project cannot be determined are included in the total for all projects.

The dashboard shows a rolling 168-hour estimate and a comparison since local midnight seven days ago, calculated with the same Workdesk logs and rates for a comparable CodeBurn date window.

`install` writes these four files, and the [automatic handoff settings](#settings) in Claude Code's `settings.json`:

```
~/.local/bin/workdesk
~/.config/fish/completions/workdesk.fish
~/.local/share/zsh/site-functions/_workdesk
~/.local/share/bash-completion/completions/workdesk
```

- `~/.local/bin` must be on your `PATH`. `install` says so when it is not.
- The command always runs the newest version of the plugin that Claude Code has installed, so a plugin update needs no second install.
- fish loads its completions by itself. On zsh and bash, `workdesk install` and `workdesk update` also wire up a marked completion block in `~/.zshrc` (or `$ZDOTDIR/.zshrc`) or `~/.bashrc` so pressing Tab after `workdesk` shows every available command, subcommand and flag right away; `workdesk uninstall` removes that block cleanly.
- `install` refuses to replace a `workdesk` command that is not this one, and `uninstall` leaves such a command alone.
- `XDG_CONFIG_HOME` and `XDG_DATA_HOME` move the completion files when they are set.

Inside Claude Code the `workdesk` command needs no install: the plugin's `bin/` folder is on the path of the shell Claude runs commands in, so `! workdesk` works there too.

To have Claude Code update the plugin by itself, run `/plugin`, open **Marketplaces**, pick `claude-work-plugins`, and turn on auto-update.

## The web app

```
http://127.0.0.1:4747/
```

- **The list** shows every saved document from every project, newest first and grouped by day. Filter it by kind and by project, narrow it with the quick filter, and see checklist progress on each row. A document that a newer one replaced is left out, and so is an archived one until you press **Show archived**.
- **Every document has a pal**: a small piece of paper with a face. Its shape and eyes come from the document's address and its colour from the kind, so the same document looks the same everywhere: in the list, on its own page, in links and in the sidebar. Its face says how the document is doing. It waits while nothing is ticked, smiles while work is under way, wears a party hat when everything is done, and sleeps once the document is archived. The same facts are always written in words too, and screen readers skip the pals.
- **The desk** at the top of the list holds the pals of the nine newest documents that match your filters, or as many as fit on a narrow screen. Point at one to read its title, and click it to open the document. In the list below, the whole row under your pointer lights up in the colour of its kind, the light glides from row to row, and the pal looks at your pointer. The strip to the left of a row ticks it, and the rest of the row opens it. The desk lamp is lit in dark mode, and clicking it switches between light and dark.
- **The look** is yours to pick with the palette button at the top right: **Light**, **Dark** or **System**, and one of five desks. **Studio** is black, white and a grid. **Notebook** is cream paper with ink and serif headings, and the pals wear glasses. **Blueprint** is a drafting table with hard hats. **Arcade** is pixels, with antennae. **Candy** is a two-ink print with a cherry on top. Every desk has a light and a dark version. The browser remembers your choice, and until you make one the page is Studio and follows your system.
- **Every width and text size works**, from a phone to a wide screen. Larger text gets the layout of a narrower screen, so that nothing is squeezed, and the page uses the full width of the window up to 2240 pixels. On a wide screen the list shows two days side by side, and two short sections of a document share a row. Lines of text stay short enough to read, while tables, code and checklists get all the room there is. A table is never cut off: when its columns do not fit, each row becomes a short list with the column names in it. Titles, projects, branches and everything in the sidebars wrap instead of being cut short, and a sidebar taller than the window scrolls by itself. On a narrow screen the list's filters open from a **Filters** button, and a document's outline sits above its sheet.
- **A document page** shows the title, when it was saved, the branch and commit, the file, and every section on one sheet of paper, with its name in the margin and its text beside it. Sections that need attention, such as risks, are sticky notes, and reference sections are folders you can close. The outline is a row of tabs down the edge of the sheet, and the tab of the section you are reading stands out. Sections set to `None.` are collapsed and quiet. When the document replaced earlier ones, it lists them under Earlier versions, and an earlier version links to the newer one. Inline `#kind:id` references render as rich links to those saved documents, with backlinks shown where other documents link here. A step named in the text, such as `Step 4` in the risks table, is a link to that step, which lights up when you get there. Every section and fenced code block has a Copy button that copies it as written, and `Copy all` copies the whole document.
- **Checklists can be ticked.** Clicking a `- [ ]` box saves `- [x]` in the document's file straight away, and clicking it again undoes it. A checklist is a trail that ends at a flag: the document's pal stands beside the first unticked item that is not waiting for another, which is highlighted, and walks on when you tick it. While that step is out of sight, the pal peeks in from the bottom of the window: click it to go there. The section has a toggle to hide completed items, shows a progress bar and "2 of 5 done", adds up the time estimates of the steps that are left ("About 1 h 55 min left", or "At least" when a step has no estimate), and says "All done" when every box is ticked. Ticking the last box of a document throws paper confetti, once the tick is saved. Indented `- [ ]` subtasks under an item are boxes too, and count towards the progress. When a tick cannot be saved, the box goes back and the page says why.
- **Archive** puts a document away without deleting it. The button is at the top of every document's page, and becomes **Restore** once the document is archived. See [Archiving a document](#archiving-a-document).
- **The change log** in the sidebar of every document's page lists what changed and when, newest first. See [The change log](#the-change-log).
- **Text size** is set with the A↓ and A↑ buttons at the top right, from 80% to 200% in steps of 10%. The page remembers it for the next visit, and the reset button puts it back to 100%.
- **A page with fields**, such as a ticket draft, is laid out like a Shortcut story: the description, tasks and links on the left, the other fields in a panel on the right. Every field that is set has its own Copy button. The description copies as markdown, ready to paste. Tasks, labels, owners and links copy as plain lines, one on each line, without list marks.

Moving between the list and a document does not reload the page: the new page slides in, the document's pal moves from its row to the top of its page, and a document you point at is fetched before you click it. The web app reads the files each time a page opens and each time you come back to its tab, so it always shows what is saved. It does not animate when the system asks for reduced motion: the pals keep still, there is no confetti and a new look appears at once.

A document's page is at `/doc?kind=<kind>&project=<project>&id=<id>`. The shorter `/doc/<kind>/<project>/<id>`, which the `workdesk` command prints, leads there.

It is built with [Next.js](https://nextjs.org), [shadcn/ui](https://ui.shadcn.com) components and Vercel's [Geist](https://vercel.com/geist) colours and fonts. The fonts ship with the plugin, so nothing is loaded from the internet.

It is local, and changes only checkboxes and whether a document is archived:

- It listens on `127.0.0.1` only and refuses requests addressed to any other host name.
- It answers `GET` everywhere, and `PUT` only at the address of a checkbox or of a document's archived mark. A change must be JSON sent from the Workdesk page itself (its `Origin` header must be the app's own address), so another website open in the browser cannot change a file. A tick changes the one `[ ]` or `[x]` mark and nothing else in the file. Archiving adds one `archived:` line to the front matter, and restoring removes it.
- Its security policy lets a page run only the app's own script files and the scripts built into that page, each named by its hash, and document text is drawn as text, never as markup.

### Archiving a document

Press **Archive** on a document's page in the web app, or run `workdesk archive <kind> <id>` (also accepts `#<kind>:<id>` or a file path), when you no longer want a document among the active ones, such as a plan you dropped. It works for every kind.

- The file stays where it is, with its screenshots, links and earlier versions. Only an `archived: <time>` line is added to its front matter, and the change is recorded in the change log.
- When a newer version supersedes an older document, prefer `workdesk save --replaces <id>` so the earlier version stays linked in History.
- It leaves the web app's list, `workdesk list`, the picker and the `#` typeahead. `/workdesk:pickup` and `/workdesk:build` never choose it by themselves.
- To archive everything, press **Archive all** above the web app's list. It ticks every active document that the list shows, and the **Archive** button in the bar that appears puts them away. Until you press that one nothing changes: untick a document to keep it, or press **Clear** to stop. To archive only one kind or project, filter the list first. The voice profile is a document too: `/workdesk:draft` does not find it once it is archived, so untick it to keep it.
- To archive several at once, tick them in the web app's list and press **Archive** in the bar that appears. A ticked document that a filter hides is left alone. Archived documents can be ticked and restored in the same way.
- To see archived documents, press **Show archived** above the list, or run `workdesk list --history`.
- `#<kind>:<id>` and `/workdesk:pickup <kind> <id>` still load it when you give its id. Claude says that it is archived, and asks before it works from it.
- **Restore** on its page, or `workdesk archive --restore <kind> <id>`, makes it active again.

### The change log

Every document of every kind has one. It records when the document was saved, each item that was ticked or unticked, each section that was edited, and when it was archived, restored or renamed.

- It names what changed. It does not keep the earlier text, so it cannot undo an edit.
- An edit made outside the web app is noticed the next time the page is opened or `workdesk list` runs, which also happens when a session that works from a checklist stops. Several edits made before then are one entry, at the time of the last one.
- For a document saved before version 1.12.0 the log starts with its saved time. Changes made before the log first saw it are not in it.
- When the log cannot be written, the document is still listed and shown.

After the plugin updates, `workdesk` replaces a web app left running by the older version.

## Where documents are saved

```
~/Documents/Workdesk/Epics/<name>/<id>.md                      the epic itself, and the same for Tools
~/Documents/Workdesk/Epics/<name>/<Folder>/<id>.md             a document that belongs to it
~/Documents/Workdesk/Epics/<name>/Raw/<raw document>
~/Documents/Workdesk/Projects/<repository>/<Folder>/<id>.md    a document of a repository and of no epic or tool
~/Documents/Workdesk/Personal/<Folder>/<id>.md                 a document about you, or of no repository
~/Documents/Workdesk/<any of these homes>/History/<Folder>/<id>.md
~/Documents/Workdesk/<...>/<Folder>/<id>/<picture>.png
~/Documents/Workdesk/Raw/<raw document>
~/Documents/Workdesk/.layouts/<kind>.json
~/Documents/Workdesk/.changes/<kind>/<project>/<id>.json
```

- **A document has one home:** its epic or tool, else its repository, else `Personal`. `History` holds the versions that a newer one replaced. `<id>` is `<YYYY-MM-DD>-<HHMMSS>-<title-slug>`.
- **Documents of an older version stay where they are,** in `<Folder>/<project>/<id>.md`, and work as before. `/workdesk:organise` moves them once you have seen the list and said yes. It makes a backup first, in `.backups`, and `/workdesk:organise undo` puts everything back.
- **A file in the wrong place is still found,** by what it says about itself. `workdesk show`, `list` and `tidy` and the web app say that it is misplaced. A file that does not say what it is appears as Unsorted.
- `<Folder>` is `Handoffs`, `Work Logs`, `Plans`, `Tickets`, `Reviews`, `PR Guides`, `Day Records`, `Goals`, `Progress Reports`, `Epics`, `Tools`, `Codebase Docs`, `Context Documents`, `Voice Profiles` or `Drafts`: the layout's `pluralLabel` in title case.
- `<repository>` is the name of the repository's main folder. A worktree files under its repository, and a bare repository kept in a hidden folder, such as `~/src/acme-api/.bare`, files under the folder that holds it. A document saved outside a repository goes to `Personal`. The project of epics, tools, codebase docs, context documents, voice profiles, day records, goals and progress reports is always `Workdesk`, and every project finds them.
- `save` adds front matter to each file: the title, kind, id, project, branch, commit, time and folder, and `main_folder`, the main folder of the repository, which stays when a worktree is removed (a document that belongs to no project has `none` for the branch and commit, and no folders), `belongs_to` with the epic or tool it is part of, and `replaces` with the id of the earlier document when it was saved with `--replaces`. Archiving adds `archived` with the time. A context document has `raw_sum`, the SHA-256 sum of its raw file, or `none` when that file was edited later.
- `Raw`, `Projects`, `Personal` and `History` are not kinds of document, so no kind can have those names.
- `.organise.json` holds your answers to the questions of `/workdesk:organise`.
- `.changes` holds the change log of each document, with a copy of its text as it was last seen, to compare with the next time.
- The folder is outside `~/.claude`, so resetting Claude Code keeps every document.
- Documents are never written inside a repository.
- A document with screenshots or copied files has a folder of the same name beside it that holds them. The document names each screenshot by a path relative to its own file, so other markdown viewers show them too, and each copied file by its full path.
- To delete a document, delete its file, that folder when it has one, and its file in `.changes`, which holds a copy of its text.
- Versions before 0.4.0 saved into `~/.claude/workdesk/<kind>` and `~/.claude/handoffs`. Move those folders into `~/Documents/Workdesk`, as `<Folder>/<project>`, to keep seeing them.

## Settings

| Environment variable  | What it changes                                  | Default                               |
| --------------------- | ------------------------------------------------ | ------------------------------------- |
| `CLAUDE_WORKDESK_DIR` | Where documents are saved                        | `~/Documents/Workdesk`                |
| `CLAUDE_HANDOFFS_DIR` | Where handoffs are saved                         | `<CLAUDE_WORKDESK_DIR>/Handoffs`      |
| `WORKDESK_PORT`       | The port the web app listens on                  | `4747`                                |
| `WORKDESK_BROWSER`    | The command that opens an address in the browser | `open` on macOS, `xdg-open` elsewhere |
| `WORKDESK_CHROME_BIN` | Chromium-family executable used by `workdesk browser` | Auto-detected Chrome, Chromium, Brave, or Edge |
| `WORKDESK_BROWSER_ALLOWED_URLS` | Comma- or newline-separated extra allowed URLs for `workdesk browser` (bare origins like `https://app.dev`, path prefixes like `https://host/app`, or subdomain wildcards like `https://*.preview.example.com`; credentials and link-local/metadata IPs are always blocked) | Persistent allowlist in `~/.local/share/workdesk/browser-allowed-urls.json` plus loopback (`127.0.0.1`, `localhost`, `*.localhost`, `[::1]`) |
| `WORKDESK_BROWSER_ALLOWED_URLS_FILE` | Path to the persistent `0600` JSON file managed by `workdesk browser allow` | `~/.local/share/workdesk/browser-allowed-urls.json` |
| `WORKDESK_BROWSER_EXTRA_ORIGINS` | Comma-separated extra bare `http(s)://host[:port]` origins allowed by `workdesk browser` (env-only opt-in, no wildcards) | Loopback only (`127.0.0.1`, `localhost`, `*.localhost`, `[::1]`) |
| `WORKDESK_AUTO_HANDOFF_TOKENS` | Tokens in context at which the automatic mid-turn handoff starts (`0` leaves only the percentage) | `150000` |
| `WORKDESK_AUTO_HANDOFF_PCT` | Percentage of the context window at which it starts, when that comes first (`0` turns the automatic handoff off) | `50` |
| `WORKDESK_PITSTOP_TOKENS` | Token threshold for the automatic Pit-Stop guardrail (`0` disables) | `100000` (`150000` on 1M) |
| `WORKDESK_PITSTOP_TURNS` | Turn-count threshold for the automatic Pit-Stop guardrail (Opus-only by default; `0` disables) | `25` (Opus) |
| `WORKDESK_PITSTOP_USD` | Estimated USD threshold for the automatic Pit-Stop guardrail (`0` disables) | `0` (opt-in) |
| `WORKDESK_PLAN_SCOUT` | Allow Haiku `plan-scout` during new Opus `/workdesk:plan` sessions (`0` disables) | enabled (`1`) |
| `WORKDESK_LOW_EFFORT_BOOKKEEPING` | Automatically dial down effort for handoffs, logs, and housekeeping (`0` disables) | enabled (`1`) |
| `WORKDESK_OPUS_TOAST` | Show a zero-token toast when routine work runs on Opus (`0` disables) | enabled (`1`) |
| `WORKDESK_STATUSLINE` | Show the live Workdesk status line (active mode/doc/progress, resolved model, token budget meter, live cache countdown, alerts, and cost estimate; `0` disables) | enabled (`1`) |
| `WORKDESK_STYLE_REMINDER` | Attach a tiny cache-safe anti-drift cue on the next plain prompt when `workdesk:focus` is active and tool narration, prose walls, or long-session drift occur (`0` disables) | enabled (`1`) |

`workdesk install` and `workdesk update` write `WORKDESK_AUTO_HANDOFF_TOKENS` and `WORKDESK_AUTO_HANDOFF_PCT` under `env` in `~/.claude/settings.json`, or in `CLAUDE_CONFIG_DIR` when it is set. Change them there. A value you chose is never overwritten, and one you take out stays out. `workdesk uninstall` removes the two only while they hold what Workdesk wrote, which it records in `~/.local/share/workdesk/claude-settings.json`. `claude plugin uninstall` cannot remove them, so run `workdesk uninstall` first. A settings file that is not valid JSON is left alone, and the plugin then uses the same values as its defaults.

## What save and check reject

A document that breaks a rule of its layout is not saved. `save` lists every problem and prints the layout, and the model fixes it and saves again. `check` applies the same rules to a file that is already saved.

- A first line that is not `# <title>`, or a title longer than 100 characters
- A missing, renamed, repeated or extra section, or sections out of order
- Text between the title and the first section, or a second `#` title line
- An empty section: a section with nothing to record must hold the single line `None.`
- `None.` written as a bullet, or beside other content
- A section the layout marks as a checklist, such as `## Next steps` in a handoff, `## To do` in a work log, `## Steps` in a plan, `## Reading order` in a PR guide or `## Tasks` in a ticket, with an item not written `- [ ] `, or with no item. A line of text before the items is allowed, such as the total of a plan's estimates
- A step in a checklist whose `Depends on:` names itself, a step that is not there or an unticked step further down, and steps that wait for each other. Steps of another document, written with its `#<kind>:<id>`, are not checked
- A section the layout marks as numbered that is not a numbered list starting with `1.`. In a numbered checklist, a step whose written number is not its place in the list
- In `## Steps` of a plan, an unticked step that starts with a word such as Read, Investigate or Decide and so changes nothing, one without `Done when:`, and one whose `Read:` line names a file that is not there. A file is looked for in the repository, beside it and in the current folder, and a file that an earlier step names may be missing. `workdesk tidy` does not look for the files
- A section whose text does not match what the layout allows. In a ticket: a story type other than `feature`, `bug` or `chore`, an estimate that is not a whole number, or a due date not written `YYYY-MM-DD`
- A section the layout marks as a list of repositories, such as `## Repositories` in an epic, a tool or a codebase doc, with an item that does not start with a folder's name in backticks
- The title of an epic, a tool, a codebase doc or a context document that is not in title case
- A placeholder from the template left in place
- A code fence that is never closed
- An image whose file is not there, that is not a `.png`, `.jpg`, `.jpeg`, `.gif` or `.webp` file, or that says nothing between its square brackets about what it shows. Images on the web, and images written as code, are not checked
- A picture file that is named in the text and not shown anywhere in the document. Files the project keeps in git, files that are not there and names inside a code fence are left alone

Headings inside code fences are ignored, and `###` headings are allowed inside a section.

## Every command

```
workdesk open [page or file]
workdesk serve
workdesk stop
workdesk list [kind] [--all] [--fast] [--history] [--since <YYYY-MM-DD>]
workdesk kinds
workdesk show <kind> [id] [--step <N>]
workdesk search <query> [--kind <kind>] [--archived]
workdesk mark-verified <file|#plan:id> [commit]
workdesk mark-verified <file|#plan:id> --clear
workdesk mark-verified <file|#plan:id> --revision <revision>
workdesk tick <file|#kind:id> <step...> [--undo] [--force] [--manual "<reason>"] [--require-receipt]
workdesk run-check <file> [--step <N>] [--red] -- <command...>
workdesk build-lessons [plan file]
workdesk build-lessons record <plan file> <step number or review> <from> <to> < lesson.json
workdesk build-packet <plan file> --revision <revision> --baseline <full commit> --from-ledger
workdesk build-packet <plan file> --revision <revision> --baseline <full commit> < checks.json
workdesk build-packet <plan file> --revision <revision> --baseline <full commit> --fingerprint
workdesk browser verify <url> [--spec <file|->] [--viewport <WxH>] [--theme <light|dark>] [--screenshot] [--before <file.png>] [--expect-change]
workdesk browser allow [list|add <url...>|remove <url...>|clear] [--json] [--plain]
workdesk browser start [--headed] [--allow-origin <url>] [--idle-seconds <n>] [--viewport <WxH>] [--theme <light|dark>]
workdesk browser <open|frames|frame|snapshot|click|fill|select|press|hover|scroll|viewport|theme|wait|style|logs|screenshot|export-check|status|stop>
workdesk park [<thought> | --list] [--all] [--project <name> | --no-project]
workdesk collect-day [YYYY-MM-DD]
workdesk digest-days [--since <YYYY-MM-DD>] [--until <YYYY-MM-DD>]
workdesk spend [--days <number>] [--project <name or folder>] [--top [limit] | --audit | document-id]
workdesk spend --current [--json]
workdesk template <layout>
workdesk plan-draft --in <absolute checkout>
workdesk save [--replaces <id>] [--in <folder>] [--raw-folder <name>] [--no-open] <layout> < document.md
workdesk save --in <absolute checkout> --from-draft <draft path> [--replaces <id>] [--no-open] <plan layout>
workdesk check [--no-open] <layout> <file>
workdesk raw [--all]
workdesk tidy
workdesk organise [kind or folder] [--full]
workdesk organise set <file...> <place> [--kind <kind>] [--raw]
workdesk organise asked <epic or tool> <repository>
workdesk organise apply [kind or folder] --revision <revision> [--certain]
workdesk organise undo
workdesk names [<name> [<words to write instead>]]
workdesk install
workdesk update
workdesk uninstall
workdesk completions <fish|zsh|bash>
workdesk version
workdesk help
```

- `save` and `check` open the document's page when they succeed. When the page cannot be opened they still succeed, and say `Not opened in the app:` and why. `--no-open` leaves the app alone.
- `save` and `check` copy each image file a document names into the document's own folder, and change its path to the copy. An image already in that folder is left as it is. `check` also copies a changed title into the front matter, which is where the lists read it. `save` looks for a relative path in the project's folder of saved documents, then in the current folder. `check` looks beside the file.
- `save --replaces <id>` saves the document in place of an earlier one of the same kind and project. `<id>` is the earlier file's name without `.md`, or the file itself. The earlier file is not changed. It is refused, and nothing is saved, when no such document exists. This works for every kind. To undo it, delete the `replaces` line from the new file's front matter.
- `save --replaces <id> --keep-checkout` keeps the branch, commit and folder that the earlier document recorded, for a rewrite that is not new work, as `/workdesk:tidy` does.
- **A removed branch or worktree breaks nothing.** In a folder that is gone, the command goes on in the main folder of its repository, which it finds from the folder's path or from a saved document. A `save` there records the branch and commit as `unknown`. When the repository cannot be found, `tidy` and the other commands that need no project still work, and the rest say so in one line. `check` and `--keep-checkout` also look for a file that a step reads on the branch the plan was saved from, or in its commit once the branch is deleted. When both are gone they print `Not checked:` and carry on.
- `save --for <epic or tool>` says which epic or tool the document belongs to, by its reference (`#epic:<id>`), a part of its id or its title. `--for none` says that it belongs to none. With `--replaces`, the new document belongs where the earlier one did. `assign <kind> <id> <epic or tool>` changes it later, and `assign <kind> <id> none` takes it out. `show` prints it as `Belongs to:`, and `list --for <epic or tool>` prints everything that belongs to one, from every repository. Goals, day records, progress reports and voice profiles belong to none.
- **A repository that an epic or a tool lists is only a hint.** Nothing is put in an epic because of the repository. `list` prints the epic's documents from its other repositories apart, after `From other repositories of an epic or tool that lists this one:`, and `show` and `/workdesk:pickup` without an id never choose one of those.
- `save --in <folder>` saves the document as if the command ran in that folder, so with that repository's project, branch and commit. Give images their full path.
- `plan-draft --in <absolute checkout>` allocates a private temporary directory and prints the path for a new plan file. The directory is inside `CLAUDE_CODE_TMPDIR` when set, or the system temporary directory. Write the Markdown there once, then use `save --in <same checkout> --from-draft <path> <plan layout>`. This accepts only the allocated private draft and the bundled plan layout, still applies the normal layout checks, and supports `--replaces`. A rejected draft stays available to edit and retry. On a successful save Workdesk removes the draft Markdown, leaving small private metadata and a receipt in the temporary directory so an exact retry returns the existing saved plan, even if the first response was lost. The receipt has no plan text. A recorded save never recreates a plan that was later removed or moved. Drafts and receipts last until the temporary directory is cleaned up. The original standard-input save is still supported.
- `save` and `check` also normalise multi-segment project/repository names (`-` or `_`) to exact canonical spelling in backticks across titles and body prose (including mis-capitalised standalone `` `Project-name` `` spans, while leaving longer code, links, paths, branches, `#<kind>:<id>` links, quoted lines and `isPlainList`/`isRawSource`/`allowed` sections untouched), and copy each document a text names in another place into Workdesk, as [Documents a document names](#documents-a-document-names) says. `save --raw-folder <name>` names the folder in `Raw` for the raw file of a context document, such as the name of its epic or tool. Without it the file goes into `Raw` itself. A file that is in the raw folder with the same content already is not copied again.
- `raw` prints the raw folder of each epic and tool, the ones that list this repository first, then `Raw` itself, with the files in each. It makes a folder that is not there yet, and first does what `tidy` does for the files that saved documents name.
- `list` prints one line per document: its kind, its file, its title, and its checklist progress when it has checklists. A document of another project whose list of repositories names this one is listed too. After the line `For every project:` come the documents that belong to no project, the one that was changed last first. `--all` lists every project instead of the one you are in. `--since 2026-12-16` keeps only the documents saved on that day or later. A document that a newer one replaced is left out, unless `--history` is given: then its line ends with `(replaced by <id>)`. An archived document is left out in the same way, and its line ends with `(archived)`. A kind other than `handoff` has no listing until something of that kind is saved: `list` then answers with the kinds it does have.
- `show` prints the file of this project's newest document of a kind, then its text. It passes over a document whose checklist is all ticked, unless every one is. With part of an id it prints that one, and it lists the matches when there are several. A whole id is also found in another project, when no document here matches. For a document that a newer one replaced, a `Replaced by: #<kind>:<id>` line follows the file, and for an archived one an `Archived: <time>` line does. With no id it never picks an archived document. An `Image: <path>` line follows for each screenshot in the document.
- `search` matches saved documents across all kinds by body text, title, branch, project or repository, and prints one line per match (`#<kind>:<id>  <title>  — <snippet>`). Pass `--kind <kind>` to narrow to one kind and `--archived` to include archived documents.
- `open` takes a saved file, or a path of the web app such as `/?kind=plan`. `serve` runs the web app in the terminal until you press Ctrl-C. `open` starts it in the background instead, and `stop` ends that one. `stop` only ends a process it can confirm is a workdesk web app.
- `browser` verifies and interactively drives local loopback and user-allowed web apps using an already-installed Chromium-family browser (no runtime npm dependencies, no binary downloads, and zero permanent MCP tool-schema overhead). It speaks CDP over `--remote-debugging-pipe` with no open debugging TCP port, launches an ephemeral `0700` profile with a mock keychain and basic password store deleted on exit (never accessing the system keychain), jails top-level navigation/redirects and main-frame scripts/XHR/fetch to the target loopback origin plus any URLs explicitly permitted by the user via `workdesk browser allow add <url>` (persisted as `0600` JSON in `~/.local/share/workdesk/browser-allowed-urls.json`) or `WORKDESK_BROWSER_ALLOWED_URLS` / `WORKDESK_BROWSER_EXTRA_ORIGINS` (supporting origins like `https://app.dev`, path prefixes like `https://host/app` that scope document navigation to `/app*` while allowing same-origin assets, and subdomain wildcards like `https://*.preview.example.com`, while allowing external passive visual assets — fonts, stylesheets, images, media, text tracks — and embedded iframes with their own same-origin resources across safe `http(s)` hosts, and always blocking credentials, non-`http(s)` schemes, and link-local/cloud-metadata IPs; Claude Code hooks prevent agents from mutating the allowlist or overriding those env vars), blocks downloads/file pickers/popups, exposes no arbitrary JS eval or shell execution flags, strips control/bidi chars and secrets from output, and saves screenshots privately (`0600` inside a `0700` temp directory). `verify` runs one-shot health checks (console errors, uncaught exceptions, HTTP 4xx/5xx, horizontal overflow, broken images, blank render, optional `--check-contrast` and `--strict-a11y`, and PNG pixel diffs via `--before` / `--expect-change`). Interactive sessions (`start` … `stop`) use a token-authenticated `0600` Unix socket with a 3-minute idle auto-kill, compact AXTree snapshots, action deltas, and `export-check` to replay discovered flows via `verify --spec -`.
- `update` runs `claude plugin marketplace update` and `claude plugin update` for a copy installed by Claude Code, and `git pull --ff-only` for a copy run from a checkout of this repository. If the web app is running, it is restarted with the new copy, so reloading the page shows the new version. A Claude Code session that is already open keeps the old version until you restart it. When `loco` is on your PATH, `update` also updates loco's copy of the plugin and checks loco's record to confirm it matches the installed version.
- `tidy` covers the active documents of every kind, handoffs too, and kinds from another plugin by the `layout.json` in their folder. It leaves replaced and archived documents as they are, and does not check them. It rewrites top-level list items in a checklist section as `- [ ] ` items (while indented `- ` detail bullets stay detail bullets and existing `  - [ ] ` subtasks stay subtasks), numbers the steps of a numbered checklist, normalises `*` and `+` bullets and extra blank lines outside code fences, and removes accidental backticks around `#<kind>:<id>` links. In the title and the body it also puts backticks around each project name with a hyphen or underscore, and writes it as the project does: projects with saved documents, repositories that documents list, and git repositories in the same folder as one a document was saved from. In the body it leaves a name that is part of code, a link's address, a path, a branch or a `#<kind>:<id>` reference, a quoted line (`>`), and the sections whose layout sets `isPlainList`, `isRawSource` or `allowed`, because their text is copied or matched as it is. A verified plan stays verified. It changes nothing else: nested numbered items, bullets under an item with no checkbox, code blocks and the rest of the front matter are left as they are. It lists each file it changed, and each file that still breaks its layout, which it leaves for you to fix. Before that, it copies in the files they name in another place and changes those paths.
- `names` lists each word that may be the name of a person, in every document of every project, also in archived documents and earlier versions. `names "Sam Lee"` prints the lines that hold a name. `names "Sam Lee" "the designer"` writes the second in place of the first, in the documents and their change logs, and prints each line it changed. It leaves code, paths, links and sections whose layout sets `holdsNames`. A name that is also an ordinary word, such as Mark, is replaced only where the capital letter shows that it is a name. It prints what it left. It reads saved documents only. The files in `Raw` stay as you dropped them, with the names they hold.
- From a checkout, the same commands are `plugins/workdesk/bin/workdesk <command>`.

## Adding a kind of document

Inside this plugin, a kind is two files: `layouts/<kind>.json` and `skills/<kind>/SKILL.md`. The skill saves with `workdesk save "${CLAUDE_PLUGIN_ROOT}/layouts/<kind>.json"` (using the private draft for plans, standard input for the other kinds), and after editing a saved file runs `workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/<kind>.json" "<file>"`. The tests check that each skill shows the layout it saves with.

Another plugin can save through Workdesk the same way: it lists `"dependencies": ["workdesk"]` in its `plugin.json` and ships its own layout file.

A layout file:

| Field                                  | What it is                                                                                           |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `kind`                                 | The name in page addresses and commands: letters, digits, `.`, `_`, `-`                              |
| `label`, `pluralLabel`                 | What the web app calls one document and many. The folder is named after `pluralLabel`                |
| `titleGuidance`                        | The placeholder for the title line of the template                                                   |
| `sections`                             | The sections in order, each with a `name` and the `guidance` shown in the template                   |
| `tone` (optional)                      | The colour of the kind's dot: `amber`, `blue`, `violet` or `red`                                     |
| `command`, `commandPurpose` (optional) | The slash command that writes this kind, shown where a list is empty                                 |
| `isTitleCased` (optional)              | The title is a name: `save` and `check` refuse it when it is not in title case. Words in backticks, and words with a capital or a digit in them, are left alone |
| `filedUnder` (optional)                | The project that every document of this kind has, in place of the repository's, for a kind that belongs to no project. Every project lists it, and it is saved in `Personal`, or with its epic or tool |
| `hasRawFolder` (optional)              | Each document of this kind has a folder in `Raw` to drop raw documents into, and the files it names are kept there |
| `titleLabel` (optional)                | What the title is called on its Copy button. The default is `title`                                  |
| `notice` (optional)                    | A line shown under the title of every page of this kind                                              |
| `attributesLabel` (optional)           | The name of the panel of fields, for screen readers                                                  |

A section can also set `emphasis` (`lead`, `attention` or `reference`, controlling how strongly the web app presents the section), `isChecklist` (every item must be written `- [ ]` or `- [x]`, and its page says how many are done), `isNumbered` (it must be a numbered list, or with `isChecklist` a checklist whose items are numbered `- [ ] 1. `, which `save` and `check` do), `isReadyToBuild` (beside `isChecklist`: each unticked item makes or changes something, has a `Done when:`, and names under `Read:` only files that are there), `isAttribute` (it is drawn as a field in the side panel), `isPlainList` (its Copy button copies plain lines without list marks), `isRepositoryList` (each item starts with the name of a repository's main folder in backticks, and the document is listed in each of those projects too), `isRawSource` (it says where the raw document is that this one was made from: that file is kept in `Raw`, whatever its type, and no path in the other sections is changed), `holdsNames` (its text needs the names of people, so `workdesk names` leaves it alone) and `allowed` (a `pattern` its whole text must match, and a `description` of that for the error message).

`save` keeps a copy of the layout beside the documents, as `.layouts/<kind>.json`, so the web app can draw documents whose layout came from another plugin.

Any folder of markdown files at `~/Documents/Workdesk/<Folder>/<project>/<name>.md` also appears in the web app under the folder's name, with no layout at all. Its address uses the name in lower case with dashes, so `Release Notes` is `release-notes`. A file's first `# ` line is its title and each `## ` heading is a section with a Copy button. Name files `<YYYY-MM-DD>-<HHMMSS>-<slug>.md` to have them sorted and grouped by day.

## Moving from the separate plugins

Until version 1.0.0 these commands lived in five more plugins. The documents and their folders are unchanged.

| Before                | Now                    |
| --------------------- | ---------------------- |
| `/handoff:save`       | `/workdesk:handoff`    |
| `/handoff:pickup`     | `/workdesk:pickup`     |
| `/work-log:log`       | `/workdesk:log`        |
| `/work-log:plan`      | `/workdesk:plan`       |
| `/ticket:draft`       | `/workdesk:ticket`     |
| `/pr-review:draft`    | `/workdesk:review`     |
| `/pr-review:guide`    | `/workdesk:pr-guide`   |
| `/journal:day`        | `/workdesk:day`        |
| `/journal:goals`      | `/workdesk:goals`      |
| `/journal:progress`   | `/workdesk:progress`   |

- The one-line installer in the [repository's README](../../README.md) removes the old plugins. By hand, run `claude plugin uninstall <name>@claude-work-plugins` for `handoff`, `work-log`, `ticket`, `pr-review` and `journal`. A plugin that was installed for one project needs `--scope project` or `--scope local` added, run in that project's folder.
- `#handoff:<id>` references still work, and every other kind now has them too: `#plan:<id>`, `#log:<id>` and so on.
- `/handoff:pickup doctor` is gone.
- The `plugin-sync` plugin and `/plugin-sync:update` are gone. To update, run the installer again or `workdesk update`.
- Handoffs are now saved by the `workdesk` command, which needs Node. Their front matter no longer has the `worktree` and `uncommitted_changes` lines: `cwd` names the worktree's folder, and the Current state section says what is uncommitted.

## Limits

- The web app draws all markdown, with GitHub's additions (tables, checklists, strikethrough, bare links), using shadcn components. Raw HTML in a document is shown as text, not run.
- The Copy buttons copy text only. A screenshot has to be added by hand where the text is pasted, such as in Shortcut or GitHub.
- An image on the web is not shown, because the app loads nothing from the internet.
- It supports full-text search across saved documents via `/api/search` and quick-parking thoughts via `/api/park`. Apart from ticking boxes, archiving/restoring and parking thoughts, it cannot edit or delete a document.
- `open` knows how to start a browser on macOS and Linux. Elsewhere, set `WORKDESK_BROWSER`.
- A web app left running keeps the server code it started with. After changing `scripts/` in a checkout, run `workdesk stop` and open it again. A rebuilt `web/` shows on the next reload.
- The zsh completions are checked for syntax only, not by completing in a real zsh.
- GitHub is read through `gh`. When `gh` is missing or not signed in, a day record says so under Not checked.
- A progress report over a long period reads every day record in it, so it takes a while.

## Tests

```
node --test tests/*.test.mjs
claude plugin test .
```

The first covers the command, the server and its JSON API, ticking, every layout, and that each skill shows the layout it saves with. The second covers the picker, the `#` references, the words that complete after a command and the check that finished items are ticked, in `hooks/register.tsx`.

## Changing the web app

The source is in `app/`, a Next.js (App Router) + Tailwind project with shadcn components (`app/src/components/ui`). Installed plugins never run `npm install`, so the app is built as a static export, with no Next.js server, and the built files in `web/` are committed. The `workdesk` server serves them and answers `/api`. After a change:

```
cd plugins/workdesk/app
npm install
npm test
npm run build
```

`npm run build` type-checks the app and writes `web/`. Commit `app/` and `web/` together. `npm run dev` runs the app with live reload, sending `/api` to a Workdesk server on port 4747.

- The routes are in `app/src/app`: `/` is the list and `/doc` is a document. A static export cannot have a route for each document, so the document is named in the query.
- Pages fetch `/api` in the browser with SWR (`app/src/lib/api.ts`). Nothing can run on a server: no Server Actions, Route Handlers or `next/image` optimisation.
- Page transitions are React `<ViewTransition>`s (`app/src/components/page-transition.tsx`) with their CSS in `app/src/app/globals.css`.
- The stylesheet takes class names from `app/src` only (`source("..")` in `app/src/app/globals.css`). Without it, words in the skills, such as `block`, become CSS classes and change the built files.
- The app's tests are named `*.spec.tsx`. `claude plugin test` runs every `*.test.tsx` in the plugin as a hooks module test, so that name is kept for `hooks/` only.
- The server serves only `.html`, `.js`, `.css`, `.txt`, `.svg` and `.woff2` files from `web/`. A build that adds another type needs it added to `WEB_FILE_CONTENT_TYPES` in `src/server.mts`; the server tests fetch every built file.
