---
name: save
description: Save a handoff of this session so a new session can pick the work up. Use when the user asks to hand off, to wrap up for later, or to save context for another session.
argument-hint: "[focus]"
allowed-tools: Bash("${CLAUDE_PLUGIN_ROOT}/scripts/handoff.sh" *)
---

# Save a handoff

Write a handoff of this session and save it with the handoff script. A new session reads it with none of this conversation and continues the work, so whatever it needs must be on the page.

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

## 2. Write it in this layout

Every handoff follows this layout. The script rejects anything else.

```markdown
# <Short title naming the work>

## Goal

<The user's request in their own words, why it matters, and what done looks like.>

## Current state

<Bullets: whether it builds and the checks pass, what was in flight at the stop, what is uncommitted.>

## Done

<Bullets: each finished item with its evidence, the command and its result, or the words not verified.>

## Next steps

<Numbered list in order. Item 1 names the file, the command and the result to expect. Add if X, then Y for known risks.>

## User instructions and constraints

<Bullets: the user's corrections, preferences and standing rules, quoted word for word.>

## Decisions and dead ends

<Bullets: each choice with its reason and who made it, and each approach dropped with what went wrong.>

## Files, commands and checks

<Bullets: each file touched or read with its role, and each command exactly as run with the result to expect.>

## Open questions

<Bullets: what is blocked on the user, and each assumption made in place of an answer.>
```

Rules the script checks:

- The first line is the title: `# ` and at most 80 characters that name the work, such as `# Fix login redirect loop`.
- The eight sections appear once each, with these exact names, in this order. No other `#` or `##` headings, and no text between the title and `## Goal`.
- No section is empty. A section with nothing to record contains only the line `None.`, not a bullet and with nothing else beside it.
- `## Next steps` is a numbered list that starts with `1.`
- No placeholder in angle brackets is left over.

## 3. What goes in each section

**Goal.** Quote the user's request. Add why it matters if they said so, and what "done" means for this work.

**Current state.** Say where things stand right now, before any history: whether the code builds and the checks pass, what was half-finished when the session stopped, and what the uncommitted changes are. A reader should know from this section alone whether the repository is safe to build on.

**Done.** One bullet per finished item, each with its evidence: the command that showed it works and what the command printed. An item you wrote and did not run is marked "not verified". Leave out anything you cannot point to evidence for, or move it to Next steps.

**Next steps.** Number them in the order to do them. Item 1 must be startable without a question: name the file, the command, and the result to expect. Give every unfinished plan item a place here, so that none is lost and none already done comes back. Where a step has a known risk, add what to do about it: "If the migration fails on the `users` table, restore from `backup.sql` and stop."

**User instructions and constraints.** Quote the user's corrections, preferences and standing rules word for word, with quotation marks. These exist only in the conversation, so this section is the only place the next session can learn them. Keep your own inferences out of it.

**Decisions and dead ends.** For each decision: what was chosen, why, what was rejected, and whether the user or you decided. For each dead end: what was tried, what happened, and why it was dropped. The next session uses this to avoid reopening a settled choice or retrying a failed approach.

**Files, commands and checks.** List the files this session changed or read, each with its role and whether its changes are committed. Give every command exactly as it is run, including how to build, run and test the work, with the result to expect from each.

**Open questions.** List what is blocked on an answer from the user. List separately each assumption you made in place of an answer, so the next session can confirm it.

## 4. How to write it

- Write for a reader who saw none of this session. Use full sentences, and no names or labels that were coined during the session without saying what they mean.
- Record what was observed as fact and what you suspect as a suspicion, and say which is which.
- Take the content from this conversation and the working directory only. When something is unknown, say that it is unknown.
- Give file paths in full from the repository root, and error messages word for word. Put file names, paths, commands and code names in backticks.
- Keep it short by choosing what matters, not by compressing sentences. Leave out what `git log` and the code already record.
- Leave out passwords, tokens and keys. Say where a secret lives instead of repeating it.
- Do not add the date, branch, worktree, commit or folder. The script records them.

## 5. Save it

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

When it is saved, tell the user the path the script printed, and that `/handoff:pickup` in a new session loads it. Then give them the handoff's current state and first next step in two or three lines, so they can see it is right without opening the file.
