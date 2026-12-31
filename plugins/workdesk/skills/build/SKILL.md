---
name: build
description: Carry out a saved plan on Haiku, escalate blocked steps, have Sonnet verify the changes from a focused packet or a full review when needed, and add result screenshots.
argument-hint: "[part of the plan's id] [only step 3] [full review] [your answer]"
disable-model-invocation: true
model: haiku
allowed-tools: Bash(workdesk *) Bash(git status *) Bash(git diff *) Bash(git log *)
---

# Carry out a saved plan

Run a saved plan's unticked steps sequentially in one Haiku turn without stopping between steps. Avoid `/compact` during a build — use Workdesk's Build Reset (or `/clear` + `/workdesk:build <id>`) instead. Hooks keep follow-up replies pinned to Haiku, keep long Bash outputs bounded, block unauthorized plan edits, and enforce verification before `workdesk mark-verified`. Do routine steps on Haiku (keeping successful edits), escalate `Needs judgement:` or security/data-loss steps to `workdesk:hard-step` (Opus) and stuck routine steps to `workdesk:plan-updater` (Opus) — never delegate code edits to Sonnet — then run independent Sonnet verification.

The user's arguments: $ARGUMENTS

## 1. Load the plan

```bash
workdesk show plan
workdesk show plan <id> --next
```

- No arguments = newest unfinished plan; id fragment = that plan. When resuming after a Build Reset, prefer `workdesk show plan <id> --next` (projects the first unticked step + dependencies and prints any surviving `Check ledger:`).
- `only step 3` / `the first two steps` scopes execution to those steps only.
- `full review` asks for the full Sonnet review of the requested work.
- Any other text is an instruction or answer to the last prompt.
- Nothing saved -> point to `/workdesk:plan` and stop. Never make a plan here, and never add, reword, reorder, or remove steps yourself (only `workdesk:plan-updater` may update the plan mid-build).
- `Repo mismatch:` -> stop and name the plan's repository before editing files.
- A line `Archived:` or `Replaced by:` -> stop and ask before changing anything.
- All steps ticked -> skip to section 3 (an old `Verified:` line is not current evidence).

Prior handoff `## User instructions and constraints` and dead ends loaded in this session still apply. Run `git status --short --branch` and `git log -1 --format=%H`. Work in the selected checkout throughout (never create, switch, reset, or delete branches/worktrees). Note any `branch:` mismatch or unrelated uncommitted edits touching the same files before editing. If `verified_commit` is set, run `workdesk mark-verified "<the plan's file>" --clear` first.

Choose review mode:
- **Focused review (default):** ordinary whole-plan build (including resumed builds when the plan's original `commit:` baseline is an ancestor of `HEAD` and all steps are ticked at review time), no unrelated changes, and a packet can prove all checks. Always pass the plan's original `commit:` as `--baseline` (never `HEAD` at resume).
- **Full review:** a partial build, unrelated changes, a missing or different baseline, `Needs judgement:`, destructive/sensitive migrations, visual/manual checks, or user request. Reassess if work changes.

Run every check through `workdesk run-check` — it manages the private per-plan ledger directory across Build Resets, sanitizes logs, hashes the working tree, prints a bounded summary, and preserves earlier red-check evidence (pass `timeout: 600000` on Bash for slow test suites; use `--command '<exact command>'` whenever the command contains shell operators like `&&`, `|`, `cd`, or quotes):

```bash
workdesk run-check "<the plan's file>" --step <step-number> --red -- <command>
workdesk run-check "<the plan's file>" --step <step-number> -- <command>
workdesk run-check "<the plan's file>" --step <step-number> --command '<exact command>'
```

Tell the user in two lines: plan name, steps left, steps needing judgement, and current model if not Haiku.

## 2. Do each step in order

Run steps one at a time from the top, waiting until every `Depends on:` step is ticked. Keep the same checkout and edits across resets.

**Routine step (yours):**
1. Read only what the step names (and any verified harness/mock reference in `## Background`).
2. Write the named test first and watch it fail via `workdesk run-check ... --step <N> --red -- <cmd>` (when resuming existing edits, inspect them rather than undoing work).
3. Make only the described change matching surrounding style.
4. Run `Done when:` via `workdesk run-check "<the plan's file>" --step <step-number> -- <command>`. On failure:
   - Missing cited file, symbol, or command -> assemble `workdesk stuck-packet --from-ledger` and escalate immediately to `workdesk:plan-updater`.
   - **Environment/tool blocker:** fix once if safe and in scope, else escalate or ask.
   - **Flaky/transient:** re-run once before editing code.
   - Otherwise retry once if the cause and fix are clear; after two genuine failed checks, escalate to `workdesk:plan-updater`.
5. When `Done when:` passes: add an after screenshot (below) if visible UI changed, then immediately tick via `workdesk tick "<the plan's file>" <step-number>` (which automatically embeds and copies any passing `workdesk browser verify --screenshot` images from this step's `run-check` ledger; pass `--screenshot "<path>"` for direct browser screenshots, or `Edit` when also adding subtasks) before the next step.

**Escalation on Opus (no code-vs-plan guessing on Haiku):**
- **`Needs judgement:` step (or security/data-loss risk)** -> escalate immediately to `workdesk:hard-step` (Opus writes code).
- **Stuck routine step** -> prepare a bounded diagnostic packet from the check ledger:

```bash
workdesk stuck-packet "<the plan's file>" --step <step-number> --from-ledger
```

Pass the `Packet:` path, plan id, step number, existing edits, and attempts to `workdesk:plan-updater` (foreground, no model override, no extra worktree; never delegate code edits to Sonnet).
- Caps (enforced by hook across resets): **1 replan per step**, **2 per cold build run**, and unplanned `workdesk:hard-step` capped at **1 per cold build run** (planned `Needs judgement:` steps do not count).
- `plan-updater` records the build lesson before editing (enforced by hook; fallback to `workdesk build-lessons record "<the plan's file>" <step-number> haiku opus` only if it failed to save or reported missing).
- On `Result: updated`: follow `Partial edits:`, reload with `workdesk show plan <id> --step <N>`, and continue from `Next step:`. If Haiku still fails twice, fall back once to `workdesk:hard-step` (if cap allows) or stop cleanly.
- On `Result: needs-user`: keep finished edits, leave `- [ ]` with `  - [ ] ` subtasks, report Opus's diagnosis/options/recommendation, and stop (Baton Pass opens `replan`).

For `workdesk:hard-step` (on `Needs judgement:`, fallback after replan, or Section 3 review repair), record `workdesk build-lessons record "<the plan's file>" <step-number or review> haiku opus` with concise JSON (`why`, `lesson`, optional `category`), then pass the `Packet:` path, plan id, step number, existing edits, attempts, and remaining choices in the foreground (no model override, no extra worktree). On Opus or a stronger model, you do it here. Run the check yourself after `hard-step` returns; if it returns `Plan fix:`, stop and report it for `/workdesk:plan` (Baton Pass opens `replan`).

Keep successful edits on every escalation. Never spawn a separate subagent for each routine step. Never send the whole build to Opus. Stop and ask before deploying, sending, posting, deleting data, or involving others unless pre-approved.

### The after screenshots

For every step changing visible UI/data, before you tick it:

1. For local loopback apps (`localhost`, `127.0.0.1`, `[::1]`), use `workdesk browser verify <url> --viewport <same width> --screenshot` (add `--before <before-screenshot>` when a baseline exists; use `workdesk browser start`/`open`/`snapshot`/`click`/`screenshot`/`stop` for interactive flows). Do not use external browser skills or tools for local loopback apps.
2. Show the changed part with data loaded, matching `## Background` width. Save to a file and inspect it with `Read`; if broken, the step is unfinished.
3. Attach the screenshot to the step (and copy it beside the plan):
   - If `workdesk browser verify ... --screenshot` already ran through `workdesk run-check "<the plan's file>" --step <N>`, running `workdesk tick "<the plan's file>" <N>` automatically embeds and copies the screenshot(s) under that step.
   - If you captured a screenshot directly (outside `run-check`), pass `--screenshot "/full/path/to/screenshot.png"` (repeatable) to `workdesk tick "<the plan's file>" <N>` — or add it manually under the step after a blank line, indented two spaces:

   ```markdown
     ![After: what the screenshot shows](/full/path/to/screenshot.png)
   ```

If blocked, write `No screenshot:` with the reason there. Omit images containing secrets or personal details.

## 3. Review the whole change

After the requested steps, run an independent Sonnet subagent review (even on Sonnet/Opus; foreground, no model override, no extra worktree). Confirm visible steps have screenshots or `No screenshot:`, then check layout and capture `Progress:` and `Revision:`:

```bash
workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" "<the plan's file>"
```

Confirm `Progress: N/N` for a whole-plan build and save the fresh `Revision:`. **In BOTH Focused review and Full review, run EVERY required check command against the final state** using `workdesk run-check` (each distinct command once). For UI/front-end plans (or whenever final `## Checks` run `workdesk browser verify ... --screenshot`), run `workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" "<the plan's file>"` again after those final browser checks so every passing screenshot from `workdesk run-check` is embedded into the plan and copied beside it (`<plan-id>/`) and capture the fresh `Revision:` + `Image:` paths (`workdesk show plan <id>`) **before** calling `workdesk:build-verifier` or `workdesk:ui-critic`. When a plan has a `Design Contract` or before/after `Image:` screenshots, also call `workdesk:ui-critic` with the screenshot paths and `workdesk browser verify` output.

### Focused review (the default)

Fingerprint before final checks:

```bash
workdesk build-packet "<the plan's file>" --revision <revision> --baseline <starting commit> --fingerprint
```

If this prints `Mode: full` because of unticked steps/subtasks or a stale revision, tick/fix the plan and refresh `Revision:` first instead of falling back to full review. Otherwise, if it prints `Mode: full` or fails, use full review.

**Only after the fingerprint succeeds**, run every step's `Done when:` and every `## Checks` command against the final state via `workdesk run-check "<the plan's file>" -- <command>`. Keep the saved earlier evidence of a deliberately failing check required before implementation (including a required red check and its later successful check). Then build the packet from the ledger:

```bash
workdesk build-packet "<the plan's file>" --revision <revision> --baseline <starting commit> --from-ledger
```

On `Mode: full`, error, or changed fingerprint, switch to full review. Call `workdesk:focused-verifier` once with only the exact packet path (Read-only, low effort). Do not open the packet yourself or paste its contents into the call.
- `PASS`: re-run `--fingerprint`; it must return the same fingerprint as the reviewed packet (else run full review; if it changes again, stop pending).
- `NEEDS_CONTEXT` means that the focused review could not reach a verdict. Use the full review once, naming the missing evidence.
- `FAIL`: follow repair rules below. Never use a full review to override that rejection without a repair.

### Full review (when needed)

Use `workdesk:build-verifier` when focused review is ineligible, insufficient, or requested; record why. Run every required check via `workdesk run-check` first and repair any failure before spending a Sonnet review. Pass:
- plan id, scope/steps, checkout path, and the plan's original `commit:` baseline,
- unrelated pre-existing changes and the **reason for full review**,
- the **complete numbered `Required checks` list from `workdesk check`**,
- the **changed and untracked file list**, any **earlier red-check log paths**, and any **`Image:` screenshot paths**.

### Accept or repair the result

- Pass requires explicit Sonnet verifier pass + every required check's expected output. For `build-verifier`, require concrete `Code & tests reviewed`, `Screenshots / UI` (for UI steps), and **1-to-1 coverage of every required check**. If it returned a thin check-only `pass` or missed a check, treat it as incomplete (re-run once naming the missing checks/files, else stop pending). If the tool reports a different or unavailable model or the verdict is invalid, verification stays pending.
- On defects, log `workdesk build-lessons record` (with `category`), untick any step it found unfinished, repair within the plan (for non-trivial/cross-step findings needing `workdesk:hard-step`, run `workdesk stuck-packet "<the plan's file>" --review --baseline <starting commit> --from-ledger --finding "<findings>"` first), re-run affected checks/screenshots, refresh layout + `Revision:`, and re-review once more using a fresh packet and final check evidence if still eligible. Do not claim Sonnet verified the work or mark the plan verified without an explicit pass.

### Completion gate (whole-plan builds)

1. Confirm `Progress: N/N`, `workdesk check` passed, and current `Revision:` is captured.
2. Confirm explicit Sonnet verifier pass (plus matching `--fingerprint` recheck for focused review, or `Code & tests reviewed` + `Screenshots / UI` evidence for full review) on the unchanged state.
3. Only after the whole plan passes the independent review, run:

   ```bash
   workdesk mark-verified "<the plan's file>" --revision <revision from workdesk show before the review>
   ```

   Confirm `Verified: <commit>` (enforced by hook — never run on partial, failed, blocked, or turn-capped builds).
4. Sync any loaded handoff before writing the Section 4 summary.

## 4. Tell the user

If this session loaded a handoff naming this plan, correct that handoff's `## Current state` to match the plan's ticks (ticking its plan item once whole-plan verification passes). Summarize concisely: what works, checks + results, verification result/scope/mode (plus reason if full, plus `ui-critic` verdict if UI), escalations + models, **Plan updated:** (if `plan-updater` ran), lessons saved/failed, and remaining work. Note the plan page is open with screenshots; if steps remain, name the next one and `/workdesk:build`.
