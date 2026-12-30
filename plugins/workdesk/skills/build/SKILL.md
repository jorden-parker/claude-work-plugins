---
name: build
description: Carry out a saved plan on Haiku, escalate blocked steps, have Sonnet verify the changes from a focused packet or a full review when needed, and add result screenshots.
argument-hint: "[part of the plan's id] [only step 3] [full review] [your answer]"
disable-model-invocation: true
model: haiku
allowed-tools: Bash(workdesk *) Bash(git status *) Bash(git diff *) Bash(git log *)
---

# Carry out a saved plan

Run a saved plan's unticked steps sequentially in one Haiku turn without stopping between steps (plain follow-up messages revert to the session's default model; avoid `/compact` during a build because compaction runs on the session's default model — use Workdesk's Build Reset or `/clear` + `/workdesk:build <id>` instead). Do routine steps on Haiku (keeping successful edits), escalate `Needs judgement:` or security/data-loss steps to `workdesk:hard-step` (Opus) and stuck routine steps to `workdesk:plan-updater` (Opus) to update the plan (never delegate code edits to Sonnet), then run an independent Sonnet review (focused packet by default, full review when needed). The finished plan is the user's review document.

The user's arguments: $ARGUMENTS

## 1. Load the plan

```bash
workdesk show plan
workdesk show plan <part of the id>
```

- No arguments = newest unfinished plan; id fragment = that plan (full id when picked from list).
- `only step 3` / `the first two steps` scopes execution to those steps only.
- `full review` asks for the full Sonnet review of the requested work.
- Any other text is an instruction or answer to the last prompt.
- Nothing saved -> point to `/workdesk:plan` and stop. Never make a plan here, and never add, reword, reorder, or remove steps yourself (only `workdesk:plan-updater` may update the plan mid-build).
- `Repo mismatch:` -> stop and name the plan's repository before editing files.
- line `Archived:` -> say so and ask whether to build it before changing anything.
- `Replaced by:` -> name the newer plan id and ask whether to build it instead.
- All steps ticked -> skip to section 3 (an old `Verified:` line is not current evidence).

Prior handoff `## User instructions and constraints` and dead ends loaded in this session still apply.

Run `git status --short --branch` and `git log -1 --format=%H`. Work in the selected checkout/worktree throughout (including subagents). Note any `branch:` mismatch; a deleted branch/worktree after merge is normal (say whether the saved commit is in HEAD). Record the starting commit and pre-existing diff. If unrelated uncommitted changes touch the same files or an open question blocks the next step, ask before editing. Never create, switch, reset, or delete branches/worktrees for escalation or verification.

Choose review mode:
- **Focused review (default):** ordinary whole-plan build (including builds resumed after a `/clear` reset when the plan's original `commit:` baseline is still an ancestor of `HEAD` and all steps are ticked at review time), no unrelated changes, and a packet can prove all checks. Always pass the plan's original `commit:` as `--baseline` (never `HEAD` at resume).
- **Full review:** a partial build, unrelated changes, a missing or different baseline, `Needs judgement:`, security/sensitive data/migrations/irreversible effects, visual/manual checks, or user request. Reassess if work changes. In local-only sessions, verification stays pending without paid agents.

For focused review, create a private log directory **before the first step**, using a separate Bash call (or reuse a persistent private per-plan directory `"${TMPDIR:-/tmp}/workdesk-build-checks-<16-hex-plan-hash>"` with mode `0700` so earlier red-test logs survive `/clear` build resets until verification finishes):

```bash
mktemp -d "${TMPDIR:-/tmp}/workdesk-build-checks.XXXXXX"
```

Create one private log per check and run each exact planned command with stdout/stderr redirected (separate Bash calls, real paths):

```bash
mktemp "<the directory>/check-1.XXXXXX"
node --test >"<the log file>" 2>&1
tail -n 10 "<the log file>"
```

Record the literal command, its own Bash exit code and absolute log path. Do not pipe the check into `tail`. Inspect failures on red; confirm tests actually ran with expected counts/no unexpected skips on green. If log setup fails or checks require visual/unsafe/unshareable output, fall back to full review.

- If `verified_commit` is set, run `workdesk mark-verified "<the plan's file>" --clear` first (stop if it fails).
- If uncommitted edits already touch an unticked step, inspect the diff first; if complete, run its safe `Done when:` check and tick only when both match.

Tell the user in two lines: plan name, steps left, steps needing judgement, and current model if not Haiku (`workdesk spend <id>` shows cost if useful). Read `workdesk build-lessons "<the plan's file>"` before starting.

## 2. Do each step in order

Run steps one at a time from the top. A step with `Depends on:` starts only after every named step is ticked. Keep the same checkout and edits across handoffs. If a user-selected step depends on an unticked step, ask before doing either.

**Routine step (yours):**
1. Read only what the step names (and any verified harness/mock reference in `## Background`).
2. Write the named test first and watch it fail for the right reason (when resuming existing edits, inspect them rather than undoing work).
3. Make only the described change matching surrounding style.
4. Run `Done when:`, keeping long output trimmed to the tail. When a check fails:
   - If a cited file, symbol, or command is missing, assemble a `workdesk stuck-packet` and escalate immediately to `workdesk:plan-updater` (do not thrash code or guess whether it is a code bug vs. plan bug).
   - **Environment/tool blocker:** stopped local server, busy port, missing binary, or permission error — resolve once if safe and in scope, else escalate or stop and ask the user.
   - **Flaky/transient:** re-run once to confirm reproducibility before editing code.
   - Otherwise, retry once if the cause and fix are clear. After two genuine failed checks on a routine step, escalate to `workdesk:plan-updater` with a `workdesk stuck-packet`.
5. When `Done when:` passes: add an after screenshot (below) if visible UI changed, then immediately tick the step via `workdesk tick "<the plan's file>" <step-number>` (or `Read` + `Edit` if adding a screenshot or subtask) before starting the next step.

**Escalation on Opus (no code-vs-plan guessing on Haiku):**
- **`Needs judgement:` step (or security/data-loss risk, or unavoidable in-scope design choice)** → escalate immediately to `workdesk:hard-step` (Opus writes code).
- **Stuck routine step** (after two genuine failed checks, or immediately if a cited file, symbol, or command is missing) → assemble a bounded diagnostic packet first so Opus starts with exact diff, raw log tail, and stack-trace slices instead of re-reading blind:

```bash
workdesk stuck-packet "<the plan's file>" --step <step-number> --command "<failing command>" --exit-code <exit-code> --log "<log file>"
```

Pass the printed `Packet:` path along with plan id, step number, existing edits, and attempts to `workdesk:plan-updater` (foreground, no model override, no extra worktree; never delegate code edits to Sonnet).
- Cap replanning at **1 replan per step** and **2 per cold build run**.
- **`plan-updater` records the build lesson itself before editing**; only if `plan-updater` fails to run or fails to save a lesson should Haiku record it as fallback (`workdesk build-lessons record "<the plan's file>" <step-number> haiku opus`).
- On `Result: updated`: follow Opus's `Partial edits:` note (keep or revert working-tree edits), re-read the updated plan/step (`workdesk show plan <id>` or `workdesk show plan <id> --step <N>`), and continue from `Next step:` (if Opus tagged it `Needs judgement:`, call `workdesk:hard-step`). If Haiku still fails the newly tightened step twice, fall back once to `workdesk:hard-step` (within the 1-unplanned-`hard-step` cap) or stop cleanly.
- On `Result: needs-user`: keep finished edits, leave `- [ ]` with `  - [ ] ` subtasks, report Opus's diagnosis, options, and recommendation, and stop (Baton Pass will offer 1-click `/workdesk:plan`).

For `workdesk:hard-step` (on `Needs judgement:`, security/data-loss, fallback after replan, or Section 3 review repair), pass the `Packet:` path (for failed steps/checks), plan id, step number, existing edits, attempts, and remaining choices, and call Agent in the foreground with no model override and no extra worktree. On Opus or a stronger model, you do it here (also if Workdesk declines due to strong session model). Run the check yourself after `hard-step` returns; treat any turn-capped or partial result as `stuck`. If `hard-step` returns a `Plan fix:`, stop and report it for `/workdesk:plan` without editing the plan yourself.

Keep successful edits on every escalation. At most once per tier per step (unless new evidence/user input arrives). Cap **unplanned** `hard-step` escalations at **1 per cold build run** (planned `Needs judgement:` steps do not count toward this cap): if a second unplanned step or verification failure gets stuck, keep finished edits, leave it unticked with `  - [ ] ` subtasks, ensure the lesson is recorded, and stop — point the user to `/workdesk:plan` (to tighten the remaining steps) or resuming in an Opus session. Never spawn a separate subagent for each routine step. Never send the whole build to Opus.

**Record why a step escalates to `hard-step`** before calling it (`haiku`, `opus`, or `local` tiers — `plan-updater` already records its own lesson before editing):

```bash
workdesk build-lessons record "<the plan's file>" <step-number> haiku opus <<'WORKDESK'
{"why":"The planned check failed on an empty input that the step did not cover.","lesson":"Name the empty-input behavior and include a test for it in the same step."}
WORKDESK
```

Update the lesson if `hard-step` pinpoints a better cause (concrete files/functions/checks; paraphrase errors only—no raw logs, code, secrets, or personal data). If saving fails, note it in the final summary.

- **Check passes:** take after screenshot (below) if visible UI changed, then tick the step via `workdesk tick "<the plan's file>" <step-number>` (or change `- [ ]` to `- [x]` when editing screenshots/subtasks) before the next step.
- **Step stuck / escalation unavailable:** keep edits, leave `- [ ]`, add `  - [ ] ` subtasks, record blocker/lesson, and stop implementation (never substitute an unrelated model or start paid subagents in local-only mode). Review completed steps if the verifier is available.
- **When `plan-updater` returns `needs-user`, the replan cap is reached, or `hard-step` reports a `Plan fix:`:** stop, report diagnosis/evidence and affected steps, ensure a lesson is logged to `opus` (state explicitly if Opus was not called), point to `/workdesk:plan <what is true>`, and keep finished work.
- **Side effects:** stop and ask before deploying, sending, posting, deleting data, or involving others unless pre-approved. For commit/deploy steps, review implementation first, then execute and review the result. Ask the user to answer with `/workdesk:build <answer>`.

### The after screenshots

For every step changing visible UI/data, before you tick it:

1. For local loopback apps (`localhost`, `127.0.0.1`, `[::1]`), always use `workdesk browser verify <url> --viewport <same width> --screenshot` (adding `--before <before-screenshot>` to compare against baseline, or `workdesk browser start`, `open`, `snapshot`, `click`/`fill`, `screenshot`, `stop` for interactive flows). Do not use external browser skills or tools for local loopback apps; fall back only for non-loopback sites or if `workdesk browser` cannot run. Start the app first if stopped.
2. Show the changed part with data loaded, matching `## Background` width for comparison.
3. Save to a file and inspect it; if broken, the step is unfinished.
4. Add under the step after a blank line, indented two spaces:

   ```markdown
     ![After: what the screenshot shows](/full/path/to/screenshot.png)
   ```

If blocked, write `No screenshot:` with the reason there. Omit images containing secrets or personal details.

## 3. Review the whole change

After the requested steps, run a separate Sonnet subagent review independently (even on Sonnet/Opus; foreground, no model override, no extra worktree). Scope = whole plan if all ticked; else completed requested steps + dependencies (report partial unticked work separately). If nothing completed, report the blocker.

Confirm visible steps have screenshots or `No screenshot:`, then check layout and capture `Progress:` and `Revision:`:

```bash
workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" "<the plan's file>"
```

Confirm every completed step and subtask is ticked (`Progress: N/N` for a whole-plan build). `workdesk check` prints `Required checks (N):` listing every step's `Done when:` and every `## Checks` item. Fix layout/tick/screenshot errors (or ask for `/workdesk:plan` if instructions need changing), then save the fresh `Revision:` from `workdesk check` (or `workdesk show plan <id>`).

**In BOTH Focused review and Full review, run EVERY required check command against the final state (never skip `## Checks` when using Full review).**

### Focused review (the default)

If eligible under section 1, fingerprint before final checks:

```bash
workdesk build-packet "<the plan's file>" --revision <revision> --baseline <starting commit> --fingerprint
```

If this prints `Mode: full` because of unticked steps/subtasks or a stale revision, tick/fix the plan and refresh `Revision:` first instead of falling back to full review. Otherwise, if it prints `Mode: full` or fails, use full review.

**Only after the fingerprint succeeds**, run every step's `Done when:` and every `## Checks` command against the final state, capturing their actual outputs into fresh logs (each distinct command once). Do not reuse any earlier green log, even if the implementation has not changed. Keep the saved earlier evidence of a deliberately failing check required before implementation. Pass literal commands, exit codes, and absolute log paths (including a required red check and its later successful check when applicable):

```bash
workdesk build-packet "<the plan's file>" --revision <revision> --baseline <starting commit> <<'WORKDESK'
{"checks":[{"command":"node --test","exitCode":0,"outputFile":"<the directory>/check-2.log"}]}
WORKDESK
```

On `Mode: full`, error, missing evidence, or changed fingerprint, switch to full review. Never truncate packets, skip checks, or invent claims.

Call `workdesk:focused-verifier` once with only the exact packet path (Read-only, low effort). Do not open the packet yourself or paste its contents into the call. Verdict must start with `PASS`, `FAIL`, or `NEEDS_CONTEXT`:

- `PASS`: re-run `--fingerprint` with the same revision and baseline; it must return the same fingerprint as the reviewed packet (if changed/unavailable, run full review; if it changes again, stop with verification pending).
- `NEEDS_CONTEXT` means that the focused review could not reach a verdict. Use the full review once, naming the missing evidence. Do not retry focused review with extra context for the same state.
- `FAIL`: follow repair rules below. Never use a full review to override that rejection without a repair.

Delete temporary packet/check logs once finished or stopped (keep needed ones during repair loops).

### Full review (when needed)

Use `workdesk:build-verifier` when focused review is ineligible, insufficient, or requested; record why. Re-verify layout and `Revision:` if changed, and record `git status --short --untracked-files=all` and diff. **Before calling `workdesk:build-verifier`, run every required `## Checks` command (and any affected `Done when:` commands) against the final state** — repair any failure first rather than wasting a Sonnet review on failing checks. Pass:
- plan id, scope/steps, checkout path, and the plan's original `commit:` baseline (not resumed `HEAD`),
- unrelated pre-existing changes and the **reason for full review** (e.g., `build-packet` reason, `NEEDS_CONTEXT` missing evidence, visual or risky scope),
- the **complete numbered `Required checks` list from `workdesk check`**,
- the **changed and untracked file list**, any **earlier red-check log paths**, and any **`Image:` screenshot paths** from `workdesk show plan`.

Ask it to inspect the full diff, read changed/untracked source and test files and direct callers, visually inspect screenshots with `Read`, and run every required check without editing files.

### Accept or repair the result

- Pass requires explicit Sonnet verifier pass + every required check's expected output (whole-plan = all `## Checks`; scoped = selected `Done when:` + runnable checks, noting deferred ones). For a `build-verifier` `pass`, also require concrete `Code & tests reviewed` (changed/new source and test files), `Screenshots / UI` (for UI steps), and **1-to-1 coverage of every required check** in its `Checks:` list (executed command, exit code, and decisive output — no silently omitted checks). If the verifier returned a thin check-only `pass` or missed any required check, treat the verdict as incomplete/invalid (do not mark the plan verified; re-run at most once naming the exact missing checks/files, else stop with verification pending). If the tool reports a different or unavailable model or the verdict is invalid, verification stays pending. A turn-capped or partial review stays pending too.
- On defects, log `workdesk build-lessons record` (step number or `review`, build model -> `sonnet`, stating what the plan/check missed).
- On rejection or failing Section 3 `## Checks`: classify the failure (code vs check/plan vs env vs flaky), untick any step it found unfinished, repair within the plan using the same escalation rules (and 1-unplanned-escalation cap). For non-trivial or cross-step `## Checks` or Sonnet `FAIL` findings that need `workdesk:hard-step`, prepare a review stuck packet first (`workdesk stuck-packet "<the plan's file>" --review --baseline <starting commit> --command "<failing command>" --exit-code <exit-code> --log "<log file>" --finding "<verifier findings>"`) and pass its `Packet:` path to `workdesk:hard-step`. Re-run affected checks and screenshots, re-check layout + revision, and re-review once more, using a fresh packet and final check evidence if still eligible. If still failing/unavailable, or if `hard-step` reports a `Plan fix:`, stop with verification pending. Do not claim Sonnet verified the work or mark the plan verified without an explicit pass.
- Whole-plan pass only: if anything affecting the review changes afterward (even via commit hook), re-review first.

### Completion gate (whole-plan builds)

1. Confirm all steps and subtasks are ticked (`Progress: N/N`), `workdesk check` passed, and current `Revision:` is captured.
2. Confirm explicit Sonnet verifier pass (plus matching `--fingerprint` recheck for focused review, or `Code & tests reviewed` + `Screenshots / UI` evidence for full review) on the unchanged state.
3. Only after the whole plan passes the independent review, checks, layout check, and unchanged reviewed state, run:

   ```bash
   workdesk mark-verified "<the plan's file>" --revision <revision from workdesk show before the review>
   ```

   Confirm stdout prints `Verified: <commit>` (never skip this after a whole-plan `PASS`; never run on partial, failed, blocked, or turn-capped builds).
4. Delete temp packet/check logs and sync any loaded handoff before writing the Section 4 summary.

## 4. Tell the user

If this session loaded a handoff naming this plan, correct that handoff's `## Current state` to match the plan's ticks (including on early stop); tick its plan item once the whole plan passes verification.

Summarize concisely: what works, each check + result, independent verification result/scope/mode (plus reason if full), escalations + models used, **Plan updated:** (if `plan-updater` ran, summarize any sections, steps, or checks Opus updated mid-build and why), lessons saved or failed, choices made, and remaining work. Note the plan page is open with screenshots; if steps remain, name the next one and `/workdesk:build`.
