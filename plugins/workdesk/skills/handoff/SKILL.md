---
name: handoff
description: Save a session handoff so a new session can resume the work. Use when asked to hand off, wrap up, save context, or update a handoff.
argument-hint: "[--new] [focus]"
allowed-tools: Bash(workdesk *) Bash(git status *) Bash(git log *)
---

# Save a handoff

Write a concise briefing of this session and save it with `workdesk` so a new session can continue with zero prior conversation. Do not ask what to include.

The user's focus, if any: $ARGUMENTS (when given, center the handoff on it and keep the rest brief).

To change or add to a saved handoff, go to section 8.

## 1. Collect the facts

Batch repository state, saved-plan lookup, and active handoff lookup in one Bash command (outside a git repo, ignore git errors; if `workdesk list plan` answers `list takes one of`, no plan is saved yet):

```bash
git status --short --branch
git log --oneline -n 10
workdesk list plan
workdesk list handoff
```

Review the whole session and note:
- requests, corrections, preferences, and standing rules
- plans made and each item's status (done, in progress, not started)
- tool results proving what works or fails
- choices made (with reasons) and dropped approaches
- exact state where work stopped

Tool output overrides memory where they disagree.

If this session loaded or saved a handoff for this work, always update it by replacing it (section 7 `--replaces <id>`; omit only for genuinely unrelated work or `/workdesk:handoff --new`):
- Write the new handoff whole from current state (do not append to the old one); finished steps leave `## Next steps`.
- **Lock `## Goal` and stop step creep:** Keep `## Goal` anchored to the original definition of done. Never move the goalposts or invent unrequested follow-up, polish, or cleanup steps.
- **Keep milestone progress visible:** Carry over completed outcomes concisely into `## Done` (one line each with proof) and summarize progress in `## Current state`.
- **Let finished work finish:** If `## Goal` is already met, write `None.` under `## Next steps` instead of inventing busywork. Park optional tangent ideas with `workdesk park "..."`.
- Re-read the earlier handoff. Carry over each line of its `## User instructions and constraints`, plus still-valid decisions, dead ends, and open questions (restating any quoted user words as plain rules).

## 2. Keep only what the remaining work needs

Apply one test to every line: without it, would the next session make a mistake, repeat finished work, or re-ask an answered question? If not, drop it.

Leave out:
- **Context loaded anyway** (`CLAUDE.md`, `AGENTS.md`, code, `git log`): point to paths, commits, or `#doc:<id>` instead of copying them.
- **Session narrative:** chronology, completed requests with no follow-up, resolved issues.
- **Granular step-by-step history** (keep a crisp 1-line milestone per shipped outcome under `## Done` with proof so progress stays visible; drop low-level play-by-play).
- **Read-only background files** no next step opens, and one-off slips nobody would repeat.
- **Duplicates:** say each fact once and cross-reference it (e.g. "the first open question").

Cut by omitting items, never by trimming precision from exact paths, commands, error messages, limits, or addresses.

## 3. Link the plan, when one is saved

Each command has one job: `/workdesk:plan` plans, `/workdesk:build` builds, handoff records where work stopped. Never make a plan here, and never offer one.

Using the `workdesk list plan` output from step 1, if a plan of this work is saved:
- Tick finished steps `- [x] ` in the plan file and list partial work under them as `  - [ ] ` subtasks. Never add, reword, reorder or remove a plan's step here.
- Record invalidated steps (and why) under `## Open questions`, noting `/workdesk:plan` updates them.
- Check the plan file:

  ```bash
  workdesk check --no-open "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" "<plan file>"
  ```

- Item 1 of `## Next steps` is exactly: `- [ ] 1. Continue #plan:<id> by typing /workdesk:build` (plain text, no backticks; `<id>` = filename minus `.md`).
- Keep the plan's steps, approach, risks, checks, and open questions in the plan; list only non-plan work after item 1.

If no plan is saved, write unfinished work in `## Next steps` (including any agreed unsaved plan steps, with decisions as indented `- ` bullets).

## 4. Write it in this layout

Every handoff uses this exact layout; the command rejects anything else.

```markdown
# <Short title naming the work>

## Goal

<What the user asked for and what done looks like, in two or three sentences.>

## Current state

<Bullets: whether it builds and the checks pass, what was in flight at the stop, what is uncommitted.>

## Done

<Bullets: concise milestone ledger of completed outcomes shipped so far, one line each, with the check or commit that proved it or the words not verified.>

## Next steps

<Checklist in order scoped strictly to ## Goal, each item written - [ ] 1. step (or None. when ## Goal is complete). Item 1 names the file, the command and the result to expect. Later items take one line each. Add if X, then Y for known risks.>

## User instructions and constraints

<Bullets: the user's corrections, preferences and standing rules that still apply to the remaining work, each written as a plain rule.>

## Decisions and dead ends

<Bullets: each choice the next session could reopen, with its reason and who made it, and each dropped approach it could retry, with what went wrong.>

## Files, commands and checks

<Bullets: each file a next step opens or changes with its role, and each command that builds, runs or tests the work, exactly as run, with the result to expect.>

## Open questions

<Bullets: what is blocked on the user, and each assumption made in place of an answer.>
```

Checked rules:
- Line 1: `# ` title (<= 100 chars), e.g. `# Fix login redirect loop`.
- Exact eight `##` sections once each, in order; no other `#`/`##` headings; no text before `## Goal`.
- No empty section: use only `None.` when nothing applies.
- `## Next steps`: numbered checklist `- [ ] 1. `, `- [ ] 2. ` (or `- [x] 1. `); subtasks unnumbered.
- No `<placeholder>` left over.

## 5. What goes in each section

**Goal.** Request, "done" criteria, and why it matters (2–3 sentences).

**Current state.** Start with labelled status lines, then any external state (running server, files elsewhere):
- `- **Progress:** <completed milestones / remaining scope>` (make real progress obvious at a glance)
- `- **Checks:** passing at \`<short-sha>\` / failing / not run` (record the commit SHA when passing so `/workdesk:pickup` can skip redundant re-runs if `HEAD` and the tree are unchanged; name the command if failing/partial)
- `- **Tree:** clean / uncommitted changes` (branch + modified files)
- `- **In flight:** ...` (half-finished work at stop)

**Done.** Keep a concise milestone ledger of completed outcomes shipped so far (including carried-over milestones from the replaced handoff), plus any finished visible UI change (with screenshot under it). One line each: what exists + proof check or commit (or `not verified`). Put commands once under `## Files, commands and checks`.

**Next steps.** Numbered `- [ ] 1. ` checklist ordered per "The order of the steps", strictly scoped to `## Goal` (typically 1–5 concrete items). When `## Goal` is complete, write `None.` — never invent follow-up chores or polish steps (park optional ideas via `workdesk park "..."`). Item 1 is startable without a question (or links the saved plan per step 3). When no plan is linked, give every concrete coding item its backticked file path, exact change, and ``Check: `command` `` (so `/workdesk:pickup` can delegate ready items to Haiku via `workdesk:step-worker` without planning overhead), and tag investigations, multi-file debugging, architecture, hooks/state logic, security/data-loss, or ambiguous fixes with `Needs Opus:`. Keep items tight—no estimates or plan structure (include only conversation-only facts or "if X, then Y" risk guidance).

**User instructions and constraints.** Active corrections, preferences, and standing rules as plain rules (no completed one-offs, no instruction-file rules, no inferences).

**Decisions and dead ends.** Choices the next session might reopen (choice, reason, user vs you) and dropped approaches (what failed and why).

**Files, commands and checks.** When both exist, split into `### Files` (`File | Role | Status` table) and `### Commands and checks` (exact commands + expected results). Commands used by only one step stay in that step.

**Open questions.** Blockers and working assumptions (split into `### Blocked on you` and `### Assumptions` when both exist). Don't repeat questions in `## Next steps`.

Example rhythm:

```markdown
## Current state
- **Checks:** **2 tests failing** in `tests/auth.test.mjs`
- **Tree:** 2 modified files, uncommitted on `fix/login-loop`
- **In flight:** Session check moved to `src/auth.ts`; callback not updated yet

## Next steps
- [ ] 1. **Update the callback handler** in `src/routes/callback.ts` to validate session state before redirect. Check: `npm test` (expect 14 passing)
  - If `SESSION_SECRET` is missing in `.env`, copy it from `.env.example`
- [ ] 2. **Remove the legacy redirect guard** in `src/middleware.ts`. Check: `npm test`

## Files, commands and checks
### Files
| File | Role | Status |
| --- | --- | --- |
| `src/auth.ts` | Shared session helper | Modified, uncommitted |
| `src/routes/callback.ts` | OAuth callback handler | Next to edit |
### Commands and checks
- `npm test` — full test suite (expect 14 passing after step 1)
```

## 6. How to write it

- Write for a reader with zero session context: full sentences, no undefined jargon, most important line first per section.
- **ADHD-friendly:** one idea per bullet (<= ~20 words, details indented), bold only one key phrase per bullet, max 3-sentence paragraphs, plain words.
- **Never quote the user.** Restate requests, corrections, and decisions as plain rules (no quotation marks, no "the user said"), keeping every exact value, condition, and exception.
- Distinguish observed facts from suspicions. Use session + working directory only; mark unknowns unknown.
- Full repo-relative paths (absolute outside repo), verbatim errors, backticked files/paths/commands/code. Omit secrets (say where they live). Do not add date, branch, commit, or folder.
- Review once against section 2 before saving. If over ~800 words, cut detailed later steps, duplicate facts, and logged history.

### The order of the steps

- **Order steps top to bottom** so each needs only steps above it. Mark prerequisites in `Depends on:` (e.g. `Depends on: steps 1 and 3`).
- Shared fixes precede callers; write failing tests first (red-to-green) in the same step as the change; external asks (keys, access, answers) go near the top; docs, deploys, and announcements go last.
- **Insert a newly discovered step** directly above the first unticked step that needs it (otherwise by the rules above) as its own step—use a subtask only for part of one step. Never move ticked steps; move others only if ordering breaks.
- Renumber from the top and update all `Depends on:` lines, step references, and estimate totals. The command rejects self, missing, or forward unticked dependencies.

### Front-end work needs a screenshot

For any UI or visible-data change, include a screenshot without being asked:

- **Current state:** page as it looks at the stop.
- **Done:** result for each listed visible change (show once if identical).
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

## 7. Save it and show it

Pipe the handoff via quoted heredoc:

```bash
workdesk save "${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" <<'WORKDESK'
# Fix login redirect loop

## Goal

...
WORKDESK
```

Always pass `--replaces <id>` when updating this session's active handoff (omit only for genuinely separate work or `/workdesk:handoff --new`):

```bash
workdesk save --replaces <id> "${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" <<'WORKDESK'
# Fix login redirect loop

## Goal

...
WORKDESK
```

The earlier handoff stays unchanged under Earlier versions / `workdesk list handoff --history` / `workdesk show handoff <id>`, and leaves the default picker. Fix any reported rejection errors and re-run. The command prints the file path and opens the page (if it couldn't open the browser, report that line and continue).

If `workdesk` cannot run at all before validation, write to `~/Documents/Workdesk/Projects/<project>/Handoffs/<YYYY-MM-DD>-<HHMMSS>-<title-in-lower-case-with-dashes>.md` (`<project>` = repo's main folder) and tell the user it was saved without layout checks plus the command error.

Report the file path, that `/workdesk:pickup` loads it in a new session, which handoff it replaced (if any, kept as earlier version), that `/workdesk:build` continues a linked plan, and the current state + first next step in 2–3 lines.

### Tick each item when it is done

- Change `- [ ]` to `- [x]` in the document as soon as its check passes — before you start the next one, commit, or report done. If unchecked, leave `- [ ]` and note why.
- For partial work, leave `- [ ]` and list remaining subtasks indented two spaces with `  - [ ] `.
- **Keep status matching the ticks** each time you tick an item or add subtasks: update `## Current state` in a handoff and `## Summary` in a work log (plans have none) to reflect current checks, uncommitted work, and in-flight state—no history. Update again after commits or later checks.
- Your session task list is separate. Workdesk sends you back once if a turn did work without ticking.

## 8. Change a saved handoff

Only edit a saved handoff in place for:
- ticks or subtasks under a partial next step (as `/workdesk:pickup` does)
- `## Current state` updated to match ticks
- result screenshots under a ticked visible step
- user-requested corrections (wrong path, added constraint)

When work progressed since saving, do not add steps to it or rewrite other sections—save a replacing handoff starting at step 1.

For a newly found step: if linked to a plan and part of its work, add it via `/workdesk:plan`; otherwise save a replacing handoff from step 1 with the new step placed per "The order of the steps".

When the user asks for evidence (or an update with it), save a replacing handoff from step 1: list every item under `## Done`, embedding screenshots for visible work (taking any missing ones) and exact command + output for everything else.

For in-place corrections (`workdesk list handoff` lists files), check and reopen:

```bash
workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" "<file>"
```

Fix any listed problems and re-run.
