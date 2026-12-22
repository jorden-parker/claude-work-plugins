---
name: build
description: Carry out a saved plan at a lower cost. Each routine step goes to a fresh subagent on a cheaper model, and this session does the hard steps, checks every result and ticks the plan. Use when the user asks to build, carry out or run a saved plan, or to do the steps of a plan cheaply.
argument-hint: "[part of the plan's id] [only step 3]"
allowed-tools: Bash(workdesk *) Bash(git status *) Bash(git diff *) Bash(git log *)
---

# Carry out a saved plan

Carry out a saved plan from its first unticked step to its last, without waiting for the user between steps. Routine steps go to the `workdesk:step-builder` subagent, which runs on Sonnet and starts with an empty conversation each time. This session does what needs judgement: the hard steps, the checking and the final review.

The user's arguments: $ARGUMENTS

## 1. Load the plan

```bash
workdesk show plan
workdesk show plan <part of the id>
```

- With no arguments, load the newest plan that is not finished. A word that reads as an id picks another one.
- Words such as `only step 3` or `the first two steps` say which steps to do. Do those and no others.
- When nothing is saved, tell the user that `/workdesk:plan` makes a plan, and stop. Never make a plan here, and never add, reword, reorder or remove a step: only `/workdesk:plan` does.
- When every step is ticked, say that the plan is finished, and stop.

Then check the plan against the repository: run `git status --short --branch`, and confirm that the files the next steps name exist. When uncommitted changes that are not part of this plan touch the same files, or an open question decides the next step, ask the user before you change anything.

Tell the user in two lines which plan this is, how many steps are left, and which of them you will do yourself.

## 2. Do each step in order

Do the steps one at a time, because each one builds on the ones above it. Never start two subagents at once.

**Who does it.** Do the step in this session when it has a `Needs judgement:` line, when it has no check that can be run or seen, or when it is so small that explaining it takes longer than doing it. Give every other step to the subagent.

**Give it to the subagent.** Call the Agent tool with `workdesk:step-builder` as the type, and wait for its report. Do not set a model: the subagent has its own. Do not open the step's files first: reading them here is the cost this saves. Its message holds:

- the step, word for word, with every line under it
- the plan's goal in one sentence
- the lines of the plan's `## Background`, `## Approach` and `## Risks` that this step needs, and no others
- what an earlier step reported that this one needs
- the plan's own rules or the user's instructions that apply to the step

**Check the result.** Its report is a claim, not proof.

1. Run the check yourself, as the step's `Done when:` gives it. Keep long output out of this conversation: show only its last lines.
2. Look at `git diff --stat` for a file the step should not have touched, and read the difference where something looks wrong.
3. When both are right, change the step's `- [ ]` to `- [x]` in the plan's file at once, before the next step. When the step changed what a person sees, put a screenshot of the result under it, indented by two spaces: `![What the screenshot shows](/full/path/to/screenshot.png)`.

**When it is stuck, or the check fails for you,** do the step yourself from where it stopped. Never send the same step to the subagent again. When you cannot finish it either, write what is left under the step as `  - [ ] ` subtasks, tell the user what is in the way, and stop.

**Stop and ask the user** before a step that deploys, sends, posts, deletes data or needs another person, unless the user already said to do it. Commit when the project's instructions or the user say so, and not otherwise.

When the subagent cannot be started, do the steps in this session and tell the user that they were not done on the cheaper model.

## 3. Review the whole change

When the last step is ticked, and you did more than one step:

1. Read the whole difference the plan made against its `## Goal` and `## Scope`. Look for what a single step cannot see: two steps that disagree, the same code written twice, a case nobody handled.
2. Fix what you find.
3. Run every command under the plan's `## Checks`, and compare each result with the one it expects.

Then check the plan's file. The check opens its page:

```bash
workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" "<the plan's file>"
```

## 4. Tell the user

In a few lines: what now works, each check with its result, which steps the subagent did and which you did, and anything left. When steps are left, end with the next one, and say that `/workdesk:build` carries on from there.
