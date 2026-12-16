# ticket

Draft Shortcut tickets without creating them. `/ticket:draft` writes a Shortcut story with every field, saves it as a file, and opens it in the [Workdesk](../workdesk/) app in the browser, where every field has a Copy button.

Nothing is sent to Shortcut. You copy the fields into Shortcut yourself.

## Install

```
/plugin install ticket --marketplace jorden-parker/claude-work-plugins
```

This installs the `workdesk` plugin with it: that plugin checks, saves and shows the drafts.

## Commands

| Command                | What it does                                                                   |
| ---------------------- | ------------------------------------------------------------------------------ |
| `/ticket:draft <what>` | Draft a Shortcut story, or one for each piece of work named, and open its page |

Ask Claude to change a saved draft and it edits the file, checks it against the layout, and opens it again.

## What a draft records

The title is the story's name, and each section is one field of a Shortcut story:

| Section        | Shortcut field    | What it holds                                             |
| -------------- | ----------------- | --------------------------------------------------------- |
| Story type     | Type              | `feature`, `bug` or `chore`                               |
| Description    | Description       | Markdown, with `###` headings and acceptance criteria     |
| Team           | Team              | One line                                                  |
| Workflow state | Workflow, State   | One line                                                  |
| Epic           | Epic              | One line                                                  |
| Iteration      | Iteration         | One line                                                  |
| Estimate       | Estimate          | A whole number of points                                  |
| Owners         | Owners            | One on each line                                          |
| Requester      | Requester         | One line                                                  |
| Followers      | Followers         | One on each line                                          |
| Labels         | Labels            | One on each line                                          |
| Custom fields  | Custom fields     | One on each line, as `Priority: High`                     |
| Due date       | Due date          | `YYYY-MM-DD`                                              |
| Tasks          | Tasks             | A checklist, one task on each line                        |
| Story links    | Story relationships | `blocks`, `is blocked by`, `duplicates` or `relates to`, then the story |
| External links | External links    | One URL on each line                                      |

A field with no value holds the line `None.` Claude fills in a team, an epic, a person or a label only when you named it: it never looks anything up in Shortcut.

## Where drafts are saved

```
~/Documents/Workdesk/Tickets/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-slug>.md
```

`<project>` is the repository's main folder, also from a worktree, or the current folder outside a repository. To delete a draft, delete its file.

## How it works

This plugin holds no code. `layouts/ticket.json` describes the layout, and the skill pipes each draft to `workdesk save <layout>`, then runs `workdesk open <file>`. The [workdesk README](../workdesk/README.md) lists what the check rejects and how a layout file is written.

## Tests

```
node --test ../workdesk/tests/workdesk.test.mjs
```

The workdesk tests check this layout and that the skill shows the layout it saves with.
