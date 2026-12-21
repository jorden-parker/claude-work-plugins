---
name: plan
description: Plan a piece of work and lay it out in one fixed format, with the goal, scope, approach, a checklist of steps with time estimates, risks and checks. Use when the user asks to plan work, break work down, scope a task or a project, or write a plan document.
argument-hint: "[the work to plan]"
allowed-tools: Bash(workdesk *)
---

# Plan a piece of work

Plan a piece of work with the user, write the plan in one fixed layout, save it with the `workdesk` command, and open it in the Workdesk app. The plan is read later by the user, and by whoever does the work, with none of this conversation.

The work to plan: $ARGUMENTS

The one time to write the file yourself is when the `workdesk` command cannot run at all, because the shell cannot find it or it fails before it checks anything. Then do not stop: write the document to `~/Documents/Workdesk/Plans/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-in-lower-case-with-dashes>.md`, where `<project>` is the name of the repository's main folder, and tell the user that it was saved without the layout check, and what the command said.

When no work is named, plan the work this session has been about. When the session has none either, ask the user what to plan and stop.

This skill plans. Do not start the work itself, and do not change any file of the project.

When `/workdesk:handoff` or `/workdesk:tidy` sent you here, to save the plan a handoff will link, plan differently. Ask the user nothing, in step 2 or after saving: record each assumption under `## Open questions`. Tick each step that is already done as `- [x] `. From `/workdesk:handoff`, plan from what the session already knows, without reading the project again. Then go back to the skill that sent you.

## 1. Find out what is true

Before planning, read enough to name real files, commands and constraints:

- the code, documents and tickets the work touches
- how the project is built, run and tested
- what was planned or done before: list this project's saved documents, and read any plan, work log or handoff that is about this work

```bash
workdesk list
```

Keep, for each fact the plan rests on, where you read it. When something is unknown and you cannot find it out, it is an open question, not a fact.

## 2. Ask only what changes the plan

Ask the user a question only when the answer changes the steps and you cannot find it out yourself: a deadline, what is out of scope, or a choice between approaches with different costs. Ask at most three questions, all at once. For everything else, make the assumption a careful colleague would make and record it under `## Open questions`.

## 3. Write it in this layout

Every plan follows this layout. The command rejects anything else.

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

<Checklist in the order to do it: one line per step, written - [ ] step, with what done looks like and a time estimate.>

## Risks

<Bullets: what could go wrong, how it would show, and what to do then.>

## Checks

<Bullets: how the finished work is verified: each command or test, and the result to expect.>

## Open questions

<Bullets: what needs an answer, who can give it, and the assumption made until then.>
```

Rules the command checks:

- The first line is the title: `# ` and at most 100 characters that name the work, such as `# Move sign-in to the gateway`.
- The eight sections appear once each, with these exact names, in this order. No other `#` or `##` headings, and no text between the title and `## Goal`. Use `###` for a heading inside a section.
- No section is empty. A section with nothing to record contains only the line `None.`, not a bullet and with nothing else beside it.
- `## Steps` is a checklist: every step is written `- [ ] ` (or `- [x] ` once it is done).
- No placeholder in angle brackets is left over.

## 4. What goes in each section

**Goal.** What is wanted, in the user's words where they gave them, why it matters, and what done looks like: the thing a person could check to say the work is finished.

**Background.** What exists today and each fact or constraint the plan rests on, with where it was read: the file, the command or the person. A reader should be able to check every line.

**Scope.** What is in, and what is deliberately left out. Name the things a reader would expect to be included and are not.

**Approach.** The chosen way in a few sentences. Then each alternative that was set aside, with the reason. This is what stops the next reader from reopening a settled choice.

**Steps.** The work as a checklist in the order to do it, one `- [ ] ` line per step. Start the section with one line giving the total of the estimates, such as `About 3 hours in all.`, so the reader sees the size before the list.

- Each step is one bounded piece of work that can be finished in one sitting: half a day at most. Split anything larger.
- Each step says what to change and where, what done looks like (a command to run or a thing to see), and a time estimate in concrete units, such as "about 30 minutes" or "half a day". Never "some work" or "a while".
- The first step can be started right away, without a question, and takes under 15 minutes.
- Say which steps depend on which, and which can be done in any order.
- Put details of a step in indented bullets under it, not in a new checklist item.
- Use the fewest steps that still do the work.

**Risks.** What could go wrong, how it would show, and what to do then. Include the step where each risk bites.

**Checks.** How the finished work is verified: each command or test exactly as it is run, and the result to expect.

**Open questions.** What needs an answer, who can give it, and the assumption the plan makes until then. Say which steps change if the assumption is wrong.

## 5. How to write it

- Write for a reader who saw none of this session. Use full sentences, and no names or labels coined during the session without saying what they mean.
- Record what was read or run as fact and what you expect as an expectation, and say which is which.
- Give file paths in full from the repository root. Put file names, paths, commands and code names in backticks.
- Leave out passwords, tokens and keys. Say where a secret lives instead of repeating it.
- Write for a reader with ADHD: someone who skims, loses their place, and acts on the first clear thing they see.
  - Put the most important line first in every section.
  - One idea per bullet, at most about 20 words. Put details in indented bullets under it.
  - Bold the one phrase in a bullet that a skimming reader must not miss, and nothing else.
  - No paragraph longer than three sentences.
  - Plain words. Say what a term means the first time it appears.
- Each checklist item starts with a verb, is one bounded action, and ends with its time estimate in concrete units, such as `(about 20 minutes)`.
- Do not add the date, branch, commit or folder. The command records them.

## 6. Save it and show it

Pipe the plan to the `workdesk` command on standard input, with a quoted heredoc so nothing in it is expanded:

```bash
workdesk save "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" <<'WORKDESK'
# Move sign-in to the gateway

## Goal

...
WORKDESK
```

The command picks the folder and file name. Do not write the file any other way.

When the command rejects the plan, it lists each problem. Fix exactly those and run it again.

When it is saved, the command prints the file and opens its page in the Workdesk app in the browser. When it says the page was not opened, the document is still saved: tell the user that line and carry on.

Then tell the user the file, the goal, the first step and the total estimate, in three or four lines. Ask whether to change anything before the work starts.

## 7. Change a saved plan

When the user asks to change a plan that is already saved, edit its file in place and keep the layout. `workdesk list` prints the files. Then check the file. The check opens its page again:

```bash
workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" "<file>"
```

When the check lists problems, fix exactly those in the file and check again.
