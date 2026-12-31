---
name: log
description: Write a work log of this session with evidence and remaining work. Use when asked for a work log, summary, or status update.
argument-hint: "[focus]"
allowed-tools: Bash(workdesk *) Bash(git status *) Bash(git log *)
---

# Write a work log

Write a work log of this session, save it with the `workdesk` command, and open it in the Workdesk app. The reader is the user, or a colleague of theirs, some days from now: someone who wants to know what was done, how they can tell, and what is left, without reading this conversation.

No arguments are needed: you work out what to record from this session yourself. Do not ask the user what to include.

The one time to write the file yourself is when the `workdesk` command cannot run at all, because the shell cannot find it or it fails before it checks anything. Then do not stop: write the document to `~/Documents/Workdesk/Projects/<project>/Work Logs/<YYYY-MM-DD>-<HHMMSS>-<title-in-lower-case-with-dashes>.md`, where `<project>` is the name of the repository's main folder, and tell the user that it was saved without the layout check, and what the command said.

The user's focus, if they gave one: $ARGUMENTS

When there is a focus, write the log around it and keep the rest brief.

## 1. Collect the facts

Run `git status --short` and `git log --oneline -n 15` to see what is committed and what is not. Then go back over the whole session, from the first message to the last, and note:

- what the user asked for
- each piece of work that was finished, and the tool result that shows it works
- each piece that was started and not finished, and each one agreed on and not started
- each choice made and its reason
- what the work is waiting on

Where your memory of the session and git disagree, git is right.

## 2. Write it in this layout

Every work log follows this layout. The command rejects anything else.

```markdown
# <Short title naming the work>

## Summary

<Two to four sentences: what was asked for, what came of it, and where it stands now.>

## Done

<Bullets: each finished item with its evidence (the commit, the pull request, or the command and its result), or the words not verified.>

## To do

<Checklist in the order to do it: one line per piece of work, written - [ ] 1. task, ending with what done looks like and a time estimate.>

## Decisions

<Bullets: each choice with its reason and who made it.>

## Blockers and open questions

<Bullets: what the work waits on, and who can unblock it.>

## References

<Bullets: the commits, pull requests, tickets, files and links a reader may want to open.>
```

Rules the command checks:

- The first line is the title: `# ` and at most 100 characters that name the work, such as `# Fixed the reset email queue`.
- The six sections appear once each, with these exact names, in this order. No other `#` or `##` headings, and no text between the title and `## Summary`. Use `###` for a heading inside a section.
- No section is empty. A section with nothing to record contains only the line `None.`, not a bullet and with nothing else beside it.
- `## To do` is a numbered checklist: the items are written `- [ ] 1. `, `- [ ] 2. ` and so on from the top (or `- [x] 1. ` once done). Subtasks have no number.
- No placeholder in angle brackets is left over.

## 3. What goes in each section

**Summary.** Start with the state in bold: **Finished**, **In progress** or **Blocked**. Then say what was asked for and what came of it. A reader who stops after the first line should know whether the work is finished.

**Done.** One bullet per finished item, each with its evidence: the commit, the pull request, or the command that showed it works and what the command printed. An item you wrote and did not run is marked "not verified". Leave out anything you cannot point to evidence for, or move it to To do.

**To do.** A checklist of the work that remains, in the order to do it, one concise numbered `- [ ] 1. ` line per piece of work (the action and its time estimate). Put what done looks like and any details in indented `- ` bullets underneath, not nested checkboxes. The first item is the thing to pick up next: make it small enough to start right away, under 15 minutes. Split anything bigger than half a day.

**Decisions.** For each decision: what was chosen, why, what was rejected, and whether the user or you decided.

**Blockers and open questions.** What the work is waiting on, and who can unblock it. Split into `### Waiting on you` and `### Waiting on others` when both exist.

**References.** The commits, pull requests, tickets, files and links a reader may want to open. Write each URL in full. Give file paths from the repository root.

## 4. How to write it

- Write for a reader who saw none of this session. Use full sentences, and no names or labels that were coined during the session without saying what they mean.
- Record what was observed as fact and what you suspect as a suspicion, and say which is which.
- Take the content from this conversation and the working directory only. When something is unknown, say that it is unknown.
- Put file names, paths, commands and code names in backticks, and error messages word for word.
- Keep it short by choosing what matters, not by compressing sentences.
- Write for a reader with ADHD: someone who skims, loses their place, and acts on the first clear thing they see.
  - Put the most important line first in every section.
  - One idea per bullet, at most about 20 words. Put details in indented bullets under it.
  - Bold the one phrase in a bullet that a skimming reader must not miss, and nothing else.
  - No paragraph longer than three sentences.
  - Plain words. Say what a term means the first time it appears.
- Each checklist item starts with a verb, is one bounded action, and ends with its time estimate in concrete units, such as `(about 20 minutes)`.
- Leave out passwords, tokens and keys. Say where a secret lives instead of repeating it.
- Do not add the date, branch, commit or folder. The command records them.

### Where the document belongs

Without `--for`, a document belongs to no epic or tool and stays with its repository.

- Add `--for "#epic:<id>"` or `--for "#tool:<id>"` to `workdesk save` when the user named it, work continues a doc with `Belongs to:`, or this session loaded it for its goal.
- **A repository is only a hint** — never use `--for` for that alone.
- `--replaces` keeps the earlier owner; omit `--for` unless wrong.
- Ask only if two fit; else decide and explain in one line. Run `save`'s printed `workdesk assign` if the work matches; `workdesk assign <kind> <id> none` clears it.

### Names, spelling and grammar

- Fix spelling, grammar, punctuation, and caps in all text (keeping meaning and exact values). Ask only if a name is unclear.
- **Write epic names in title case** (Faster Checkout).
- **Keep project/repo names exact in backticks in titles and body** (`checkout-web`) — never capitalise or title-case them. Write products as styled (GitHub, iOS, npm).
- **Leave out the name of every person,** email, and username; use roles instead (except a draft's Text and a ticket's Owners, Requester, Followers).
- Keep paths, branches, commands, code, and quoted errors exact in backticks (`src/checkout`).
- Keep sibling headings and list items parallel (form, caps, full stops). Proofread before saving.

### Screenshots

Put a needed screenshot on its own line in its section:

```markdown
![What the screenshot shows](/full/path/to/screenshot.png)
```

- Must be a file (retake chat-only images); `workdesk save`/`check` copies it beside the doc and rewrites the path.
- **Any other document the text names,** e.g. a Downloads PDF, is copied into Workdesk too (put its full path in backticks; repo files stay put).
- Describe what it shows in brackets. Omit secrets or personal details.
- Carry over same-kind shots verbatim; use the full path from another kind.

## 5. Save it and show it

Pipe the work log to the `workdesk` command on standard input, with a quoted heredoc so nothing in it is expanded:

```bash
workdesk save "${CLAUDE_PLUGIN_ROOT}/layouts/log.json" <<'WORKDESK'
# Fixed the reset email queue

## Summary

...
WORKDESK
```

The command picks the folder and file name. Do not write the file any other way.

When the command rejects the work log, it lists each problem. Fix exactly those and run it again.

When it is saved, the command prints the file and opens its page in the Workdesk app in the browser. When it says the page was not opened, the document is still saved: tell the user that line and carry on.

Then tell the user the file, the state, and the first item still to do, in two or three lines.

### Tick each item when it is done

- Change `- [ ]` to `- [x]` in the document as soon as its check passes — before you start the next one, commit, or report done. If unchecked, leave `- [ ]` and note why.
- For partial work, leave `- [ ]` and list remaining subtasks indented two spaces with `  - [ ] `.
- **Keep status matching the ticks** each time you tick an item or add subtasks: update `## Current state` in a handoff and `## Summary` in a work log (plans have none) to reflect current checks, uncommitted work, and in-flight state—no history. Update again after commits or later checks.
- Your session task list is separate. Workdesk sends you back once if a turn did work without ticking.

## 6. Change a saved work log

When the user asks to change a work log that is already saved, edit its file in place and keep the layout. `workdesk list` prints the files. Then check the file. The check opens its page again:

```bash
workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/log.json" "<file>"
```

When the check lists problems, fix exactly those in the file and check again.
