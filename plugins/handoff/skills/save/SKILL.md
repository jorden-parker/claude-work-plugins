---
name: save
description: Save a handoff of this session so a new session can pick the work up. Use when the user asks to hand off, to wrap up for later, or to save context for another session.
argument-hint: "[focus]"
allowed-tools: Bash("${CLAUDE_PLUGIN_ROOT}/scripts/handoff.sh" *)
---

# Save a handoff

Write a handoff of this session and save it with the handoff script. A new session with none of this conversation reads it to continue the work, so everything it needs must be on the page.

The user's focus, if they gave one: $ARGUMENTS

When there is a focus, write the handoff around it and keep the rest brief.

## Layout

Every handoff follows this layout. The script rejects anything else.

```markdown
# <Short title naming the work>

## Goal

<What the work is meant to achieve and why, in one to three sentences.>

## Done

<Bullets: what is finished, and what is only partly done.>

## Next steps

<Numbered list in the order to do them. Item 1 is the very next action.>

## Files and commands

<Bullets: each file path or command, with a few words on why it matters.>

## Decisions and constraints

<Bullets: choices made and why, approaches ruled out, limits to respect.>

## Verification

<Bullets: each check that was run, its exact command, and its latest result.>

## Open questions

<Bullets: what the user or the next session still has to decide.>
```

Rules the script checks:

- The first line is the title: `# ` and at most 80 characters that name the work, such as `# Fix login redirect loop`.
- The seven sections appear once each, with these exact names, in this order. No other `#` or `##` headings, and no text between the title and `## Goal`.
- No section is empty. A section with nothing to record contains only the line `None.`, not a bullet and with nothing else beside it.
- `## Next steps` is a numbered list that starts with `1.`
- No placeholder in angle brackets is left over.

## What to write

- Take the content from this conversation and the working directory only. Do not guess: when something is unknown, say that it is unknown.
- Write for a reader who has seen none of this session. Give file paths in full from the repository root, commands exactly as they are run, and error messages word for word.
- In `## Done`, separate what was verified from what was only written.
- In `## Decisions and constraints`, include the approaches that were tried and dropped, with the reason, so they are not tried again.
- In `## Verification`, give the latest result of each check, including the failing ones.
- Put file names, paths, commands and code names in backticks.
- Leave out passwords, tokens and keys. Say where a secret lives instead of repeating it.
- Do not add the date, branch, commit or folder. The script records them.

## Save it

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

When it is saved, tell the user the path the script printed, and that `/handoff:pickup` in a new session loads it.
