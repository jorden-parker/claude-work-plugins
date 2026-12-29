---
name: handoff
description: Save a session handoff so a new session can pick the work up. Use when asked to hand off, wrap up for later, save context for another session, or update a handoff.
argument-hint: "[focus]"
allowed-tools: Bash(workdesk *) Bash(git status *) Bash(git log *)
---

# Save a handoff

Write a handoff of this session and save it with the `workdesk` command. A new session reads it with none of this conversation and continues the work, so whatever it needs must be on the page.

A handoff is a briefing for the remaining work, not a record of the session. The next session reads every line before it starts, and a line it does not need costs it attention and can send it after work that is already finished.

No arguments are needed: you work out what to record from this session yourself. Do not ask the user what to include.

The user's focus, if they gave one: $ARGUMENTS

When the user asks to change a saved handoff or to add something to it, go to step 8.

When there is a focus, write the handoff around it and keep the rest brief.

## 1. Collect the facts

Read the state of the repository first: the branch, the uncommitted changes and the recent commits. Outside a git repository these fail: carry on without them.

```bash
git status --short --branch
git log --oneline -n 10
```

Then go back over the whole session, from the first message to the last, and note:

- what the user asked for, and every correction, preference and standing rule they gave along the way
- each plan made, and for every item in it whether it is done, in progress or not started
- each tool result that proves something works, and each one that shows it does not
- each choice made and its reason, and each approach that was tried and dropped
- what was being worked on at the moment the session stopped

Where your memory of the session and that output disagree, the output is right.

Note also whether this session carried on from a saved handoff: it picked one up with `/workdesk:pickup`, or it saved one itself. If it did, the handoff you write now replaces that one, and step 7 saves it that way. There is one current handoff for a piece of work.

- Note the earlier handoff's id, which is the name of its file without `.md`.
- Write the new handoff whole, from the state as it is now. Do not copy the earlier one and add to it. A next step that is finished leaves `## Next steps`. Work that came up since takes its place among the next steps, in the order to do it.
- Read the earlier handoff again. Carry over each line of its `## User instructions and constraints` that still applies, with its full meaning. Write a line that quotes the user as a plain rule. Carry over each decision, dead end and open question that still applies too.

## 2. Keep only what the remaining work needs

Most of what you collected does not go in. Put each line to this test: without it, would the next session do the remaining work wrong, do finished work again, or have to ask the user something they already answered? If not, leave the line out.

What passes the test is mostly what exists only in this conversation: what the user said, what was found out by trying, and what was left half-finished. Leave out:

- **What the next session is given anyway.** It loads the user's and the project's instruction files (`CLAUDE.md`, `AGENTS.md` and the like) itself, and it can read the code and `git log`. Point to a file, a commit, or a saved codebase doc (`#doc:<id>`) in a few words instead of copying what it says or re-explaining architecture already documented there.
- **The story of the session.** The order things happened in, requests that were carried out and leave nothing more to follow, problems that were fixed, and how a finished item was arrived at.
- **Finished work the remaining steps do not touch**, except work that changed what a person sees and work the user wants evidence of. Those stay under Done, with the evidence.
- **Files that were read for background** and that no next step opens.
- **Slips nobody would repeat**, such as a mistyped command or a tool that failed once and then worked.
- **Anything already said in another section.** Say each fact once, in the section it belongs to, and refer to it from the others: "the first open question", "the build command below". The usual repeats are a question for the user written as a next step and again as an open question, the user's request written under Goal and again under User instructions, and a command written out in a step and again in the list of commands.

Cut by leaving things out, never by shortening what stays. A detail the next session needs stays exact and complete: a path, a command, an error message, a condition the user set, an address, a value that was worked out.

## 3. Link the plan, when one is saved

Each command has one job. `/workdesk:plan` decides the steps of the work, `/workdesk:build` does them, and a handoff records where the work stopped. So a handoff names the plan in one line and holds nothing of it. Never make a plan here, and never offer one.

Look for a saved plan of this work, from this session or an earlier one:

```bash
workdesk list plan
```

When the command answers `list takes one of`, no plan has been saved.

**A plan of this work is saved.** Tick what is done in its file, and link it:

- Tick each finished step as `- [x] `. Write what is left of a step that was started under it as `  - [ ] ` subtasks. Never add, reword, reorder or remove a plan's step here.
- When the work showed that a step no longer holds, write which step and why under `## Open questions`, and that `/workdesk:plan` changes it.
- Check the plan's file:

  ```bash
  workdesk check --no-open "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" "<plan file>"
  ```

- Item 1 of `## Next steps` is `- [ ] 1. Continue #plan:<id> by typing /workdesk:build`, and nothing more. `<id>` is the name of the plan's file without `.md`, such as `#plan:2026-12-21-112315-move-sign-in-to-the-gateway`.
- Write the reference as plain text, not in backticks. The Workdesk app shows it as a link to the plan.
- The plan's other steps stay in the plan. After item 1, `## Next steps` lists only work the plan does not have.
- What the plan says about its approach, risks, checks and open questions is not said again in the handoff.

**No plan of this work is saved.** Write the unfinished work in `## Next steps` yourself. When the session made a plan it did not save, in plan mode or as a list of steps the user agreed to, every unfinished step of it goes there, so that none is lost. What was decided about how to do a step goes under it in indented `- ` bullets, because it exists nowhere else.

## 4. Write it in this layout

Every handoff follows this layout. The command rejects anything else.

```markdown
# <Short title naming the work>

## Goal

<What the user asked for and what done looks like, in two or three sentences.>

## Current state

<Bullets: whether it builds and the checks pass, what was in flight at the stop, what is uncommitted.>

## Done

<Bullets: only the finished items a next step builds on or could repeat, one line each, with the check that proved it or the words not verified.>

## Next steps

<Checklist in order, each item written - [ ] 1. step. Item 1 names the file, the command and the result to expect. Later items take one line each. Add if X, then Y for known risks.>

## User instructions and constraints

<Bullets: the user's corrections, preferences and standing rules that still apply to the remaining work, each written as a plain rule.>

## Decisions and dead ends

<Bullets: each choice the next session could reopen, with its reason and who made it, and each dropped approach it could retry, with what went wrong.>

## Files, commands and checks

<Bullets: each file a next step opens or changes with its role, and each command that builds, runs or tests the work, exactly as run, with the result to expect.>

## Open questions

<Bullets: what is blocked on the user, and each assumption made in place of an answer.>
```

Rules the command checks:

- The first line is the title: `# ` and at most 100 characters that name the work, such as `# Fix login redirect loop`.
- The eight sections appear once each, with these exact names, in this order. No other `#` or `##` headings, and no text between the title and `## Goal`.
- No section is empty. A section with nothing to record contains only the line `None.`, not a bullet and with nothing else beside it.
- `## Next steps` is a numbered checklist: the items are written `- [ ] 1. `, `- [ ] 2. ` and so on from the top (or `- [x] 1. ` once done). Subtasks have no number.
- No placeholder in angle brackets is left over.

## 5. What goes in each section

**Goal.** Say what the user asked for and what "done" means for this work, in two or three sentences. Add why it matters if they said so. What has happened since the request belongs in the other sections.

**Current state.** Start with compact labelled status lines so repository health scans in seconds:

- `- **Checks:** passing / failing / not run` (name the command if failing or partial)
- `- **Tree:** clean / uncommitted changes` (name the branch and modified files)
- `- **In flight:** ...` (what was half-finished when the session stopped)

Then add anything outside the repository that the next steps depend on, such as a server left running or files kept in another folder. A reader should know from this section alone whether the repository is safe to build on.

**Done.** List only the finished items that a next step builds on, or that the next session would do again if it were not told. Give each one line: what now exists, and the check that proved it, or the words "not verified" for an item you wrote and did not run. Name the check and give its command once, under Files, commands and checks. Leave out the request that led to the item and the way it was reached. A finished item that changed what a person sees is always listed, with its picture on the line under it: see "Front-end work needs a screenshot" below. When there is no such item and no finished item passes the test, write `None.`

**Next steps.** A checklist, one numbered `- [ ] 1. ` line each, in the order under "The order of the steps" below. Item 1 must be startable without a question: name the file, the command, and the result to expect. When step 3 found a saved plan, item 1 only names the plan. Give every unfinished plan item a place here, so that none is lost and none already done comes back, unless step 3 found a saved plan: then item 1 links it and its items stay in the plan. Write out only the work that comes next. A later item is one line that names the work and does not say how to do it: the next session plans that item when it reaches it, against the repository as it is then. Items that will be done together can share a line. Add to a later item only a fact that exists nowhere but this conversation, such as a value that was worked out or an answer the user gave. Where a step has a known risk, add what to do about it: "If the migration fails on the `users` table, restore from `backup.sql` and stop."

**User instructions and constraints.** The user's corrections, preferences and standing rules that still apply to the remaining work, each written as a plain rule, such as `Keep the login page as it is.` These exist only in the conversation, so this section is the only place the next session can learn them. Leave out a request that was carried out and leaves nothing more to follow, and every rule that comes from an instruction file. Keep your own inferences out of it.

**Decisions and dead ends.** Record a decision only when the next session could reopen it, and a dead end only when the next session could try it again. For a decision, give one line: what was chosen, why, and whether the user or you decided. For a dead end: what was tried and what went wrong.

**Files, commands and checks.** When both files and commands are present, split them into `### Files` and `### Commands and checks`. Under `### Files`, use a compact Markdown table (`File | Role | Status`) listing each file a next step opens or changes, its role in a few words, and whether its changes are committed. Under `### Commands and checks`, use fenced commands or crisp bullets giving the exact command as run and the result to expect. A command that only one step uses is written in that step and not again here.

**Open questions.** List what is blocked on an answer from the user and each assumption you made in place of an answer. When both are present, split them into `### Blocked on you` and `### Assumptions` so blockers stand out from working assumptions. A question for the user is written here; a next step that depends on it refers to it and does not ask it again.

Example of the rhythm for `Current state`, `Next steps` and `Files, commands and checks`:

```markdown
## Current state
- **Checks:** **2 tests failing** in `tests/auth.test.mjs`
- **Tree:** 2 modified files, uncommitted on `fix/login-loop`
- **In flight:** Session check moved to `src/auth.ts`; callback not updated yet

## Next steps
- [ ] 1. **Update the callback handler** in `src/routes/callback.ts`, then run `npm test` (expect 14 passing)
  - If `SESSION_SECRET` is missing in `.env`, copy it from `.env.example`
- [ ] 2. **Remove the legacy redirect guard** in `src/middleware.ts`

## Files, commands and checks
### Files
| File | Role | Status |
| --- | --- | --- |
| `src/auth.ts` | Shared session helper | Modified, uncommitted |
| `src/routes/callback.ts` | OAuth callback handler | Next to edit |
### Commands and checks
- `npm test` — full test suite (expect 14 passing after step 1)
```

## 6. How to write it

- Write for a reader who saw none of this session. Use full sentences, and no names or labels that were coined during the session without saying what they mean.
- Write for a reader with ADHD: someone who skims, loses their place, and acts on the first clear thing they see.
  - Put the most important line first in every section.
  - One idea per bullet, at most about 20 words. Put details in indented `- ` bullets under it.
  - Bold only the one phrase in a bullet that a skimming reader must not miss, and nothing else.
  - No paragraph longer than three sentences.
  - Plain words. Say what a term means the first time it appears.
- **Never quote the user.** Write what they asked for, corrected or decided as a plain statement or rule, with no quotation marks around their words and no "the user said". Keep every exact value they gave, such as a path, a name, a number or a limit, and every condition and exception.
- Record what was observed as fact and what you suspect as a suspicion, and say which is which.
- Take the content from this conversation and the working directory only. When something is unknown, say that it is unknown.
- Give file paths in full from the repository root, absolute paths for files outside the repository, and error messages word for word. Put file names, paths, commands and code names in backticks.
- Leave out passwords, tokens and keys. Say where a secret lives instead of repeating it.
- Do not add the date, branch, commit or folder. The command records them.
- Before you save, read the handoff once as the next session would, and remove each line that fails the test in step 2. When it runs past about 800 words, look for the three usual causes: later steps written out in detail, one fact in several sections, and finished work listed for the record. A handoff that is still long after that is long because the remaining work is large, and it stays as it is.

### The order of the steps

The checklist is worked from top to bottom, so it is written in the order to do it.

- **A step that needs other steps says so,** in a `Depends on:` line that gives their numbers, such as `Depends on: steps 1 and 3`. It can start once those are ticked.
- **Every step goes below the steps it needs.** Read the list from the top once, and check that each step can be done when only the steps above it are finished.
- What other steps build on comes first: a fix to shared code goes above the code that uses it, and code goes above the tests of it.
- What needs another person, such as a key, an access or an answer, is asked for early. The step that asks goes near the top. The step that uses the answer stays where the work needs it.
- Documentation, then deploying, then telling people come last.

When you add a step that was found later, the place where it was found, and the end of the list, are not its place:

- Put it directly above the first unticked step that needs it. When no step needs it, place it by the rules above.
- Make it a step of its own. It is a subtask only when it is part of finishing that one step.
- Leave every other step where it is and as it is written. Move one only when the new step makes its place wrong, and never move a ticked one.
- Then number the steps again from the top, and correct everything that names or counts them: each `Depends on:`, each step number in another section, and any total of the estimates.

The command rejects a step whose `Depends on:` names itself, a step that is not there, or an unticked step further down.

### Front-end work needs a screenshot

When the work changes something a person sees, such as a page, a component, a design or the data shown on a page, put a screenshot in the document as evidence. Take it without being asked.

- **Current state** shows the page as it is at the stop.
- **Done** shows the result of each finished item listed there that changed what a person sees. When that is the same picture, show it once.
- **Naming a screenshot is not showing it.** A path, a file name or a sentence such as "checked in the browser" is not evidence. Put the picture itself in, as "Screenshots" below shows. The command rejects a document that names a picture file it does not show.
- For local loopback apps (`localhost`, `127.0.0.1`, `[::1]`), always use `workdesk browser verify <url> --screenshot` (or `workdesk browser start`, `open`, `snapshot`, `click`/`fill`, `screenshot`, `export-check`, and `stop` for interactive flows) and save the picture to a file. Do not use external browser skills or tools for local loopback apps; fall back to another browser tool only for non-loopback URLs or if `workdesk browser` cannot run. Start the app the way the project does when it is not running.
- Show the part the work is about, with its data loaded. A loading state, a sign-in page or an error of the tool is not evidence.
- Use a picture this session already took when the page has not changed since.
- When you cannot take one, because the app does not start, a sign-in is needed or there is no browser tool, write a line that starts with `No screenshot:` and says why, in the place the picture would have.

### Where the document belongs

A document belongs to one epic or tool, or to none. Without `--for` it belongs to none, and stays with its repository.

- **Add `--for "#epic:<id>"` or `--for "#tool:<id>"` after `workdesk save`** when one of these is true:
  - the user named that epic or tool for this work
  - the work continues a document that belongs to it, such as a plan. `workdesk show` prints that as `Belongs to:`
  - this session loaded that epic or tool, and the work serves its goal
- **A repository is only a hint.** An epic can list this repository while the work has nothing to do with it. Never use `--for` for that reason alone.
- With `--replaces`, the new document belongs where the earlier one did. Leave `--for` out, unless that was wrong.
- Ask only when two epics or tools really fit. Otherwise decide, and tell the user where it went and why, in one line.
- When `save` says that the document names one that belongs to an epic or a tool, run the command it prints if this is the same work. `workdesk assign <kind> <id> none` takes a document out again.

### Names, spelling and grammar

Nothing in a saved document may look untidy. The user often types fast or speaks, so what they gave can hold typing errors and misheard words.

- **Correct the spelling, grammar, punctuation and capital letters** of everything you write down, also of what the user gave you. Keep the meaning and every exact value. Ask about a name only when you cannot tell how it is written.
- **Write the name of an epic in title case,** in titles and in sentences: Faster Checkout. Write the same name the same way everywhere.
- **Keep project and repository names exactly as written, in backticks,** in titles and in sentences: `checkout-web`. Never capitalise or title-case them.
- Write products and companies as they write themselves, such as GitHub, iOS or npm.
- **Leave out the name of every person,** and their email address and user name. Write what they do instead, such as the designer, a reviewer or the payments team. This also holds where a section asks who someone is, and for what the user gave you, except in sections whose layout keeps names (a draft's Text, and a ticket's Owners, Requester and Followers).
- Leave a folder, a branch, a path, a command, code and a quoted error message exactly as they are, in backticks: `src/checkout`, `feat/retry`.
- Make headings and list items of one list alike: the same form, the same capital letters, and a full stop after all of them or after none.
- Read the whole document once more before you save it, and correct what is left.

### Screenshots

Put a screenshot in the document when it shows the reader something they need and words would not, such as a page before and after a change, or an error on screen. Write it in the section it belongs to, on a line of its own:

```markdown
![What the screenshot shows](/full/path/to/screenshot.png)
```

- **It must be a file.** A picture you only saw in the conversation has no path. Take it again with a tool that writes a file.
- `workdesk save` and `workdesk check` copy the file beside the document and change the path to the copy, so the original can be deleted.
- **Any other document the text names,** such as a PDF in the Downloads folder, is copied into Workdesk too, and its path changed to the copy. Write its full path in backticks. A file that a repository keeps stays where it is.
- Say between the square brackets what the screenshot shows. A session that reads the document later sees those words before it opens the picture.
- Look at the picture before you add it. Leave it out when it shows a password, a token or someone's personal details.
- To carry over a screenshot from an earlier document of the same kind, keep its line as it is. From another kind, give the full path of the picture.

## 7. Save it and show it

Pipe the handoff to the `workdesk` command on standard input, with a quoted heredoc so nothing in it is expanded:

```bash
workdesk save "${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" <<'WORKDESK'
# Fix login redirect loop

## Goal

...
WORKDESK
```

The command picks the folder and file name. Do not write the file any other way.

When step 1 found an earlier handoff that this one replaces, name it with `--replaces`:

```bash
workdesk save --replaces <id> "${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" <<'WORKDESK'
# Fix login redirect loop

## Goal

...
WORKDESK
```

- The earlier handoff is not changed and not deleted. It is kept as an earlier version.
- It leaves `workdesk list` and the picker, so `/workdesk:pickup` offers the new one only.
- The new handoff's page in the Workdesk app lists it under Earlier versions, `workdesk list handoff --history` prints it, and `workdesk show handoff <id>` still loads it.
- When you are not sure that the earlier handoff is about the same work, save without `--replaces`.

When the command rejects the handoff, it lists each problem. Fix exactly those and run it again.

When it is saved, the command prints the file and opens its page in the Workdesk app in the browser. When it says the page was not opened, the document is still saved: tell the user that line and carry on.

The one time to write the file yourself is when the `workdesk` command cannot run at all, because the shell cannot find it or it fails before it checks anything. Then do not stop: write the document to `~/Documents/Workdesk/Projects/<project>/Handoffs/<YYYY-MM-DD>-<HHMMSS>-<title-in-lower-case-with-dashes>.md`, where `<project>` is the name of the repository's main folder, and tell the user that it was saved without the layout check, and what the command said.

Then tell the user the file, and that `/workdesk:pickup` in a new session loads it. When the handoff replaces an earlier one, say which, and that the earlier one is kept. When the handoff links a plan, say that `/workdesk:build` carries the plan on. Then give them the handoff's current state and first next step in two or three lines, so they can see it is right without opening the file.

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

## 8. Change a saved handoff

Only these changes are made in the file of a saved handoff:

- a tick, or a subtask under a next step that has work left, as `/workdesk:pickup` makes them
- its `## Current state`, corrected with each of those so that it never contradicts the ticks
- a picture of the result under a next step that was ticked, as `/workdesk:pickup` adds it
- a correction the user asks for, such as a wrong path or a constraint to add

When work has been done since the handoff was saved and the user asks to update it, do not add steps to it and do not rewrite its other sections. Save a new handoff that replaces it: start again at step 1.

When the user asks to add something to a handoff, such as a problem that was found, add it as a step, in the place "The order of the steps" gives it:

- When the handoff links a plan and the new step is part of that work, it belongs in the plan: add it with `/workdesk:plan`, and leave the handoff as it is.
- Otherwise save a new handoff that replaces this one: start again at step 1. Carry over what still applies, with the new step in its place. Do this even when nothing else has changed.

When the user asks for evidence that work is done, or for the handoff to be updated with it, save a new handoff that replaces this one: start again at step 1.

- List every item the evidence is for under `## Done`, even when no next step builds on it.
- For what a person sees, the evidence is the picture itself, under its item. Take one now for each item that has none.
- For anything else, the evidence is the command that was run and the result it printed.

For a correction, edit the file in place and keep the layout. `workdesk list handoff` prints the files. Then check the file. The check opens its page again:

```bash
workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" "<file>"
```

When the check lists problems, fix exactly those in the file and check again.
