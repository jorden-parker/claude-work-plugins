---
name: pickup-haiku
description: Carry out a Haiku-ready non-plan handoff directly on Haiku 5.5, escalate a blocked item to Opus, and finish with independent read-only Sonnet verification.
argument-hint: "[part of the handoff's id]"
disable-model-invocation: true
model: haiku
allowed-tools: Bash(workdesk *) Bash(git status *) Bash(git log *) Bash(git merge-base *) Bash(git diff *)
---

# Pick up a Haiku-ready handoff on Haiku

Carry out a saved non-plan handoff whose open items are all Haiku-ready in one Haiku 5.5 turn, avoiding an Opus session boot. Escalate at most one stuck item to Opus (`workdesk:hard-step`; never delegate code edits to Sonnet), then finish with one independent read-only Sonnet verification (`workdesk:build-verifier`).

The user's arguments: $ARGUMENTS

## 1. Load and check the handoff

Run `workdesk show handoff` (or `workdesk show handoff <id>` when an id fragment is given).

- If `Continued by:` or item 1 names `#plan:<id>`, tell the user to run `/workdesk:build <planId>` and stop (never load a plan here).
- If `Archived:` or `Replaced by:` appears, stop and ask before editing anything.
- If all items are ticked, tell the user the handoff is complete and stop.
- Batch git checks into one Bash call (`git status --short --branch && git log --oneline -n 5 && git rev-parse HEAD`) and record the starting commit as the verification baseline. Skip re-running passing checks when `HEAD` and the tree match `## Current state`.
- Follow `## User instructions and constraints` and respect `## Decisions and dead ends`.

## 2. Carry out each item in order

Work through the unticked items from top to bottom (respecting `Depends on:`):

1. Read only what the item names and directly relevant callers/tests.
2. When the item names a test and implementation is missing, write the test first and watch it fail for the right reason.
3. Make only the scoped change matching surrounding style.
4. Run the item's literal `Check:` command via `workdesk run-check "<the handoff's file>" --step <item-number> -- <command>` (use `--command '<exact command>'` when it contains shell operators like `&&`, `|`, `cd`, or quotes, and `timeout: 600000` on Bash for slow suites — keeps output bounded and stores a sanitized receipt/log for escalations). Retry once if the cause and fix are clear.
5. Once the check passes, immediately tick the item via `workdesk tick "<the handoff's file>" <item-number>` (or Edit when also updating `## Current state` / adding an after screenshot via `workdesk browser verify` for any visible local UI change) and update `## Current state` before moving to the next item.

**Escalation rule:**
- If an item fails its check twice or requires an unexpected design choice, assemble `workdesk stuck-packet "<the handoff's file>" --step <item-number> --from-ledger` and escalate the **first** stuck item to `workdesk:hard-step` (foreground Opus subagent, no model override, no extra worktree), passing the `Packet:` path, handoff id, step number, existing edits, attempts, and exact error. Run the check yourself after it returns and tick only when it passes.
- If a **second** item gets stuck in the same run, keep finished edits, leave it unticked with `  - [ ] ` subtasks, update `## Current state`, and stop — tell the user to resume with `/workdesk:pickup` on Opus.
- Never weaken, skip, or delete a test. Never delegate code edits to Sonnet.

## 3. Independent verification

Once all open items are ticked, run one foreground `workdesk:build-verifier` pass on Sonnet (read-only, no model override, no extra worktree), passing:
- handoff id, completed items, starting baseline commit (`git rev-parse HEAD` from Section 1), and checkout path,
- the changed and untracked file list (`git status --short --untracked-files=all`), and any `Image:` screenshot paths from `workdesk show handoff`.

Require concrete `Code & tests reviewed` (changed/new source and test files), `Checks`, and `Screenshots / UI` (for UI items) evidence before reporting done — if the verifier returned a thin check-only `pass`, re-run at most once naming the missing review evidence, else report verification pending. If verification finds any defect, repair it and re-verify before reporting done.

Summarize the ticked milestones, verification verdict, and any remaining open questions in a few lines.
