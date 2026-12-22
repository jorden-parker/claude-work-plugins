---
name: handoff
description: Save a handoff of this session so a new session can pick the work up. Use when the user asks to hand off, to wrap up for later, or to save context for another session.
argument-hint: "[focus]"
allowed-tools: Bash(workdesk *) Bash(git status *) Bash(git log *)
---

# Save a handoff

Write a handoff of this session and save it with the `workdesk` command. A new session reads it with none of this conversation and continues the work, so whatever it needs must be on the page.

A handoff is a briefing for the remaining work, not a record of the session. The next session reads every line before it starts, and a line it does not need costs it attention and can send it after work that is already finished.

No arguments are needed: you work out what to record from this session yourself. Do not ask the user what to include.

The user's focus, if they gave one: $ARGUMENTS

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
- Read the earlier handoff again. Carry over, word for word, each line of its `## User instructions and constraints` that still applies. Carry over each decision, dead end and open question that still applies too.

## 2. Keep only what the remaining work needs

Most of what you collected does not go in. Put each line to this test: without it, would the next session do the remaining work wrong, do finished work again, or have to ask the user something they already answered? If not, leave the line out.

What passes the test is mostly what exists only in this conversation: what the user said, what was found out by trying, and what was left half-finished. Leave out:

- **What the next session is given anyway.** It loads the user's and the project's instruction files (`CLAUDE.md`, `AGENTS.md` and the like) itself, and it can read the code and `git log`. Point to a file or a commit in a few words instead of copying what it says.
- **The story of the session.** The order things happened in, requests that were carried out and leave nothing more to follow, problems that were fixed, and how a finished item was arrived at.
- **Finished work the remaining steps do not touch.**
- **Files that were read for background** and that no next step opens.
- **Slips nobody would repeat**, such as a mistyped command or a tool that failed once and then worked.
- **Anything already said in another section.** Say each fact once, in the section it belongs to, and refer to it from the others: "the first open question", "the build command below". The usual repeats are a question for the user written as a next step and again as an open question, the user's request quoted under Goal and again under User instructions, and a command written out in a step and again in the list of commands.

Cut by leaving things out, never by shortening what stays. A detail the next session needs stays exact and complete: a path, a command, an error message, the user's words, an address, a value that was worked out.

## 3. Save the plan first, when the remaining work needs one

The remaining work needs a plan when any of these is true:

- The session made a plan and steps of it are unfinished: in plan mode, with `/workdesk:plan`, or as a list of steps the user agreed to.
- The remaining work is more than about half a day.
- A next step cannot be started until someone decides how to do it.

When none is true, go to step 4.

Otherwise the plan is a document of its own, and the handoff links to it instead of repeating it. Have exactly one plan for this work:

- **A plan of this work is already saved**, by this session or one before it (`workdesk list plan` prints them). Bring its file up to date: tick each step that is done as `- [x] `, and rewrite the steps that changed. Then check it:

  ```bash
  workdesk check --no-open "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" "<plan file>"
  ```

- **No plan is saved.** Make one now: run `/workdesk:plan` for the remaining work. That is the `workdesk:plan` skill. When it cannot be invoked, read `${CLAUDE_PLUGIN_ROOT}/skills/plan/SKILL.md` and follow it. Write the plan from what this session already knows, and ask the user nothing: the plan records each assumption under its `## Open questions`. When the plan is saved, come back here and carry on.

The plan's reference is `#plan:<id>`, where `<id>` is the name of the plan's file without `.md`, such as `#plan:2026-12-21-112315-move-sign-in-to-the-gateway`.

In the handoff, link the plan and do not copy it:

- Item 1 of `## Next steps` is `- [ ] Continue #plan:<id> at its first unticked step: ` and then that step, with its file, its command and the result to expect.
- Write the reference as plain text, not in backticks. The Workdesk app shows it as a link to the plan, and `/workdesk:pickup` loads the plan with the handoff.
- The plan's other steps stay in the plan. After item 1, `## Next steps` lists only work the plan does not have.
- What the plan says about its approach, risks, checks and open questions is not said again in the handoff.

## 4. Write it in this layout

Every handoff follows this layout. The command rejects anything else.

```markdown
# <Short title naming the work>

## Goal

<The user's request in their own words and what done looks like, in two or three sentences.>

## Current state

<Bullets: whether it builds and the checks pass, what was in flight at the stop, what is uncommitted.>

## Done

<Bullets: only the finished items a next step builds on or could repeat, one line each, with the check that proved it or the words not verified.>

## Next steps

<Checklist in order, each item written - [ ] step. Item 1 names the file, the command and the result to expect. Later items take one line each. Add if X, then Y for known risks.>

## User instructions and constraints

<Bullets: the user's corrections, preferences and standing rules that still apply to the remaining work, quoted word for word.>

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
- `## Next steps` is a checklist: every item is written `- [ ] ` (or `- [x] ` once it is done).
- No placeholder in angle brackets is left over.

## 5. What goes in each section

**Goal.** Quote the user's request and say what "done" means for this work, in two or three sentences. Add why it matters if they said so. What has happened since the request belongs in the other sections.

**Current state.** Start with compact labelled status lines so repository health scans in seconds:

- `- **Checks:** passing / failing / not run` (name the command if failing or partial)
- `- **Tree:** clean / uncommitted changes` (name the branch and modified files)
- `- **In flight:** ...` (what was half-finished when the session stopped)

Then add anything outside the repository that the next steps depend on, such as a server left running or files kept in another folder. A reader should know from this section alone whether the repository is safe to build on.

**Done.** List only the finished items that a next step builds on, or that the next session would do again if it were not told. Give each one line: what now exists, and the check that proved it, or the words "not verified" for an item you wrote and did not run. Name the check and give its command once, under Files, commands and checks. Leave out the request that led to the item and the way it was reached. When no finished item passes the test, write `None.`

**Next steps.** A checklist in the order to do them, one `- [ ] ` line each. Item 1 must be startable without a question: name the file, the command, and the result to expect. Give every unfinished plan item a place here, so that none is lost and none already done comes back, unless step 3 saved the plan: then item 1 links it and its items stay in the plan. Write out only the work that comes next. A later item is one line that names the work and does not say how to do it: the next session plans that item when it reaches it, against the repository as it is then. Items that will be done together can share a line. Add to a later item only a fact that exists nowhere but this conversation, such as a value that was worked out or an answer the user gave. Where a step has a known risk, add what to do about it: "If the migration fails on the `users` table, restore from `backup.sql` and stop."

**User instructions and constraints.** Quote, word for word and with quotation marks, the user's corrections, preferences and standing rules that still apply to the remaining work. These exist only in the conversation, so this section is the only place the next session can learn them. Leave out a request that was carried out and leaves nothing more to follow, and every rule that comes from an instruction file. Keep your own inferences out of it.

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
- [ ] **Update the callback handler** in `src/routes/callback.ts`, then run `npm test` (expect 14 passing)
  - If `SESSION_SECRET` is missing in `.env`, copy it from `.env.example`
- [ ] **Remove the legacy redirect guard** in `src/middleware.ts`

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
- Record what was observed as fact and what you suspect as a suspicion, and say which is which.
- Take the content from this conversation and the working directory only. When something is unknown, say that it is unknown.
- Give file paths in full from the repository root, absolute paths for files outside the repository, and error messages word for word. Put file names, paths, commands and code names in backticks.
- Leave out passwords, tokens and keys. Say where a secret lives instead of repeating it.
- Do not add the date, branch, commit or folder. The command records them.
- Before you save, read the handoff once as the next session would, and remove each line that fails the test in step 2. When it runs past about 800 words, look for the three usual causes: later steps written out in detail, one fact in several sections, and finished work listed for the record. A handoff that is still long after that is long because the remaining work is large, and it stays as it is.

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

The one time to write the file yourself is when the `workdesk` command cannot run at all, because the shell cannot find it or it fails before it checks anything. Then do not stop: write the document to `~/Documents/Workdesk/Handoffs/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-in-lower-case-with-dashes>.md`, where `<project>` is the name of the repository's main folder, and tell the user that it was saved without the layout check, and what the command said.

Then tell the user the file, and that `/workdesk:pickup` in a new session loads it. When the handoff replaces an earlier one, say which, and that the earlier one is kept. When the handoff links a plan, name the plan's file too, and say that pickup loads both. Then give them the handoff's current state and first next step in two or three lines, so they can see it is right without opening the file.

## 8. Change a saved handoff

A saved handoff records the state when it was saved. Only two changes are made in its file:

- a tick, or a subtask under a next step that has work left, as `/workdesk:pickup` makes them
- a correction the user asks for, such as a wrong path or a constraint to add

When work has been done since the handoff was saved and the user asks to update it, do not add steps to it and do not rewrite its sections. Save a new handoff that replaces it: start again at step 1.

For a correction, edit the file in place and keep the layout. `workdesk list handoff` prints the files. Then check the file. The check opens its page again:

```bash
workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" "<file>"
```

When the check lists problems, fix exactly those in the file and check again.
