# handoff

Hand work off from one Claude Code session to the next. `/handoff:save` writes a handoff in one fixed layout to one fixed place, and `/handoff:pickup` loads it in a new session. A script checks the layout and chooses the location, so every handoff looks the same and is found in the same place.

## Commands

| Command                 | What it does                                                               |
| ----------------------- | -------------------------------------------------------------------------- |
| `/handoff:save [focus]` | Write a handoff of this session and save it, centred on the focus if given |
| `/handoff:pickup`       | Load this project's newest handoff, check it against the repository, go on |
| `/handoff:pickup <id>`  | Load the handoff whose id contains `<id>`                                  |
| `/handoff:pickup list`  | List this project's handoffs, newest first                                 |

## Where handoffs are saved

```
~/.local/share/claude-handoffs/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-slug>.md
```

- `<project>` is the name of the repository's main folder. A worktree files under its repository, not under the worktree's folder. Outside a repository it is the name of the current folder.
- Set `CLAUDE_HANDOFFS_DIR` to keep handoffs somewhere else. `XDG_DATA_HOME` is respected when it is set.
- Handoffs are never written inside a repository.

## Layout

The model writes the title and the seven sections. The script adds the front matter from the repository's state.

```markdown
---
title: "Fix login redirect loop"
project: acme-api
branch: main
commit: 3f9c2ab
uncommitted_changes: true
created: 2026-12-09T14:32:07+0000
cwd: /Users/me/src/acme-api
---

# Fix login redirect loop

## Goal

## Done

## Next steps

## Files and commands

## Decisions and constraints

## Verification

## Open questions
```

## What the script rejects

A handoff that breaks a rule is not saved. The script lists every problem and prints the layout, and the model fixes it and saves again.

- A first line that is not `# <title>`, or a title longer than 80 characters
- A missing, renamed, repeated or extra section, or sections out of order
- Text between the title and `## Goal`, or a second `#` title line
- An empty section: a section with nothing to record must hold the single line `None.`
- `None.` written as a bullet, or beside other content
- `## Next steps` that is not a numbered list starting with `1.`
- A placeholder from the template left in place
- A code fence that is never closed

Headings inside code fences are ignored.

## The script on its own

`scripts/handoff.sh` needs only `bash` and `git`, and can be run by hand:

```
scripts/handoff.sh save < handoff.md
scripts/handoff.sh list
scripts/handoff.sh show [id]
scripts/handoff.sh template
```

## Tests

```
bash tests/handoff.test.sh
```
