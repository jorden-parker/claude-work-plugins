---
name: build
description: Carry out a saved plan on Haiku, escalate blocked steps, have Sonnet verify the changes from a focused packet or a full review when needed, and add result screenshots.
argument-hint: "[part of the plan's id] [only step 3] [full review] [your answer]"
disable-model-invocation: true
model: haiku
allowed-tools: Bash(workdesk *) Bash(git status *) Bash(git diff *) Bash(git log *)
---

# Carry out a saved plan

Carry out a saved plan's unticked steps, without waiting for the user between steps. Do the routine implementation in this session on Haiku. Keep its successful changes. Sonnet recovers blocked implementation steps when needed, Opus handles decisions that need judgement, and a separate Sonnet subagent reviews the resulting work. Use a focused review for ordinary changes, and a full review when the evidence or risk requires it. The finished plan is also the document the user reviews the work from.

The user's arguments: $ARGUMENTS

## 1. Load the plan

```bash
workdesk show plan
workdesk show plan <part of the id>
```

- With no arguments, load the newest plan that is not finished. A word that reads as an id picks another one: when the user picked a plan from the list, its whole id is the argument.
- Words such as `only step 3` or `the first two steps` say which steps to do. Do those and no others.
- `full review` asks for the full Sonnet review of the requested work.
- Anything else is an instruction, or an answer to what the last run asked. Follow it.
- When nothing is saved, tell the user that `/workdesk:plan` makes a plan, and stop. Never make a plan here, and never add, reword, reorder or remove a step: only `/workdesk:plan` does.
- When the output has a `Repo mismatch:` line, the plan belongs to a different repository. Stop and tell the user which repository the plan belongs to before editing any files.
- When the output has a line `Archived:` under its `File:` line, the user put the plan away. Say so, and ask whether to build it before you change anything.
- When the output has a line `Replaced by:` under its `File:` line, a newer version of this plan exists. Say so, name the newer plan id, and ask whether to build the newer one instead before you change anything.
- When every step is ticked, skip implementation after the checks below and go to `## 3. Review the whole change`. An old `Verified:` line records an earlier verification; it is not evidence about this checkout or the current plan. Run the review again before reporting current verification.

When this session loaded a handoff before, its `## User instructions and constraints` and its dead ends hold for this work too.

Then run `git status --short --branch`. Work in the selected checkout or worktree throughout, including for both subagents. Compare the plan's `branch:` front-matter field against the current branch when relevant and note any mismatch clearly. A saved branch or worktree that is gone is normal once its work is merged: do not stop for it or make it again, and say whether the plan's saved commit is in the current branch. Record the plan's starting commit and the existing diff so you can distinguish the plan's changes from unrelated user work in the review. When uncommitted changes that are not part of this plan touch the same files, or an open question decides the next step, ask the user before you change anything. Never create, switch, reset or delete a branch or worktree merely to escalate or verify a step.

Record the full starting commit with `git log -1 --format=%H`. Use the focused review if this is an ordinary whole-plan build, every step is unticked at the start, the checkout is clean at the plan's saved commit, and there is enough evidence to review the work from a packet. Use the full review for a partial or resumed build, unrelated changes, a missing or different baseline, changes needing judgement or involving security, sensitive data, migrations, irreversible effects, or visual or manual checks. Use it when the user asks for it too. Reassess these conditions when the work changes. In a known local-only session, verification stays pending without a paid agent.

For a focused review, keep the actual results of the planned checks as they run, including a deliberately failing check before implementation when the plan requires it. Create a private temporary directory **before the first step**, using a separate Bash call:

```bash
mktemp -d "${TMPDIR:-/tmp}/workdesk-build-checks.XXXXXX"
```

For each check, create its private log with `mktemp`, then run the exact planned command with stdout and stderr redirected to that log. Use separate Bash calls, substituting the actual returned paths:

```bash
mktemp "<the directory>/check-1.XXXXXX"
node --test >"<the log file>" 2>&1
tail -n 10 "<the log file>"
```

Record the literal plan command, its own Bash exit code and absolute log path. Do not pipe the check into `tail` or use another command's exit code. Read the failure and its assertion on a red check. On green, check that the intended tests actually ran, with expected counts and no unexpected skips or warnings; a Node test file can report success even when no test name matched. Keep each complete log and open more only when needed. If private log setup or redirection is unavailable, use full review and continue with the exact checks instead of losing the evidence silently. If a necessary check requires visual evidence, unsafe execution, or output that cannot be safely shared, use full review and report any check still blocked.

- When the plan has a `verified_commit` field, clear the earlier marker before doing or reviewing any step with `workdesk mark-verified "<the plan's file>" --clear`. When clearing fails, stop and report the error.
- When uncommitted changes already touch the files of the current unticked step (for example, after an interrupted run), inspect the diff first. If the implementation is already in place, run the step's `Done when:` check when it is safe and non-destructive, and tick the step only once both the implementation and the check are confirmed.

Tell the user in two lines which plan this is, how many steps are left, and which of them need judgement. When the command runs on a different model from Haiku, tell the user which model you are using when known. When useful, `workdesk spend <id>` shows the session cost of the plan. Read `workdesk build-lessons "<the plan's file>"` so you can resume a step without repeating an already unsuccessful escalation.

## 2. Do each step in order

Do the steps one at a time, from the top. A step with a `Depends on:` line starts only once every step it names is ticked. Keep the same checkout and the same changes when handing work over. Call each step by the number in its line.

When the user named the steps to do and one of them depends on a step that is not ticked, say which, and ask before you do either.

**A routine step** is yours:

1. Read what the step names, and only the part you need.
2. When it names a test, write the test first, run it, and see it fail for the expected reason. When resuming implementation that is already in place, inspect the existing diff and test instead of undoing successful work to make the test fail.
3. Make the change the step describes and nothing else, in the way the code around it is written.
4. Run its `Done when:` check. Keep long output out of this conversation: show only its last lines. When it fails, make one further attempt if the cause and the fix are clear.

**A blocked implementation step** goes to Sonnet when Haiku cannot make progress or its check fails twice, but the change and its expected result still hold. Call `workdesk:step-recovery` once for that step. Give it the plan id, step number, what was already implemented, what failed and the relevant error. Sonnet works on the changes already there and reports what it fixed or what still blocks it. Run the check yourself after it returns. When this session is already on Sonnet or a stronger model, do this bounded recovery here. Never spawn a separate subagent for each routine step.

**A step that needs judgement** goes to Opus when it has a `Needs judgement:` line, or when evidence from the work shows that a design or safety choice still needs to be made within the plan's goal and scope. Call `workdesk:hard-step` for that one step, with the plan id, step number, what you tried, the relevant evidence and the choices that remain. On Opus or a stronger model, you do it here. When Workdesk declines the call because this session already runs on a strong model, do that step here. Run the check yourself after the subagent returns.

Use the Agent tool with the named type for each escalation. Do not set a model, use another worktree, or run it in the background. Wait for its report. Do not undo successful changes when handing a step over. Use each escalation tier at most once per step, including on resume unless new evidence or an answer from the user changes what can be done. When Sonnet is still blocked on an implementation detail and there is no unresolved judgement, stop. Never send the whole build to Opus.

**Record why a step escalates.** Before an escalation, log the step number and the reason and what would have made the step easier for a small model. Use the actual source and destination tier (`haiku`, `sonnet`, `opus`, or `local` as a source if applicable). For example:

```bash
workdesk build-lessons record "<the plan's file>" <step-number> haiku sonnet <<'WORKDESK'
{"why":"The planned check failed on an empty input that the step did not cover.","lesson":"Name the empty-input behavior and include a test for it in the same step."}
WORKDESK
```

Record a `Needs judgement:` escalation too, naming the choice that could only be made during implementation. When the helper returns, record an updated reason and lesson if its evidence explains the blocker better. Include concrete file or function names, missing conditions, and checks where useful. Paraphrase only the relevant error, never paste raw logs, prompts, code, secrets or personal data. When the command fails, report that the lesson could not be saved, and keep the reason and lesson for the user's summary.

**When the check passes,** take the picture described below if the step changed what a person sees. Then change the step's `- [ ]` to `- [x]` in the plan's file at once, before the next step. This means the step's check passed. Sonnet still has to verify the changes together.

**When the step is stuck,** or a required escalation cannot start, leave its changes in place and leave it unticked. Write what is left under the step as `  - [ ] ` subtasks, record the blocker and what the plan could have said to avoid it when known, and tell the user. If Sonnet or Opus is unavailable, never replace it with an unrelated model or claim it did the work. When this is a local-only session, keep the work local and do not start paid subagents. Stop implementation, and go to the review for steps already finished in this run if the required verifier is available.

**When a fact the plan rests on is wrong,** or the work needs a change to the plan's steps, stop. Tell the user what the plan says, what is true and what showed it, and which steps it changes. Record the reason as a lesson for that step, using Opus as the destination and explaining that the problem requires a new plan, including what needs to be proven. Say explicitly when Opus was not called. Say that `/workdesk:plan <what is true>` corrects the plan. Keep the work that is already done.

**Stop and ask the user** before a step that deploys, sends, posts, deletes data or needs another person, unless the user already said to do it. Commit when the project's instructions or the user say so, after the relevant verification. For a plan with a step to commit or deploy, perform the independent review of the implementation before that side effect, then carry out the authorized step and review its result as part of the final review. Ask the user to answer with `/workdesk:build <answer>`, because a plain reply may use the session's default model.

### The after screenshots

The user reviews the work from the plan, so the plan must show the result. This holds for every step that changed what a person sees, such as a page, a component, a design or the data on it. Do it before you tick the step:

1. For local loopback apps (`localhost`, `127.0.0.1`, `[::1]`), always use `workdesk browser verify <url> --viewport <same width> --screenshot` (adding `--before <before-screenshot>` when comparing against a baseline image, or `workdesk browser start` / `open` / `snapshot` / `click` / `fill` / `screenshot` / `stop` for interactive flows). Do not use external browser skills or tools for local loopback apps; fall back to another browser tool only for non-loopback sites or if `workdesk browser` cannot run. Start the app the way the project does when it is not running.
2. Show the part the step changed, with its data loaded. When `## Background` has a picture from before the work, show the same page at the same width, so the two can be compared.
3. Save the picture to a file and look at it. When it shows something wrong, the step is not finished.
4. Write it under the step, on a line of its own with a blank line above it, indented by two spaces:

   ```markdown
     ![After: what the screenshot shows](/full/path/to/screenshot.png)
   ```

When you cannot take one, write a line there that starts with `No screenshot:` and says why. Leave out a picture that shows a password, a token or someone's personal details.

## 3. Review the whole change

At the end of the work requested in this run, have a separate Sonnet subagent review the batch independently, even when the build itself ran on Sonnet or Opus. It may reject the work. Do not set a model, use another worktree or run it in the background. When all steps are ticked, the scope is the whole plan. When only some were requested or the build stopped early, the scope is the requested steps that are already ticked or have completed in this run and their dependencies. Leave unticked steps outside the review, but tell the verifier about their partial implementation. If none were finished and there is nothing already completed to review, report the blocker.

Before the review, confirm each finished step that changed what a person sees has its picture or its `No screenshot:` line. Check the plan's file to copy the pictures beside it and open its page:

```bash
workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" "<the plan's file>"
```

If the layout check fails, fix the plan's ticks or screenshots as appropriate and check again. If the plan needs different instructions, stop and ask for `/workdesk:plan`. Run `workdesk show plan <id>` and keep its `Revision:` value for the verification mark.

### Focused review (the default)

For a build that meets the focused review conditions in step 1, get a fingerprint of the plan and checkout before running the final checks:

```bash
workdesk build-packet "<the plan's file>" --revision <revision> --baseline <starting commit> --fingerprint
```

If this returns `Mode: full` or fails, skip packet preparation and use the full review.

**Only after the fingerprint succeeds**, run the `Done when:` checks of every step and every command under `## Checks` against the final state, capturing their actual outputs in new logs as above. Run each distinct command once for this new set of final checks. Do not reuse any earlier green log, even if the implementation has not changed. Keep the saved earlier evidence of a deliberately failing check required before implementation. Give the packet command an evidence list with the literal commands from the plan, the observed exit codes and the absolute log paths. Use the actual evidence from this run, including a required red check and its later successful check when applicable:

```bash
workdesk build-packet "<the plan's file>" --revision <revision> --baseline <starting commit> <<'WORKDESK'
{"checks":[{"command":"node --test","exitCode":0,"outputFile":"<the directory>/check-2.log"}]}
WORKDESK
```

The command assembles the complete saved plan, Git changes, relevant source and check evidence locally. It prints only `Mode: focused`, a `Packet:` path and a `Fingerprint:`, or `Mode: full` and the reason. A fingerprint different from the one before the final checks means the state changed; use a full review of the current state. Use the full review if the packet command returns `Mode: full`, fails, or the evidence needed for a focused review is missing. Never shorten a packet, skip a planned check, or add claims of results to make it eligible.

Call `workdesk:focused-verifier` once with the exact packet path and ask for its verdict. The agent has only the Read tool and uses low effort. Do not open the packet yourself or paste its contents into the call. Its sole evidence is the packet, and its report must begin with `PASS`, `FAIL` or `NEEDS_CONTEXT`. Packet generation by itself never verifies the work.

- `PASS` requires every required result to be established. Run the `--fingerprint` command again with the same revision and baseline; it must still return the same fingerprint as the reviewed packet. If the fingerprint is unavailable or different, run a full review of the current state before claiming a pass. If that state changes again, stop with verification pending.
- `NEEDS_CONTEXT` means that the focused review could not reach a verdict. Use the full review once, telling the agent which evidence was missing. Do not retry the focused reviewer with extra context for the same state.
- `FAIL` rejects the work. Follow the repair rules below before reviewing again. Never use a full review to override that rejection without a repair.

Remove the private packet and check logs created for this run after verification or when you stop. Keep the logs needed for any correction and review within this run until it concludes.

### Full review (when needed)

Use `workdesk:build-verifier` for a build that needs a full review, or when the focused packet or reviewer cannot establish enough evidence. Record the reason for using it. Before each full review, confirm the plan's layout check and capture its current `Revision:` and scope again if they changed. Record the git status and current diff, including untracked files.

Give the verifier the plan id, the selected step numbers or the whole-plan scope, the plan's starting commit, relevant pre-existing unrelated changes, and the current checkout. Ask it to read the saved plan, inspect the final changes (including new files), run the appropriate checks, and report the evidence and any missing cases. It performs the review without editing files.

### Accept or repair the result

- A review passes only with the independent Sonnet verifier's explicit pass report and the expected output of every required check. If the tool reports a different or unavailable model or the verdict is invalid, verification stays pending. A whole-plan review establishes every command under `## Checks`. A scoped full review runs the selected steps' `Done when:` checks and any relevant checks that can run without unfinished steps. It reports any deferred whole-plan checks.
- When the verifier finds a defect, record the step number or `review` for a cross-step or whole-plan issue with `workdesk build-lessons record`, with the actual build model as the source and `sonnet` as the destination. The lesson says what the plan missed or which check failed to prove the behavior. A clean verification needs no lesson.
- When the verifier rejects the work, untick any step it found unfinished, repair what can be fixed within the existing plan using the same escalation rules, and run the affected checks yourself. Take the screenshots again when the result changed. Check the plan file again, capture its new revision and the updated implementation state, and run the review once more for the corrected changes, using a fresh packet and final check evidence if still eligible. If it still fails or is unavailable, stop and report pending verification, including which steps or checks are blocked. Do not claim Sonnet verified the work or mark the plan verified without an explicit pass.
- Compare the state after the review with the one the verifier reviewed. Only a whole-plan review with all checks passing can mark the plan verified. If anything affecting the review changes afterward, even through a commit hook, review the new state first.

Only after the whole plan passes the independent review, its checks and the layout check, and the reviewed implementation is still in place, record verification. If the plan revision has changed, the command fails. Do not mark the new revision without another independent review.

```bash
workdesk mark-verified "<the plan's file>" --revision <revision from workdesk show before the review>
```

## 4. Tell the user

When this session loaded a handoff that names this plan, first correct that handoff's `## Current state` in its file, so that it agrees with the plan's ticks: whether the checks pass, what is uncommitted, what is in flight. Do this when you stop early too. When every step of the plan is ticked and the whole plan passes independent verification, tick the handoff's item that names it.

In a few lines, say what now works, each check with its result, the independent verification result and its scope, whether it was focused or full (and the reason for a full review), which steps escalated and why, the model each used, the lessons saved or any that could not be saved, each choice made, and anything left. Say that the plan's page is open for review, with the screenshots in it. When steps are left, end with the next one, and say that `/workdesk:build` carries on from there.
