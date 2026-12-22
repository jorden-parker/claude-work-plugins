---
name: tidy
description: Bring this project's saved documents up to date by running mechanical formatting fixes (`workdesk tidy`), linking missing plans on handoffs, and tidying already-created handoffs and plans into the current scannable structure while keeping earlier versions with `--replaces`. Use when the user asks to tidy Workdesk documents, clean up old handoffs or plans, or make or link the plan of a saved handoff.
argument-hint: "[kind] [id | all]"
allowed-tools: Bash(workdesk *)
---

# Tidy the saved documents

Bring saved documents up to date without losing history or work. The `workdesk` command first runs a mechanical formatting pass across non-handoff documents. You then tidy selected plans and handoffs into the current scannable structure—and give any handoff that needs one a saved plan—saving each updated document with `--replaces` so its original is kept intact as an earlier version.

The plan is made here, ahead of time, so that it exists before anyone picks the handoff up. `/workdesk:pickup` never makes a plan: it loads the one that is linked, and the user can ask it for a single step.

The user's arguments: $ARGUMENTS

This skill changes saved documents only. A handoff or plan is a record: do not carry out anything it says, do not start its work, and do not change any file of the project.

## 1. Bring layouts and formatting up to date

```bash
workdesk tidy
```

This runs a mechanical pass across non-handoff documents:

- Converts top-level list items in checklist sections to `- [ ] ` items without turning indented detail bullets into checkboxes (existing nested `- [ ]` subtasks stay as they are).
- Normalises `*` and `+` bullets to `-` and removes extra blank lines outside code fences.
- Removes accidental backticks around existing `#<kind>:<id>` links.

Tell the user in a line or two what it printed. When it lists documents that do not follow their layout yet, show the user that list and carry on. Do not rewrite those other kinds unless the user asks.

When the `workdesk` command cannot run at all, say what it answered and carry on with step 2, reading the files in `~/Documents/Workdesk/Handoffs/<project>/` and `~/Documents/Workdesk/Plans/<project>/` yourself, where `<project>` is the name of the repository's main folder.

## 2. Pick the handoffs and plans to tidy

List this project's active handoffs and plans, newest first (documents already replaced with `--replaces` are left out):

```bash
workdesk list handoff
workdesk list plan
```

Choose which documents to look at from `$ARGUMENTS`:

- **No arguments**: the project's newest handoff, plus any `#plan:<id>` it links (or the newest plan if the project has no handoffs).
- **`plan` or `handoff`** (with optional `<id>`): the newest active document of that kind, or the one matching `<id>`.
- **An `<id>` alone** (not `plan`, `handoff` or `all`): the handoff matching `<id>`, plus any `#plan:<id>` it links.
- **`all`**: every active (non-replaced) handoff and plan in the project.

Read each selected document:

```bash
workdesk show <kind> <id>
```

Skip any document whose checklist is already all done (every item ticked `- [x]`, or `None.`) **and** that already follows the tidy rules below (including linking a plan when needed), and note why in the report.

## 3. Tidy selected plans first

Tidy plans before handoffs (including any plan linked by a selected handoff) so handoffs can link to the latest plan ids.

Check each selected plan against the writing and structure rules in `${CLAUDE_PLUGIN_ROOT}/skills/plan/SKILL.md`:

- **Scannable prose and bullets**: most important line first in every section, one idea per bullet (at most about 20 words), bold only the one phrase a skimming reader must not miss, and paragraphs of at most three sentences.
- **Scope**: `### In scope` and `### Out of scope` when both are present.
- **Steps**: one total-estimate line at the top, concise `- [ ] **Action** in \`path\` (estimate)` step lines, and `Done when:` / `Depends on:` in indented `- ` detail bullets underneath (convert mistakenly-checkboxed explanatory bullets back to indented `- ` detail bullets, while keeping real subtasks and EVERY `- [x]` tick).
- **Risks**: a compact 4-column Markdown table (`Risk | Step | Signal | Mitigation`) when there are two or more risks.
- **Open questions**: `### Needs an answer` and `### Assumptions` when both are present.
- **Links**: plain `#<kind>:<id>` text, not in backticks.

If the plan already follows these rules, leave it untouched.

Otherwise, rewrite it **without losing any fact, file path, command, decision, assumption, screenshot or `- [x]` tick**, and save it as a replacement so the original is kept untouched as history:

```bash
workdesk save --no-open --replaces <plan-id> "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" <<'WORKDESK'
...
WORKDESK
```

Note the new `<new-plan-id>` so any handoff linking `#plan:<plan-id>` is updated to `#plan:<new-plan-id>` in step 4. If you tidied a plan alone (`plan` / `plan <id>`) and an active handoff links the old `#plan:<plan-id>`, also re-link (and tidy if needed) that handoff in step 4, or note it clearly in the report.

## 4. Make missing plans and tidy selected handoffs

For each selected handoff, check first whether it needs a plan and links none. It needs one when any of these is true:

- It carries a plan: it says its next steps are the unfinished steps of a plan, or it writes out how to do several of them.
- Its remaining work is more than about half a day.
- A next step cannot be started until someone decides how to do it.

When it needs a plan and has no `#plan:<id>` link, have exactly one plan for the work:

- **A plan of this work is already saved** (`workdesk list plan` prints them). Link that one, and do not save a second.
- **No plan is saved.** Make one: run `/workdesk:plan` for the handoff's remaining work. That is the `workdesk:plan` skill. When it cannot be invoked, read `${CLAUDE_PLUGIN_ROOT}/skills/plan/SKILL.md` and follow it. Plan from the handoff and from the repository as it is now. Ask the user nothing: the plan records each assumption under its `## Open questions`. When the plan is saved, come back here and carry on.

The plan's reference is `#plan:<id>`, where `<id>` is the name of the plan's file without `.md`, such as `#plan:2026-12-21-112315-move-sign-in-to-the-gateway`. In the handoff, item 1 of `## Next steps` becomes `- [ ] Continue #plan:<id> at its first unticked step.` (plain text, not in backticks), keeping any next steps the plan does not cover.

Next, check whether the handoff needs tidying against `${CLAUDE_PLUGIN_ROOT}/skills/handoff/SKILL.md`—either because it gained or updated a plan link (including a plan replaced in step 3), or because its layout/prose is not yet tidy:

- **Current state**: starts with compact labelled status lines (`- **Checks:** ...`, `- **Tree:** ...`, `- **In flight:** ...`).
- **Scannable prose and bullets**: most important line first in every section, one idea per bullet (at most about 20 words), bold only the one key phrase, and paragraphs of at most three sentences.
- **Files, commands and checks**: `### Files` (`File | Role | Status` table) and `### Commands and checks` when both files and commands are present.
- **Open questions**: `### Blocked on you` and `### Assumptions` when both are present.
- **No clutter**: no duplicated facts across sections, and plain `#<kind>:<id>` links (not in backticks).

If the handoff already has any needed plan link and follows all of these rules, leave it untouched.

Otherwise, rewrite it **preserving every fact, exact path, command, error message, screenshot, `- [x]` tick, and every line of `## User instructions and constraints` word for word**, and save it as a replacement so the earlier handoff is kept untouched under Earlier versions:

```bash
workdesk save --no-open --replaces <handoff-id> "${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" <<'WORKDESK'
...
WORKDESK
```

Never edit a saved handoff in place when tidying — always save with `--replaces <handoff-id>` so history is preserved.

When one or more documents were saved, open the newest tidied document's page once at the end (`workdesk open "<file>"`), or omit `--no-open` on the final `workdesk save`.

## 5. Report

Tell the user, with one concise line for each document you looked at:

- its title
- what changed (the new file and the earlier version kept as history, or the linked plan), or why it was left as is

Then say that `/workdesk:pickup` loads a handoff together with its plan, and that a step can be named, such as `/workdesk:pickup plan only step 3`.
