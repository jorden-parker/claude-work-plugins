---
name: build
description: Carry out a saved plan on Sonnet, delegating hard steps to Opus and adding result screenshots.
argument-hint: "[part of the plan's id] [only step 3] [your answer]"
disable-model-invocation: true
model: sonnet
allowed-tools: Bash(workdesk *) Bash(git status *) Bash(git diff *) Bash(git log *)
---

# Carry out a saved plan

Carry out a saved plan's unticked steps, without waiting for the user between steps. Do the routine steps in this session. The `workdesk:hard-step` subagent runs on Opus and does the steps that need judgement, unless this session runs on Opus itself. The finished plan is also the document the user reviews the work from.

The user's arguments: $ARGUMENTS

## 1. Load the plan

```bash
workdesk show plan
workdesk show plan <part of the id>
```

- With no arguments, load the newest plan that is not finished. A word that reads as an id picks another one: when the user picked a plan from the list, its whole id is the argument.
- Words such as `only step 3` or `the first two steps` say which steps to do. Do those and no others.
- Anything else is an instruction, or an answer to what the last run asked. Follow it.
- When nothing is saved, tell the user that `/workdesk:plan` makes a plan, and stop. Never make a plan here, and never add, reword, reorder or remove a step: only `/workdesk:plan` does.
- When the output has a `Repo mismatch:` line, the plan belongs to a different repository. Stop and tell the user which repository the plan belongs to before editing any files.
- When the output has a line `Archived:` under its `File:` line, the user put the plan away. Say so, and ask whether to build it before you change anything.
- When the output has a line `Replaced by:` under its `File:` line, a newer version of this plan exists. Say so, name the newer plan id, and ask whether to build the newer one instead before you change anything.
- When every step is ticked AND `workdesk show` prints `Verified:`, say that the plan is finished, and stop. When every step is ticked AND `workdesk show` prints `Verification: pending`, do not exit early—go straight to `## 3. Review the whole change` so final verification completes.

When this session loaded a handoff before, its `## User instructions and constraints` and its dead ends hold for this work too.

Then run `git status --short --branch`. Compare the plan's `branch:` front-matter field against the current branch when relevant and note any mismatch clearly. When uncommitted changes that are not part of this plan touch the same files, or an open question decides the next step, ask the user before you change anything.

- When uncommitted changes already touch the files of the current unticked step (for example, after an interrupted run), inspect the diff first. If the implementation is already in place, run the step's `Done when:` check when it is safe and non-destructive, and tick the step only once both the implementation and the check are confirmed.

Tell the user in two lines which plan this is, how many steps are left, and which of them are hard. When this session runs on Opus or a stronger model, add that this run costs more than one on Sonnet, and carry on. When useful, `workdesk spend <id>` shows the session cost of the plan.

## 2. Do each step in order

Do the steps one at a time, from the top. A step with a `Depends on:` line starts only once every step it names is ticked: until then, leave it and do the first unticked step that can start. Call each step by the number in its line. If the plan has zero `Needs judgement:` steps and `plan-reader` passed, Sonnet handles every routine step directly here without spawning subagents.

When the user named the steps to do and one of them depends on a step that is not ticked, say which, and ask before you do either.

**A routine step** is yours:

1. Read what the step names, and only the part you need.
2. When it names a test, write the test first, run it, and see it fail for the expected reason.
3. Make the change the step describes and nothing else, in the way the code around it is written.
4. Run its `Done when:` check. Keep long output out of this conversation: show only its last lines. When it fails, find the cause, fix it and run it again.

**A hard step** needs Opus. A step is hard in any of these cases, and you never guess at one:

- It has a `Needs judgement:` line.
- Its check has failed twice for you.
- It does not match the code, or it needs a choice the plan does not make.

Who does it depends on the model this session runs on:

- **On Opus or a stronger model, you do it here,** and start no subagent for it. Another Opus knows no more than you, and pays to read everything again. The session is on Opus when Claude Code kept its own model, as it can in auto mode, or when the user answered with a plain message. Before you change anything, find the cause or weigh the choices, and note each choice for the last message.
- **On Sonnet or a smaller model, the subagent does it.** When Workdesk refuses the call because this session is already on a strong model, do this step and every later hard step here.

To hand a step over, call the Agent tool with `workdesk:hard-step` as the type, do not set a model, do not run it in the background, and wait for its report. Its message holds only the plan's id, the step's number, what you tried and the exact error if you tried, and any instruction of the user that the plan does not hold. Each call has a cost of its own, so never use it for a routine step. Its report is a claim, not proof. Run the check yourself.

**When the check passes,** take the picture described below if the step changed what a person sees. Then change the step's `- [ ]` to `- [x]` in the plan's file at once, before the next step.

**When Opus is stuck too,** whether that is the subagent or you, write what is left under the step as `  - [ ] ` subtasks, tell the user what is in the way, and stop.

**When a fact the plan rests on is wrong,** and a later step rests on it too, stop. Never work around it. Tell the user what the plan says, what is true and what showed it, and which steps it changes. Say that `/workdesk:plan <what is true>` corrects the plan.

**Stop and ask the user** before a step that deploys, sends, posts, deletes data or needs another person, unless the user already said to do it. Commit when the project's instructions or the user say so, and not otherwise. Ask the user to answer with `/workdesk:build <answer>`, because a plain reply is not on the cheaper model.

When the subagent cannot be started for any other reason, do the hard step here and tell the user that it was not done on Opus.

### The after screenshots

The user reviews the work from the plan, so the plan must show the result. This holds for every step that changed what a person sees, such as a page, a component, a design or the data on it. Do it before you tick the step:

1. Open the running app with the browser tool this session has. Start the app the way the project does when it is not running.
2. Show the part the step changed, with its data loaded. When `## Background` has a picture from before the work, show the same page at the same width, so the two can be compared.
3. Save the picture to a file and look at it. When it shows something wrong, the step is not finished.
4. Write it under the step, on a line of its own with a blank line above it, indented by two spaces:

   ```markdown
     ![After: what the screenshot shows](/full/path/to/screenshot.png)
   ```

When you cannot take one, write a line there that starts with `No screenshot:` and says why. Leave out a picture that shows a password, a token or someone's personal details.

## 3. Review the whole change

When the last step is ticked:

1. Read the whole difference against the plan's `## Goal` and `## Scope`. Look for what a single step cannot see: two steps that disagree, a case nobody handled, a test that proves nothing. Fix what you find, and take a picture again when the fix changed it.
2. Run every command under the plan's `## Checks`, and compare each result with the one it expects.
3. Go down the ticked steps once more. Each one that changed what a person sees has its picture, or its `No screenshot:` line.

After all `## Checks` pass, mark the plan verified and then check the plan's file. The check copies the pictures beside it and opens its page:

```bash
workdesk mark-verified "<the plan's file>"
workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" "<the plan's file>"
```

## 4. Tell the user

When this session loaded a handoff that names this plan, first correct that handoff's `## Current state` in its file, so that it agrees with the plan's ticks: whether the checks pass, what is uncommitted, what is in flight. Do this when you stop early too. When every step of the plan is ticked, tick the handoff's item that names it.

In a few lines: what now works, each check with its result, which steps were hard, whether Opus did them, each choice made in them, and anything left. Say that the plan's page is open for review, with the screenshots in it. When steps are left, end with the next one, and say that `/workdesk:build` carries on from there.
