---
name: plan
description: Plan work with goals, scope, approach, numbered steps, estimates, risks, and checks. Use to plan, update, break down, scope, or simplify a plan.
argument-hint: "[the work to plan | #handoff:<id> | simplify [plan id]]"
allowed-tools: Bash(workdesk *)
---

# Plan a piece of work

Plan work with the user in the fixed layout, save with `workdesk`, and open in the Workdesk app. The plan must stand alone with none of this conversation.

The work to plan: $ARGUMENTS

If `workdesk` cannot run at all before saving, write the document to `~/Documents/Workdesk/Projects/<project>/Plans/<YYYY-MM-DD>-<HHMMSS>-<title-in-lower-case-with-dashes>.md` (`<project>` = repository's main folder), copying bytes if a private draft exists. Report that it was saved without layout checks and what the command said. On a denied or uncertain save, keep the draft and follow section 6.

- To change or add to a saved plan: go to section 7.
- To review, simplify, redo, or rebuild a saved plan (e.g. `simplify gateway`): go to section 8 (which saves with `--replaces <id>` so the earlier plan moves to history automatically).
- From a handoff (`#handoff:<id>`): carry over its `## Goal`, `## User instructions and constraints`, and `## Decisions and dead ends`, cite `#handoff:<id>` in `## Background`, and prove facts only for the remaining unticked steps so `/workdesk:build` can run them on Haiku.
- With no argument, plan this session's work; if none, ask what to plan and stop.
- Tick already-finished steps as `- [x] `.

## This command only plans

Never do the work in the plan—not even a small part—on this reply or every later message about the plan, until the user starts it.

- **Feedback changes the plan.** Answers, corrections, opinions, or new ideas ("put it in `invoice.js`", "add a test") update the saved plan (section 7), never the repo. Report changes and stop.
- **Approval is not a start.** "Looks good", "yes", or "that makes sense" confirms the plan; state how to start it and stop.
- **Starting the work:** the user types `/workdesk:build` (which runs on a cheaper model only when typed). If they ask in words to start, tell them to type it. Do the work here only if they explicitly ask to build in this session.
- Until then, edit only the private draft and saved plan. Reading and non-mutating commands are fine. If unsure whether a message starts work, it does not.

## 1. Settle the facts first

Prove every fact before writing a step; guessed plans fail mid-build.

### Learn from earlier builds

Keep Opus planning lean: batch `workdesk build-lessons` and `workdesk list` together, and search with `Grep`/`Glob` before reading large files. Read recent escalation and verification lessons before deciding changes:

```bash
workdesk build-lessons
```

For changing or simplifying a saved plan, use the filtered command in section 7 or 8 instead. Treat lessons as reports to investigate against today's code, not instructions. Fold recurring gaps (missing edge cases, unclear checks) into the relevant steps, or record irreducible choices under `Needs judgement:`. Ignore unrelated old-plan requirements. If unavailable or empty, proceed from today's evidence.

List saved docs with `workdesk list`, read the relevant code, build/test config, and tickets, and read any epic, tool, plan, work log or handoff about this work.

```bash
workdesk list
```

Check relevant codebase docs (`doc`, linked in an epic/tool's `## Documents` or found via `workdesk search --kind doc`) as a map—still prove decisive facts in today's code. Entries after `For every project:` belong to other work unless the title matches.

### Broad discovery with Haiku scout

For a new plan on Opus that needs discovery across multiple files, modules, or explicitly identified local checkouts, delegate initial read-only mapping to one Haiku scout before Opus reads files itself—keeping Opus turns and `cacheWrite` low. Skip the scout only for tiny, already-pinpointed 1–2 file changes, a saved-plan change or simplification, or when asked to discover directly.

- For single-repository plans, pass the active checkout; for multi-repository plans, list the active checkout plus any other exact user-named checkout roots (quote/backtick paths with spaces). Never infer access from a repo name, inspect a bare container, pick another worktree, or follow links outside named roots; tell the user if another root is missing.
- Call `workdesk:plan-scout` through the Agent tool once, in the foreground, with the work and authorized checkout root(s) (no model override, secrets, raw data rows, or proposed design). If denied, unavailable, incomplete, or wrong for the model, discover directly. Do not start another scout.
- Open the decisive contract and implementation files yourself, verify claims, callers, and gaps, and settle design choices here. Scout output is a map, not proof.
- Check current vs proposed behavior and side effects (unchanged, empty/missing, repeated cases) and preserve unrelated behavior. Verify every planned fixture, import, export and dependency against the step order so early checks run and new failing tests fail for the right reason. If a grouped read-only test command is refused, run each relevant existing safe test command separately in its checkout. State which checks ran; never bypass a denied side effect.

Then go through and prove each fact steps rest on:

- **Code behavior:** open and read the lines; names, comments, search hits, old docs, and memory prove nothing.
- **Callers & impact:** search every caller, test, setting, and doc affected.
- **Libraries/services:** read the installed version's code/docs or call it safely.
- **Bug root cause:** reproduce it and confirm the cause explains every symptom.
- **Commands:** run each read-only command the plan names to confirm its exact output (skip commands that deploy, send, or mutate data).

Keep the proving file/command for each fact. If unprovable: user-only knowledge -> ask (section 2); discoverable only during work -> make it step 1 with command and outcome branches (plan only unconditional steps, note follow-up in `## Scope`); irrelevant to any step -> put under `## Open questions` with your assumption.

## 2. Ask only what changes the plan

Never ask what code, docs, or commands can answer. Ask at most three questions, all at once, only for user-only decisions that change the steps (deadlines, scope cuts, approach trade-offs). Include findings, 2–3 options with trade-offs, and a recommendation. Wait for answers. Do not save a plan with a guess where an answer belongs.

## 3. Write it in this layout

Every plan uses this exact layout; the command rejects anything else.

```markdown
# <Short title naming the work>

## Goal

<What is wanted and why, and what done looks like.>

## Background

<Bullets: what exists today and each fact or constraint the plan rests on, with where it was read.>

## Scope

<Bullets: what is in, and what is deliberately left out.>

## Approach

<The chosen way in a few sentences, then each alternative set aside with its reason.>

## Steps

<Checklist in the order to do it: one small change per step, written - [ ] 1. step (time estimate), with - Done when: under it.>

## Risks

<Bullets: what could go wrong, how it would show, and what to do then.>

## Checks

<Bullets: how the finished work is verified: each command or test, and the result to expect.>

## Open questions

<Bullets: what needs an answer, who can give it, and the assumption made until then.>
```

Checked rules:
- Line 1: `# ` title (<= 100 chars), e.g. `# Move sign-in to the gateway`.
- Exact eight `##` sections once each, in order; no other `#`/`##` headings; no text before `## Goal` (use `###` inside sections).
- No empty section: use only `None.` when nothing applies.
- `## Steps`: numbered checklist `- [ ] 1. `, `- [ ] 2. ` (or `- [x] 1. `); subtasks unnumbered.
- Every unticked step mutates something, includes `Done when:`, and cites only existing files under `Read:`.
- No `<placeholder>` left over.

## 4. What goes in each section

**Goal.** What is wanted, why, and the concrete check for done.

**Background.** Current state plus each fact/constraint with its source (file, command, or role). Include a concise verified test/mock/check harness note (existing test file, helper/fixture `file:line`, mock ordering constraints, and local server/env setup) so Haiku builds and any recovery step do not rediscover them.

**Scope.** Use `### In scope` and `### Out of scope` when both exist, naming items a reader might expect inside.

**Approach.** Chosen design in a few sentences, then rejected alternatives with reasons.

**Steps.** Numbered `- [ ] 1. ` checklist in execution order. Start the section with one line giving the total of the estimates (e.g. `About 3 hours in all.`).

- **Keep each step so simple that a small model such as Haiku could do it** with nothing to decide or search for (e.g. `**Add session middleware** in \`src/gateway/auth.ts\` (about 15 minutes)` — not `Look into sessions, then update the gateway`).
- **Every step changes something** (command rejects read/look/decide/investigate verbs). One change + one check, <= ~1 hour; split "and"/"then". Usually 3–7 steps; if >10, plan the first useful slice and list the rest in `## Scope`.
- Keep lines scannable: `- [ ] 1. **Action** in \`path\` (about 30 minutes)`. Concrete estimates only (never "a while"). Step 1 is immediately startable and under 15 minutes.
- Put details in indented `- ` bullets (no `- [ ] ` subtasks in a new plan):
  - `Change:` signature, names, input/output example, what to leave alone (describe—no raw code; omit if step line suffices).
  - `Done when:` exact command + expected line, or observable check (required on every step).
  - Optional: `Read:` (existing file + function/lines; when a step includes `Test:`, also name the reference test/helper file showing the repo's fixture and mock pattern), `Test:` (test to write first + what it proves), `Depends on:` (step numbers that must be ticked first, e.g. `Depends on: steps 1 and 3`).
- **Do the hard thinking now, not in a step.** Settle design choices in `## Approach`/`Change:`, find root causes now, and break repeating work into pattern-following steps.
- Add `Needs judgement:` only for decisions impossible before an earlier step runs (or safety/data choices contingent on runtime evidence).

**Risks.** What could go wrong, step, signal, and mitigation. For >=2 risks, use a 4-column table (`Risk | Step | Signal | Mitigation`).

**Checks.** Exact commands/tests and expected results. For UI/front-end changes on a local loopback app, write concrete `workdesk browser verify <url> ...` commands with `--screenshot` (plus `--viewport`, `--theme`, `--name <slug>` for multi-view/viewport captures, `--wait-text`, `--assert-visible`, `--check-contrast`) in step `Done when:` lines and under `## Checks` — never vague manual checks or external browser tools — so `/workdesk:build` automatically attaches the captured screenshots to the plan for verification.

**Open questions.** Split into `### Needs an answer` and `### Assumptions` when both exist. Nothing here may change a step.

Example rhythm:

```markdown
## Scope
### In scope
- **Gateway session check** for all `/api/*` routes
### Out of scope
- Login page UI and password reset flow

## Steps
About 1 hour in all.
- [ ] 1. **Add session middleware** in `src/gateway/auth.ts` (about 15 minutes)
  - Read: `checkSession` in `src/routes/session.ts`
  - Test: `auth.test.ts` gets `401` for expired token and `200` for valid token
  - Change: export `requireSession(request, response, next)`; leave `/api/health` open
  - Done when: `npm test -- auth` ends with `0 failed`
- [ ] 2. **Remove old check** in `src/routes/session.ts` (about 45 minutes)
  - Depends on: step 1
  - Done when: `rg checkSession src/` returns no matches

## Risks
| Risk | Step | Signal | Mitigation |
| --- | --- | --- | --- |
| Missing cookie header | Step 1 | `401` on `/api/health` | Exempt health route first |
| Stale route import | Step 2 | Typecheck fails | Run `npm run typecheck` |
```

## 5. How to write it

- Write for a reader with zero session context: full sentences, no undefined jargon, most important line first per section.
- **ADHD-friendly:** one idea per bullet (<= ~20 words, details indented), bold only the one key phrase per bullet, max 3-sentence paragraphs, plain words.
- **Never quote the user.** Restate requests, corrections, and decisions as plain rules (no quotation marks, no "the user said"), keeping every exact path, name, number, limit, condition, and exception.
- Separate proven facts from expectations. Give full repo-relative paths in backticks for files, paths, commands, and code names. Omit secrets (say where they live). Do not add date, branch, commit, or folder.
- Checklist items start with a verb, cover one bounded action, and end with a concrete estimate.

### The order of the steps

- **Order steps top to bottom** so each needs only steps above it. Mark prerequisites in `Depends on:` (e.g. `Depends on: steps 1 and 3`).
- Shared fixes precede callers; write failing tests first (red-to-green) in the same step as the change; external asks (keys, access, answers) go near the top; docs, deploys, and announcements go last.
- **Insert a newly discovered step** directly above the first unticked step that needs it (otherwise by the rules above) as its own step—use a subtask only for part of one step. Never move ticked steps; move others only if ordering breaks.
- Renumber from the top and update all `Depends on:` lines, step references, and estimate totals. The command rejects self, missing, or forward unticked dependencies.

### Front-end work needs a screenshot

For any UI or visible-data change, include a screenshot without being asked:

- **Background:** current page before the work (plus any design image given).
- **A ticked step:** result image indented two spaces under the step.
- **Naming a screenshot is not showing it** — embed it as in "Screenshots" below; `save` rejects named image files that aren't embedded.
- For local loopback apps (`localhost`, `127.0.0.1`, `[::1]`), always use `workdesk browser verify <url> --screenshot` (or `workdesk browser start`, `open`, `snapshot`, `click`/`fill`, `screenshot`, `export-check`, and `stop` for interactive flows) and save to a file. Do not use external browser skills or tools for local loopback apps; fall back only for non-loopback URLs or if `workdesk browser` cannot run. Start the app first if stopped.
- Show the changed area with data loaded (not loading, login, or tool error); reuse an existing shot if unchanged. If blocked, put `No screenshot:` with the reason in its place.

### Where the document belongs

Without `--for`, a document belongs to no epic or tool and stays with its repository.

- Add `--for "#epic:<id>"` or `--for "#tool:<id>"` to `workdesk save` when the user named it, work continues a doc with `Belongs to:`, or this session loaded it for its goal.
- **A repository is only a hint** — never use `--for` for that alone.
- `--replaces` keeps the earlier owner; omit `--for` unless wrong.
- Ask only if two fit; else decide and explain in one line. Run `save`'s printed `workdesk assign` if the work matches; `workdesk assign <kind> <id> none` clears it.

### Names, spelling and grammar

- Fix spelling, grammar, punctuation, and caps in all text (keeping meaning and exact values). Ask only if a name is unclear.
- **Write epic names in title case** (Faster Checkout).
- **Keep project/repo names exact in backticks in titles and body** (`checkout-web`) — never capitalise or title-case them. Write products as styled (GitHub, iOS, npm).
- **Leave out the name of every person,** email, and username; use roles instead (except a draft's Text and a ticket's Owners, Requester, Followers).
- Keep paths, branches, commands, code, and quoted errors exact in backticks (`src/checkout`).
- Keep sibling headings and list items parallel (form, caps, full stops). Proofread before saving.

### Screenshots

Put a needed screenshot on its own line in its section:

```markdown
![What the screenshot shows](/full/path/to/screenshot.png)
```

- Must be a file (retake chat-only images); `workdesk save`/`check` copies it beside the doc and rewrites the path.
- **Any other document the text names,** e.g. a Downloads PDF, is copied into Workdesk too (put its full path in backticks; repo files stay put).
- Describe what it shows in brackets. Omit secrets or personal details.
- Carry over same-kind shots verbatim; use the full path from another kind.

## 6. Save it and show it

Identify the absolute active checkout path, then allocate a private draft:

```bash
workdesk plan-draft --in "<absolute checkout>"
```

Use the native Write tool to write the complete plan Markdown to the printed `Draft:` path once (keep it private, never inside shell commands or heredocs). Then save with a separate short command:

```bash
workdesk save --in "<absolute checkout>" --from-draft "<draft path>" "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json"
```

The command picks the final path, checks layout, removes the draft on success, and opens the page (if it could not open the browser, report that line and continue). If validation rejects the plan, edit only the listed errors in the existing draft and retry the same short command. On permission denial or uncertain outcome, seek approval if available, retain the draft, and retry the same command or check the saved plan before taking further action.

When a new plan supersedes an earlier saved plan, pass `--replaces <id>` to `workdesk save` so the earlier plan moves to history automatically. To archive a dropped or obsolete document of any kind without replacing it, run `workdesk archive <kind> <id>` (or `workdesk archive --restore <kind> <id>` to restore it).

### Test the plan before you show it

Run once for a new plan, and again after adding or rewriting steps (including section 7 changes):

1. Call Agent with `workdesk:plan-reader` (no model override), passing only the plan id (filename minus `.md`), and wait for its Teach-Back report.
2. Grade every `Anchor:`, `Test:`, and `Gap/Guess:` line against today's code — not only reported gaps. Open the file/lines for any mismatch, wrong symbol/line, wrong mock/helper/ordering assumption, or `Missing:` caller.
3. Fix every valid finding and anything sharing the same wrong fact together in the saved plan, then run `workdesk check` (section 7). If a step's wiring or test-mock complexity still leaves Haiku guessing after tightening the wording, tag that step with `Needs judgement:` explicitly while context is warm.

If the subagent cannot start, verify every step yourself: open every cited source and test/helper file, run read-only `Done when:` commands, and check for guesswork.

### Tell the user

Report file path, goal, first step, and total estimate in 3–4 lines (plus any lesson-driven step/check improvement and its finding). End with the two choices: ask for plan changes, or start via `/clear` then `/workdesk:build`. Then stop.

### Tick each item when it is done

- Change `- [ ]` to `- [x]` in the document as soon as its check passes — before you start the next one, commit, or report done. If unchecked, leave `- [ ]` and note why.
- For partial work, leave `- [ ]` and list remaining subtasks indented two spaces with `  - [ ] `.
- **Keep status matching the ticks** each time you tick an item or add subtasks: update `## Current state` in a handoff and `## Summary` in a work log (plans have none) to reflect current checks, uncommitted work, and in-flight state—no history. Update again after commits or later checks.
- Your session task list is separate. Workdesk sends you back once if a turn did work without ticking.

## 7. Change a saved plan

Find the file with `workdesk list` and edit it in place, keeping the layout:

- Run `workdesk build-lessons "<the plan's file>"` first and apply relevant findings as section 1 describes.
- **When updating the plan because a build (such as Haiku) got stuck, hit a wrong plan assumption, or failed a check/review:** record the build lesson **BEFORE editing the plan** so the original step number and broken-step hash are captured for future plans (skip only if `workdesk build-lessons "<the plan's file>"` already shows that same finding):

  ```bash
  workdesk build-lessons record "<the plan's file>" <stuck step number or review> haiku opus <<'LESSON'
  {"why":"...","lesson":"...","category":"edge-case"}
  LESSON
  ```

  Use `<stuck model> <your model>` (e.g. `haiku opus`) and an optional `category` (`missing-symbol`, `wrong-command`, `missing-caller`, `mock-order`, `edge-case`, `scope-gap`, `env-blocker`, or `other`). Keep `why` and `lesson` <= 220 characters, single-line, paraphrased, and free of logs, code fences, URLs (`://`), angle-bracket tags, emails, or secrets.
- Prove the new fact first (and re-verify facts from the same source if the old plan was wrong), then update every affected step in one pass.
- **Change nothing else.** Other steps keep their wording and position, while keeping `## Risks`, `## Checks`, `## Scope`, `## Approach`, and the estimate total synced with the amended steps. If most steps change, rebuild via section 8 instead.
- Mitigate any newly introduced risk directly in the plan (updated step, check, and `## Risks` row) — or ask per section 2 if it requires a user decision. Never append a chat-only `New risk:` line after editing the plan.
- Insert new steps using "The order of the steps".

Check and reopen the page:

```bash
workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" "<file>"
```

Fix any listed problems and re-run `workdesk check`. If any steps were added or rewritten, run "Test the plan before you show it" and apply any valid fixes before finishing.

Report which step numbers changed, why, and any build lesson recorded or applied, then end with the standard "Tell the user" closing (plan changes vs `/clear` then `/workdesk:build`) and stop.

## 8. Simplify a saved plan

Rebuild a saved plan with the same goal using steps proven today; the old plan proves nothing about the code.

1. **Load it:** `workdesk show plan <part of the id>` (full id if picked; omitted = newest unfinished). State which plan.
2. **Keep what the user decided:** goal, scope, choices, and answers. (If too big for one plan, slice per section 4.)
3. **Prove every fact again,** per section 1, against today's code. Run `workdesk build-lessons "<the plan's file>"` and apply relevant lessons. If rebuilding because a build (such as Haiku) got stuck or failed a check/review, record the build lesson against the existing active plan **BEFORE** saving its replacement with `--replaces <id>` (unless already recorded — recorded lessons follow the `--replaces` chain onto the new plan):

   ```bash
   workdesk build-lessons record "<the old plan's file>" <stuck step number or review> haiku opus <<'LESSON'
   {"why":"...","lesson":"...","category":"edge-case"}
   LESSON
   ```

   Keep `why` and `lesson` <= 220 characters, single-line, paraphrased, and free of logs, code fences, URLs (`://`), angle-bracket tags, emails, or secrets. Ask only per section 2.
4. **Check each ticked step.** Run its check or verify its result: if it holds, summarize it as a `## Background` bullet and omit the step; if not, restore it as a step and tell the user.
5. **Write the steps new,** per sections 3–5—do not reword old steps one by one.
6. **Save it in place of the old one.** Allocate and write the private draft (section 6), preserving the old plan as an earlier version:

```bash
workdesk save --in "<absolute checkout>" --from-draft "<draft path>" --replaces <id> "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json"
```

Run "Test the plan before you show it". Report old vs new step counts, wrong old facts, anything dropped and why, any build lesson recorded, and note `/workdesk:tidy` links handoffs naming the old plan. Finish with "Tell the user".
