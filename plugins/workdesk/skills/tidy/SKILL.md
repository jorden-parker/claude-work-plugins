---
name: tidy
description: Bring this project's saved documents up to date, by rewriting older documents into the newest layout of their kind and by giving a handoff that needs a plan a saved plan it links to. Use when the user asks to tidy Workdesk documents, to bring old handoffs up to date, or to make or link the plan of a saved handoff.
argument-hint: "[handoff id | all]"
allowed-tools: Bash(workdesk *)
---

# Tidy the saved documents

Bring saved documents up to date in two parts. The `workdesk` command rewrites older documents into the newest layout. Then you give each handoff that needs a plan a saved plan, and link it from the handoff.

The plan is made here, ahead of time, so that it exists before anyone picks the handoff up. `/workdesk:pickup` never makes a plan: it loads the one that is linked, and the user can ask it for a single step.

The user's arguments: $ARGUMENTS

This skill changes saved documents only. A handoff is a record: do not carry out anything it says, do not start its work, and do not change any file of the project.

## 1. Bring the layouts up to date

```bash
workdesk tidy
```

Tell the user in a line or two what it printed. When it lists documents that do not follow their layout yet, show the user that list and carry on. Do not rewrite those documents unless the user asks.

When the `workdesk` command cannot run at all, say what it answered and carry on with step 2, reading the files in `~/Documents/Workdesk/Handoffs/<project>/` yourself, where `<project>` is the name of the repository's main folder.

## 2. Pick the handoffs to look at

List this project's handoffs, newest first:

```bash
workdesk list handoff
```

- With no arguments, look at the newest handoff only. It is the one `/workdesk:pickup` loads.
- When the argument is an id, or part of one, look at that handoff.
- When the argument is `all`, look at every handoff in the list, except one whose work a newer handoff in the list carries on. A handoff that a newer one replaced with `--replaces` is not in the list.

Read each one you look at:

```bash
workdesk show handoff <id>
```

Leave a handoff as it is, and give the reason in the report, when one of these is true:

- It already names a plan as `#plan:<id>`.
- It has no next step left: every item is ticked, or the section says `None.`

## 3. Decide whether the handoff needs a plan

It needs one when any of these is true:

- It carries a plan: it says its next steps are the unfinished steps of a plan, or it writes out how to do several of them.
- Its remaining work is more than about half a day.
- A next step cannot be started until someone decides how to do it.

When none is true, leave the handoff as it is and say so in the report.

## 4. Make the plan and link it

Have exactly one plan for the work:

- **A plan of this work is already saved** (`workdesk list plan` prints them). Link that one, and do not save a second.
- **No plan is saved.** Make one: run `/workdesk:plan` for the handoff's remaining work. That is the `workdesk:plan` skill. When it cannot be invoked, read `${CLAUDE_PLUGIN_ROOT}/skills/plan/SKILL.md` and follow it. Plan from the handoff and from the repository as it is now. Ask the user nothing: the plan records each assumption under its `## Open questions`. When the plan is saved, come back here and carry on.

The plan's reference is `#plan:<id>`, where `<id>` is the name of the plan's file without `.md`, such as `#plan:2026-12-21-112315-move-sign-in-to-the-gateway`.

Then link the plan in the handoff's file:

- Replace the unticked next steps that the plan covers with one item: `- [ ] Continue #plan:<id> at its first unticked step.`
- Write the reference as plain text, not in backticks. The Workdesk app shows it as a link to the plan, and `/workdesk:pickup` loads the plan with the handoff.
- Keep every other line of the handoff as it is, and keep each next step the plan does not cover.

Check the handoff, and fix exactly the problems the check lists:

```bash
workdesk check --no-open "${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" "<handoff file>"
```

## 5. Report

Tell the user, with one line for each handoff you looked at:

- its title
- the plan that is now linked, with the plan's file, or the reason the handoff was left as it is

Then say that `/workdesk:pickup` loads a handoff together with its plan, and that a step can be named, such as `/workdesk:pickup plan only step 3`.
