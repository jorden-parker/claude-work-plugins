# handoff

Hand work off from one Claude Code session to the next. `/handoff:save` writes a handoff in one fixed layout to one fixed place, and `/handoff:pickup` loads it in a new session. A script checks the layout and chooses the location, so every handoff looks the same and is found in the same place.

## Install

```
/plugin install handoff --marketplace jorden-parker/claude-work-plugins
```

## Commands

| Command                 | What it does                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------- |
| `/handoff:save`         | Write a handoff of this session and save it. No arguments are needed. With the [workdesk](../workdesk/) plugin installed, the saved handoff opens in its web app |
| `/handoff:save <focus>` | The same, centred on the focus                                                      |
| `/handoff:pickup`       | Pick a handoff of this project from a list, check it against the repository, go on |
| `/handoff:pickup <id>`  | Load the handoff whose id contains `<id>`, with no list                             |
| `/handoff:pickup list`  | Print this project's handoffs, newest first                                         |
| `/handoff:pickup doctor` | Print the script's path and version, the worktree, the project name, the handoffs folder, every installed copy and the list: for when the list comes up empty |
| `#handoff:<id>`         | Typed anywhere in a message: attach that handoff as reference, without picking it up |

### The picker

`/handoff:pickup` typed alone opens a list of the project's handoffs when there are two or more: the arrow keys move, Enter picks, the digits 1 to 9 pick a row directly, and Esc cancels. With one handoff it loads that one. The picker needs a Claude Code version that loads hooks modules; where it cannot be shown, `/handoff:pickup` loads the newest handoff. The same hooks module answers `/handoff:pickup doctor` itself, without starting a turn; without it, Claude runs the script and shows its output.

### Referring to a handoff

Write `#handoff:<id>` anywhere in a message, with the id or part of one, to have Claude read that handoff beside the message: `Does #handoff:login-redirect say why we dropped the cookie approach?`. The handoff is reference only: nothing is checked against the repository and none of its next steps are started. Typing `#` or `#handoff:` lists the project's handoffs to complete the id from, above any rows other plugins add for `#`. The typeahead shows five rows at a time: press ↓ for more, or type part of the id to narrow it. A message can name several handoffs. Like the picker, this needs a Claude Code version that loads hooks modules; without one the token stays plain text.

## What a handoff records

`/handoff:save` reads the repository's state, goes back over the whole session, and fills eight sections with what the remaining work needs:

| Section                           | What it holds                                                                                                  |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Goal                              | The user's request in their own words and what done looks like, in two or three sentences                      |
| Current state                     | Whether it builds and the checks pass, what was in flight, what is uncommitted                                 |
| Done                              | Only the finished items a next step builds on or could repeat, each with its check or the words "not verified" |
| Next steps                        | A `- [ ]` checklist; item 1 can be started without a question, later items take one line each                  |
| User instructions and constraints | The user's corrections, preferences and standing rules that still apply, quoted word for word                  |
| Decisions and dead ends           | Each choice the next session could reopen, and each dropped approach it could retry                            |
| Files, commands and checks        | Files a next step opens or changes, and each build, run or test command with the result to expect              |
| Open questions                    | What is blocked on the user, and each assumption made in place of an answer                                    |

A handoff is a briefing for the remaining work, not a record of the session. It leaves out what the next session is given anyway (`CLAUDE.md`, `AGENTS.md`, the code, `git log`), requests that were carried out and leave nothing more to follow, finished work no next step touches, files read only for background, and anything already said in another section. What stays is kept exact: paths, commands, error messages and the user's words are not shortened.

`/handoff:pickup` treats the Done section as claims: it compares the handoff with the repository, reruns the listed checks, reads the handoff back to the user, and then starts on the first next step only.

## Where handoffs are saved

```
~/Documents/Workdesk/Handoffs/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-slug>.md
```

- `<project>` is the name of the repository's main folder. A worktree files under its repository, not under the worktree's folder, and the front matter records which worktree and branch the handoff came from. Outside a repository it is the name of the current folder.
- A bare repository kept in a hidden folder, such as `~/src/acme-api/.bare` with its worktrees beside it, files under the folder that holds it: `acme-api`.
- The folder is outside `~/.claude`, so resetting Claude Code keeps every handoff. The workdesk web app shows them.
- Set `CLAUDE_WORKDESK_DIR` to move the whole Workdesk folder, handoffs included, or `CLAUDE_HANDOFFS_DIR` to move handoffs alone. `CLAUDE_CONFIG_DIR` does not move them, so a session started with its own config folder shares the same handoffs.
- Handoffs are never written inside a repository.
- Versions 0.2.0 to 0.5.0 saved to `~/.claude/handoffs/`, and 0.1.0 to `~/.local/share/claude-handoffs/`. Move their project folders into `~/Documents/Workdesk/Handoffs/` to keep using them; `list` says so when it finds them.

## Layout

The model writes the title and the eight sections. The script adds the front matter from the repository's state.

```markdown
---
title: "Fix login redirect loop"
project: acme-api
branch: main
worktree: acme-api
commit: 3f9c2ab
uncommitted_changes: true
created: 2026-12-09T14:32:07+0000
cwd: /Users/me/src/acme-api
---

# Fix login redirect loop

## Goal

## Current state

## Done

## Next steps

## User instructions and constraints

## Decisions and dead ends

## Files, commands and checks

## Open questions
```

## What the script rejects

A handoff that breaks a rule is not saved. The script lists every problem and prints the layout, and the model fixes it and saves again.

- A first line that is not `# <title>`, or a title longer than 80 characters
- A missing, renamed, repeated or extra section, or sections out of order
- Text between the title and `## Goal`, or a second `#` title line
- An empty section: a section with nothing to record must hold the single line `None.`
- `None.` written as a bullet, or beside other content
- `## Next steps` that is not a checklist, each item written `- [ ] `
- A placeholder from the template left in place
- A code fence that is never closed

Headings inside code fences are ignored.

## The script on its own

`scripts/handoff.sh` needs only `bash` and `git`, and can be run by hand:

```
scripts/handoff.sh state
scripts/handoff.sh save < handoff.md
scripts/handoff.sh list
scripts/handoff.sh show [id]
scripts/handoff.sh template
```

## Tests

```
bash tests/handoff.test.sh
claude plugin test .
```

The first covers the script. The second covers the picker and the `#handoff:` references in `hooks/register.tsx`.
