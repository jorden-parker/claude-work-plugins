---
name: ticket
description: Draft a Shortcut story locally for copy-paste without creating it in Shortcut. Use when asked to draft or prepare a Shortcut ticket, or turn a bug or plan into stories.
argument-hint: "[what the ticket is for]"
model: sonnet
allowed-tools: Bash(workdesk *)
---

# Draft a Shortcut ticket

Draft a Shortcut story, save it with the `workdesk` command, and open it in the Workdesk app. The draft is a file on this computer, shown on a page where every field has a Copy button. The user copies the fields into Shortcut themselves.

Never create, change or look up anything in Shortcut, even when a Shortcut tool or an API token is available.

The one time to write the file yourself is when the `workdesk` command cannot run at all, because the shell cannot find it or it fails before it checks anything. Then do not stop: write the document to `~/Documents/Workdesk/Projects/<project>/Tickets/<YYYY-MM-DD>-<HHMMSS>-<title-in-lower-case-with-dashes>.md`, where `<project>` is the name of the repository's main folder, and tell the user that it was saved without the layout check, and what the command said.

What the ticket is for: $ARGUMENTS

- With no arguments, draft a ticket for the work this session has been about. When the session has none, ask the user what the ticket is for and stop.
- When the user names several pieces of work, or asks for tickets from a plan, draft one ticket for each piece and save each one separately. To read a saved plan, run the command's `list plan` command and read the file it names.

## 1. Collect what the ticket needs

Take the content from the user's words, this session and the project's files. Read the code when the ticket is about code, so that the description names real files and real behaviour.

Do not invent names. A team, workflow state, epic, iteration, person, label or custom field value goes in only when the user gave it or it is written in this session or the project. A field you have no value for holds the single line `None.`

## 2. Write it in this layout

Every ticket follows this layout: the title is the story's name, and each section is one field of a Shortcut story. The command rejects anything else.

```markdown
# <Story name: the outcome wanted, in a few words>

## Story type

<One word: feature, bug or chore.>

## Description

<Markdown as it will be pasted into Shortcut: the context, what is wanted, and the acceptance criteria. For a bug: the steps to reproduce, what was expected and what happened.>

## Team

<The team that owns the story.>

## Workflow state

<The workflow and the state the story starts in.>

## Epic

<The epic the story belongs to.>

## Iteration

<The iteration the story is planned for.>

## Estimate

<A whole number of points.>

## Owners

<Bullets: each person who will do the work.>

## Requester

<The person who asked for the story.>

## Followers

<Bullets: each person to keep informed.>

## Labels

<Bullets: one label on each line.>

## Custom fields

<Bullets: one field on each line, as Field: value, such as Priority: High.>

## Due date

<The date, written YYYY-MM-DD.>

## Tasks

<Checklist: one task on each line, written - [ ] task.>

## Story links

<Bullets: one on each line, as blocks, is blocked by, duplicates or relates to, then the story.>

## External links

<Bullets: one URL on each line.>
```

Rules the command checks:

- The first line is the story's name: `# ` and at most 100 characters.
- The sixteen sections appear once each, with these exact names, in this order. No other `#` or `##` headings, and no text between the name and `## Story type`. Use `###` for a heading inside the description.
- No section is empty. A field with no value contains only the line `None.`, not a bullet and with nothing else beside it.
- `## Story type` is one word: `feature`, `bug` or `chore`.
- `## Estimate` is a whole number, or `None.`
- `## Due date` is a date written `YYYY-MM-DD`, or `None.`
- `## Tasks` is a checklist: every task is written `- [ ] `, or the section is `None.`
- No placeholder in angle brackets is left over.

## 3. What goes in each field

**Name (the title).** The outcome wanted, in a few words. For a bug, what is wrong as the person who meets it sees it: "Reset password email is never sent". No type prefix and no ticket number.

**Story type.** `feature` for new or changed behaviour that a user of the product sees, `bug` for behaviour that is wrong, `chore` for work with no visible change: upkeep, refactoring, tooling.

**Description.** Markdown, pasted into Shortcut as it is. Give it `###` headings:

- For a feature or a chore: `### Context` (why this is wanted, and what exists today), `### What is wanted`, and `### Acceptance criteria` as a checklist written `- [ ] ...`, each line something a reviewer can check. Add `### Out of scope` when a reader would expect more.
- For a bug: `### Steps to reproduce` as a numbered list, `### Expected`, `### Actual` with error messages word for word, and `### Acceptance criteria`.
- Add `### Notes` for pointers that help whoever picks it up: files with their paths in backticks, commands, links.

Write it for someone who saw none of this session and may not know the code.

**Team, Workflow state, Epic, Iteration, Requester.** One line each, as the user names them in Shortcut. The requester, the owners and the followers are the only people a ticket names, because Shortcut needs their names.

**Estimate.** The points the user gave, or the points that follow from a scale they described. With neither, `None.`: do not guess a scale.

**Owners, Followers, Labels.** One on each line, as bullets.

**Custom fields.** One on each line, as bullets written `Field: value`, such as `- Priority: High`.

**Due date.** A date the user gave, written `YYYY-MM-DD`.

**Tasks.** The concrete pieces of the work as a checklist, one on each line, written `- [ ] ...` and starting with a verb. Three to seven for most stories. `None.` for a story that is one piece of work.

**Story links.** One on each line, as bullets: `blocks`, `is blocked by`, `duplicates` or `relates to`, then the other story's id or name.

**External links.** One URL on each line, as bullets: the pull request, the log, the design, the document.

Leave out passwords, tokens and keys.

Keep the description and lists easy to scan:

- Put the most important item first in `## Description` and in each subsection.
- One idea per bullet, at most about 20 words. Put details in indented `- ` bullets under it.
- Bold only the one phrase a skimming reader must not miss.
- Keep paragraphs to at most three sentences, and use plain words (say what a term means the first time it appears).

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

## 4. Save it and show it

Pipe each ticket to the `workdesk` command on standard input, with a quoted heredoc so nothing in it is expanded:

```bash
workdesk save "${CLAUDE_PLUGIN_ROOT}/layouts/ticket.json" <<'WORKDESK'
# Reset password email is never sent

## Story type

bug

...
WORKDESK
```

The command picks the folder and file name. Do not write the file any other way.

When the command rejects the ticket, it lists each problem. Fix exactly those and run it again.

When a ticket is saved, the command prints the file and opens its page in the Workdesk app in the browser. When it says the page was not opened, the document is still saved: tell the user that line and carry on.

When saving several tickets, add `--no-open` to each save, then open the project's ticket list once. If that fails, say so in one line and carry on:

```bash
workdesk save --no-open "${CLAUDE_PLUGIN_ROOT}/layouts/ticket.json" <<'WORKDESK'
...
WORKDESK
workdesk open "/?kind=ticket&project=<project>"
```

Then show the draft in your reply:

1. The name.
2. A two-column table of every other field except the description, with its value. Show a field that holds `None.` as a dash.
3. The description in a fenced `markdown` block.

For several tickets, show a table of their names, types and page addresses instead.

End with the page address, and say in one line that every field there has a Copy button and that nothing was sent to Shortcut.

## 5. Change a saved ticket

When the user asks to change a ticket that is already saved, edit its file in place and keep the layout. `workdesk list` prints the files. Then check the file. The check opens its page again:

```bash
workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/ticket.json" "<file>"
```

When the check lists problems, fix exactly those in the file and check again.
