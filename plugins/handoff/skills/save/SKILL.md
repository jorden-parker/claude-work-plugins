---
name: save
description: Save a handoff of this session so a new session can pick the work up. Use when the user asks to hand off, to wrap up for later, or to save context for another session.
argument-hint: "[focus]"
allowed-tools: Bash("${CLAUDE_PLUGIN_ROOT}/scripts/handoff.sh" *), Bash(workdesk open *)
---

# Save a handoff

Write a handoff of this session and save it with the handoff script. A new session reads it with none of this conversation and continues the work, so whatever it needs must be on the page.

A handoff is a briefing for the remaining work, not a record of the session. The next session reads every line before it starts, and a line it does not need costs it attention and can send it after work that is already finished.

No arguments are needed: you work out what to record from this session yourself. Do not ask the user what to include.

The user's focus, if they gave one: $ARGUMENTS

When there is a focus, write the handoff around it and keep the rest brief.

## 1. Collect the facts

Run the script's `state` command first. It prints the branch, the worktree, the recent commits and the uncommitted changes:

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/handoff.sh" state
```

Then go back over the whole session, from the first message to the last, and note:

- what the user asked for, and every correction, preference and standing rule they gave along the way
- each plan made, and for every item in it whether it is done, in progress or not started
- each tool result that proves something works, and each one that shows it does not
- each choice made and its reason, and each approach that was tried and dropped
- what was being worked on at the moment the session stopped

Where your memory of the session and the `state` output disagree, the `state` output is right.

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

## 3. Write it in this layout

Every handoff follows this layout. The script rejects anything else.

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

Rules the script checks:

- The first line is the title: `# ` and at most 80 characters that name the work, such as `# Fix login redirect loop`.
- The eight sections appear once each, with these exact names, in this order. No other `#` or `##` headings, and no text between the title and `## Goal`.
- No section is empty. A section with nothing to record contains only the line `None.`, not a bullet and with nothing else beside it.
- `## Next steps` is a checklist: every item is written `- [ ] ` (or `- [x] ` once it is done).
- No placeholder in angle brackets is left over.

## 4. What goes in each section

**Goal.** Quote the user's request and say what "done" means for this work, in two or three sentences. Add why it matters if they said so. What has happened since the request belongs in the other sections.

**Current state.** Say where things stand right now: whether the code builds and the checks pass, what was half-finished when the session stopped, and what the uncommitted changes are. Include anything outside the repository that the next steps depend on, such as a server left running or files kept in another folder. A reader should know from this section alone whether the repository is safe to build on.

**Done.** List only the finished items that a next step builds on, or that the next session would do again if it were not told. Give each one line: what now exists, and the check that proved it, or the words "not verified" for an item you wrote and did not run. Name the check and give its command once, under Files, commands and checks. Leave out the request that led to the item and the way it was reached. When no finished item passes the test, write `None.`

**Next steps.** A checklist in the order to do them, one `- [ ] ` line each. Item 1 must be startable without a question: name the file, the command, and the result to expect. Give every unfinished plan item a place here, so that none is lost and none already done comes back. Write out only the work that comes next. A later item is one line that names the work and does not say how to do it: the next session plans that item when it reaches it, against the repository as it is then. Items that will be done together can share a line. Add to a later item only a fact that exists nowhere but this conversation, such as a value that was worked out or an answer the user gave. Where a step has a known risk, add what to do about it: "If the migration fails on the `users` table, restore from `backup.sql` and stop."

**User instructions and constraints.** Quote, word for word and with quotation marks, the user's corrections, preferences and standing rules that still apply to the remaining work. These exist only in the conversation, so this section is the only place the next session can learn them. Leave out a request that was carried out and leaves nothing more to follow, and every rule that comes from an instruction file. Keep your own inferences out of it.

**Decisions and dead ends.** Record a decision only when the next session could reopen it, and a dead end only when the next session could try it again. For a decision, give one line: what was chosen, why, and whether the user or you decided. For a dead end: what was tried and what went wrong.

**Files, commands and checks.** List the files a next step opens or changes, each with its role in a few words and whether its changes are committed. Give each command that builds, runs or tests the work, exactly as it is run, with the result to expect. A command that only one step uses is written in that step and not again here. When several files share a folder, name the folder once and list the files under it.

**Open questions.** List what is blocked on an answer from the user. List separately each assumption you made in place of an answer, so the next session can confirm it. A question for the user is written here; a next step that depends on it refers to it and does not ask it again.

## 5. How to write it

- Write for a reader who saw none of this session. Use full sentences, and no names or labels that were coined during the session without saying what they mean.
- Record what was observed as fact and what you suspect as a suspicion, and say which is which.
- Take the content from this conversation and the working directory only. When something is unknown, say that it is unknown.
- Give file paths in full from the repository root, absolute paths for files outside the repository, and error messages word for word. Put file names, paths, commands and code names in backticks.
- Leave out passwords, tokens and keys. Say where a secret lives instead of repeating it.
- Do not add the date, branch, worktree, commit or folder. The script records them.
- Before you save, read the handoff once as the next session would, and remove each line that fails the test in step 2. When it runs past about 800 words, look for the three usual causes: later steps written out in detail, one fact in several sections, and finished work listed for the record. A handoff that is still long after that is long because the remaining work is large, and it stays as it is.

## 6. Save it

Pipe the handoff to the script on standard input, with a quoted heredoc so nothing in it is expanded:

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/handoff.sh" save <<'HANDOFF'
# Fix login redirect loop

## Goal

...
HANDOFF
```

The script picks the folder and file name. Do not write the file any other way.

When the script rejects the handoff, it lists each problem. Fix exactly those and run it again.

When it is saved, open it in the Workdesk app in the browser, passing the path the script printed:

```bash
workdesk open "<path>"
```

The `workdesk` command comes with the workdesk plugin. When the shell cannot find the command, skip this step and do not mention it.

Then tell the user the path, and that `/handoff:pickup` in a new session loads it. Then give them the handoff's current state and first next step in two or three lines, so they can see it is right without opening the file.
