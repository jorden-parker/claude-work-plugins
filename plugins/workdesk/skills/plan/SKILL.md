---
name: plan
description: Plan a piece of work and lay it out in one fixed format, with the goal, scope, approach, a checklist of steps with time estimates, risks and checks. Use when the user asks to plan work, break work down, scope a task or a project, write a plan document, or add something to a saved plan.
argument-hint: "[the work to plan]"
allowed-tools: Bash(workdesk *)
---

# Plan a piece of work

Plan a piece of work with the user, write the plan in one fixed layout, save it with the `workdesk` command, and open it in the Workdesk app. The plan is read later by the user, and by whoever does the work, with none of this conversation.

The work to plan: $ARGUMENTS

The one time to write the file yourself is when the `workdesk` command cannot run at all, because the shell cannot find it or it fails before it checks anything. Then do not stop: write the document to `~/Documents/Workdesk/Plans/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-in-lower-case-with-dashes>.md`, where `<project>` is the name of the repository's main folder, and tell the user that it was saved without the layout check, and what the command said.

When the user asks to change a saved plan or to add something to it, go to step 7.

When no work is named, plan the work this session has been about. When the session has none either, ask the user what to plan and stop.

When some of the work is already done, tick each finished step as `- [x] `.

## This command only plans

Never do the work in the plan, not even a small part of it. This holds for this reply and for every later message about the plan, until the user starts the work.

- **Feedback changes the plan.** An answer, a correction, an opinion or a new idea goes into the plan, and nowhere else. This is so even when it reads like an order to build: "put it in `invoice.js`" and "add a test for that" say what the plan must hold. Change the saved plan as step 7 says, tell the user what changed, and stop.
- **Approval is not a start.** "Looks good", "yes" and "that makes sense" mean that the plan is right. Say how to start the work, and stop.
- **The user starts the work** by typing `/workdesk:build`. When they ask in words to start, tell them to type it, because it runs on a cheaper model only when they type it. Do the work here only when they say to do it in this session.
- Until then, change no file but the plan. Write no code, no test and no fix, not even to try an idea. Reading and running what is there is fine.

When you are not sure whether a message starts the work, it does not.

## 1. Find out what is true

Before planning, read enough to name real files, commands and constraints:

- the code, documents and tickets the work touches
- how the project is built, run and tested
- what was planned or done before: list this project's saved documents, and read any epic, plan, work log or handoff that is about this work. An epic names the documents and repositories to look at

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

<Checklist in the order to do it: one line per step, written - [ ] 1. step, with what done looks like and a time estimate.>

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
- `## Steps` is a numbered checklist: the steps are written `- [ ] 1. `, `- [ ] 2. ` and so on from the top (or `- [x] 1. ` once done). Subtasks have no number.
- No placeholder in angle brackets is left over.

## 4. What goes in each section

**Goal.** What is wanted, why it matters, and what done looks like: the thing a person could check to say the work is finished.

**Background.** What exists today and each fact or constraint the plan rests on, with where it was read: the file, the command or the person. A reader should be able to check every line.

**Scope.** What is in, and what is deliberately left out. Use `### In scope` and `### Out of scope` when both are present, naming the things a reader would expect to be included and are not.

**Approach.** The chosen way in a few sentences. Then each alternative that was set aside, with the reason. This is what stops the next reader from reopening a settled choice.

**Steps.** The work as a checklist in the order to do it, one numbered `- [ ] 1. ` line per step. Start the section with one line giving the total of the estimates, such as `About 3 hours in all.`, so the reader sees the size before the list.

- Keep each `- [ ] ` line short and scannable, such as `- [ ] 1. **Action** in \`path\` (about 30 minutes)`.
- Each step is one change with one check, about an hour at most. Split anything larger. A step may be done by a smaller model that sees only the step, so it must be clear without the rest of the plan.
- Time estimates use concrete units, such as "about 30 minutes" or "half a day". Never "some work" or "a while".
- The first step can be started right away, without a question, and takes under 15 minutes.
- Put the details in indented `- ` detail bullets underneath, not as `- [ ] ` subtasks:
  - `Read:` the files, and the function or lines in them, that show how to do it.
  - `Test:` the test to write first and what it proves, for a step that changes how code behaves.
  - `Change:` the one change: the names, the signature, an example of input and result, and what to leave alone. Describe it, and never write the code itself.
  - `Done when:` the command to run and the line to expect, or the thing to see. Every step has one.
  - `Depends on:` the numbers of the steps that must be ticked before this one can start, such as `Depends on: steps 1 and 3`.
- Leave out a detail that would only repeat the step's own line.
- **Do the hard thinking now, not in a step.** You have read the code already. Whoever does a hard step later pays to read it again.
  - Make each design choice here, and write it in `## Approach` and in the step's `Change:` line.
  - Find the cause of a bug here, as far as reading and running what is there can show it.
  - Split a change that touches many parts into steps that each follow one written pattern.
- Add `Needs judgement:` to a step only when something is left that cannot be decided until the work is under way, and say what that is. Examples are a cause that shows only once an earlier step is done, or a security or data change whose safety depends on what is found. A step that is only long, or whose choice is already made, does not get it.
- Use the fewest steps that still do the work.
- Put them in the order under "The order of the steps" below.

**Risks.** What could go wrong, how it would show, and what to do then, including the step where each risk bites. When there are two or more risks, use a compact 4-column Markdown table (`Risk | Step | Signal | Mitigation`).

**Checks.** How the finished work is verified: each command or test exactly as it is run, and the result to expect.

**Open questions.** What needs an answer, who can give it, and the assumption the plan makes until then. Split into `### Needs an answer` and `### Assumptions` when both are present, and say which steps change if an assumption is wrong.

Example of the rhythm for `Scope`, `Steps` and `Risks`:

```markdown
## Scope
### In scope
- **Gateway session check** for all `/api/*` routes
### Out of scope
- Login page UI and password reset flow

## Steps
About 1 hour in all.
- [ ] 1. **Add session middleware** in `src/gateway/auth.ts` (about 15 minutes)
  - Read: `checkSession` in `src/routes/session.ts`, which does this today
  - Test: `auth.test.ts` gets a `401` for an expired token and a `200` for a valid one
  - Change: export `requireSession(request, response, next)`; leave `/api/health` open
  - Done when: `npm test -- auth` ends with `0 failed`
- [ ] 2. **Remove old check** in `src/routes/session.ts` (about 45 minutes)
  - Depends on: step 1; done when: `rg checkSession src/` returns no matches

## Risks
| Risk | Step | Signal | Mitigation |
| --- | --- | --- | --- |
| Missing cookie header | Step 1 | `401` on `/api/health` | Exempt health route before middleware |
| Stale route import | Step 2 | TypeScript build fails | Run `npm run typecheck` after removal |
```

## 5. How to write it

- Write for a reader who saw none of this session. Use full sentences, and no names or labels coined during the session without saying what they mean.
- **Never quote the user.** Write what they asked for, corrected or decided as a plain statement or rule, with no quotation marks around their words and no "the user said". Keep every exact value they gave, such as a path, a name, a number or a limit, and every condition and exception.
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

### The order of the steps

The checklist is worked from top to bottom, so it is written in the order to do it.

- **A step that needs other steps says so,** in a `Depends on:` line that gives their numbers, such as `Depends on: steps 1 and 3`. It can start once those are ticked.
- **Put a step below the steps it needs** whenever you can. It may depend on a later step when another order reads better, such as steps grouped by part of the work. Read the list from the top once, and check that every step a step needs is either above it or named in its `Depends on:`.
- What other steps build on comes first: a fix to shared code goes above the code that uses it, and code goes above the tests of it.
- What needs another person, such as a key, an access or an answer, is asked for early. The step that asks goes near the top. The step that uses the answer stays where the work needs it.
- Documentation, then deploying, then telling people come last.

When you add a step that was found later, the place where it was found, and the end of the list, are not its place:

- Put it directly above the first unticked step that needs it. When no step needs it, place it by the rules above.
- Make it a step of its own. It is a subtask only when it is part of finishing that one step.
- Leave ticked steps where they are.
- Then number the steps again from the top, and correct everything that names or counts them: each `Depends on:`, each step number in another section, and the total of the estimates.

The command rejects a step whose `Depends on:` names itself or a step that is not there, and steps that wait for each other.

### Front-end work needs a screenshot

When the work changes something a person sees, such as a page, a component, a design or the data shown on a page, put a screenshot in the document as evidence. Take it without being asked.

- **Background** shows the page as it is now, before the work. When the user gave a picture of the design to match, put it there too.
- **A ticked step** that changed what a person sees has a picture of the result under it, indented by two spaces.
- **Naming a screenshot is not showing it.** A path, a file name or a sentence such as "checked in the browser" is not evidence. Put the picture itself in, as "Screenshots" below shows. The command rejects a document that names a picture file it does not show.
- Open the running app with the browser tool this session has, and save the picture to a file. Start the app the way the project does when it is not running.
- Show the part the work is about, with its data loaded. A loading state, a sign-in page or an error of the tool is not evidence.
- Use a picture this session already took when the page has not changed since.
- When you cannot take one, because the app does not start, a sign-in is needed or there is no browser tool, write a line that starts with `No screenshot:` and says why, in the place the picture would have.

### Names, spelling and grammar

Nothing in a saved document may look untidy. The user often types fast or speaks, so what they gave can hold typing errors and misheard words.

- **Correct the spelling, grammar, punctuation and capital letters** of everything you write down, also of what the user gave you. Keep the meaning and every exact value. Ask about a name only when you cannot tell how it is written.
- **Write the name of a project or an epic in title case,** in titles and in sentences: Checkout Web, Faster Checkout. Write the same name the same way everywhere.
- Write people, products and companies as they write themselves, such as GitHub, iOS or npm.
- Leave a folder, a branch, a path, a command, code and a quoted error message exactly as they are, in backticks: `checkout-web`.
- Make headings and list items of one list alike: the same form, the same capital letters, and a full stop after all of them or after none.
- Read the whole document once more before you save it, and correct what is left.

### Screenshots

Put a screenshot in the document when it shows the reader something they need and words would not, such as a page before and after a change, or an error on screen. Write it in the section it belongs to, on a line of its own:

```markdown
![What the screenshot shows](/full/path/to/screenshot.png)
```

- **It must be a file.** A picture you only saw in the conversation has no path. Take it again with a tool that writes a file.
- `workdesk save` and `workdesk check` copy the file beside the document and change the path to the copy, so the original can be deleted.
- Say between the square brackets what the screenshot shows. A session that reads the document later sees those words before it opens the picture.
- Look at the picture before you add it. Leave it out when it shows a password, a token or someone's personal details.
- To carry over a screenshot from an earlier document of the same kind, keep its line as it is. From another kind, give the full path of the picture.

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

Then tell the user the file, the goal, the first step and the total estimate, in three or four lines. End with the two things the user can do: say what to change in the plan, or start the work by typing `/clear` and then `/workdesk:build`. The plan holds everything the work needs, so clearing the conversation loses nothing and costs less. Then stop.

### Tick each item when it is done

Whoever does the items ticks them, in this session or in a later one. A saved item that is finished and still reads `- [ ]` tells the next reader to do it again.

- When an item is finished and checked, change its `- [ ]` to `- [x]` in the document's file at once: before you start the next one, before you commit, and before you tell the user it is done.
- Finished means its check passed, not that its code is written. When you could not check it, leave it unticked and say so.
- When an item has work left, leave it unticked and write what is left under it as subtasks, one line each, indented by two spaces and written `  - [ ] `.
- **Correct what the document says about where the work stands,** each time you tick an item or write subtasks under one. That is `## Current state` in a handoff and `## Summary` in a work log. A plan has no such section.
  - Make the whole section true as of now, such as whether the checks pass, what is uncommitted, what is in flight. Remove what no longer holds, and do not add a history of what was done.
  - Correct it again when a commit or a later check changes it.
- Your own task list in the session is not the document. Ticking one does not tick the other.
- When a turn did work and ticked nothing, Workdesk sends you back once to look at the items again.

## 7. Change a saved plan

When the user asks to change a plan that is already saved, edit its file in place and keep the layout. `workdesk list` prints the files. A step the user asks to add goes where "The order of the steps" puts it. Then check the file. The check opens its page again:

```bash
workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" "<file>"
```

When the check lists problems, fix exactly those in the file and check again.
