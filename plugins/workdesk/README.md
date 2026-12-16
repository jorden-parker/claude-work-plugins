# workdesk

Write up work in fixed layouts, and read all of it in one place. Three commands write a work log, a plan or a Shortcut ticket draft. A fourth opens a web app on this computer that shows them beside your handoffs, with a Copy button on every section and every ticket field.

Nothing is sent to Shortcut. A ticket draft is a file, and you copy its fields into Shortcut yourself.

## Install

```
/plugin install workdesk --marketplace jorden-parker/claude-work-plugins
```

The script needs Node 18 or later and `git`. The web app has no dependencies to install.

## Commands

| Command                     | What it does                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------- |
| `/workdesk:log`             | Write a work log of this session: what was done, with evidence, and what is still to do        |
| `/workdesk:log <focus>`     | The same, centred on the focus                                                                 |
| `/workdesk:plan <work>`     | Plan a piece of work: goal, scope, approach, numbered steps with time estimates, risks, checks |
| `/workdesk:ticket <what>`   | Draft a Shortcut story, or one for each piece of work named, and open its page                 |
| `/workdesk:open`            | Start the web app if it is not running, and open it in the browser                             |
| `/workdesk:open stop`       | Stop the web app                                                                               |

`/workdesk:plan` and `/workdesk:ticket` open the saved page in the browser when they finish. `/workdesk:log` prints its address.

With a Claude Code version that loads hooks modules, `/workdesk:open` and `/workdesk:open stop` run the script directly and print its output without starting a turn. Without one, Claude runs the script for you.

## The web app

```
http://127.0.0.1:4747/
```

- **The list** shows every saved document from every project, newest first and grouped by day. Filter it by kind (handoffs, work logs, plans, tickets) and by project.
- **A document page** shows the title, when it was saved, the branch and commit, the file, and each section. Every section has a Copy button that copies it as the markdown it was written in. `Copy all` copies the whole document.
- **A ticket page** is laid out like a Shortcut story: the description, tasks and links on the left, the other fields in a panel on the right. Every field that is set has its own Copy button. The description copies as markdown, ready to paste. Tasks, labels, owners and links copy as plain lines, one on each line, without list marks.

The web app reads the files each time a page loads, so a reload always shows what is saved. It follows the system's light or dark setting.

It is read-only and local: it listens on `127.0.0.1` only, refuses requests addressed to any other host name, answers `GET` only, and draws document text as text, never as markup.

After the plugin updates, `/workdesk:open` replaces a web app left running by the older version.

## What each document records

A work log, from `/workdesk:log`:

| Section                     | What it holds                                                   |
| --------------------------- | --------------------------------------------------------------- |
| Summary                     | What was asked for, what came of it, and where it stands        |
| Done                        | Each finished item with its evidence, or the words "not verified" |
| To do                       | A numbered list of what remains, in order                       |
| Decisions                   | Each choice with its reason and who made it                     |
| Blockers and open questions | What the work waits on, and who can unblock it                  |
| References                  | Commits, pull requests, tickets, files and links                |

A plan, from `/workdesk:plan`:

| Section        | What it holds                                                                 |
| -------------- | ----------------------------------------------------------------------------- |
| Goal           | What is wanted and why, and what done looks like                              |
| Background     | What exists today and each fact the plan rests on, with where it was read     |
| Scope          | What is in, and what is deliberately left out                                 |
| Approach       | The chosen way, and each alternative set aside with its reason                |
| Steps          | A numbered list: each step bounded, with what done looks like and an estimate |
| Risks          | What could go wrong, how it would show, and what to do then                   |
| Checks         | Each command or test that verifies the finished work, and the result to expect |
| Open questions | What needs an answer, who can give it, and the assumption made until then     |

A ticket, from `/workdesk:ticket`. The title is the story's name, and each section is one field of a Shortcut story:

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

## Where documents are saved

```
~/.claude/workdesk/logs/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-slug>.md
~/.claude/workdesk/plans/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-slug>.md
~/.claude/workdesk/tickets/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-slug>.md
```

- `<project>` is chosen the way the handoff plugin chooses it, so a project's handoffs, logs, plans and tickets share one name: the repository's main folder, also from a worktree, or the current folder outside a repository.
- The script adds front matter to each file: the title, project, branch, commit, time and folder.
- Documents are never written inside a repository.
- To delete a document, delete its file.

## Settings

| Environment variable  | What it changes                                             | Default               |
| --------------------- | ----------------------------------------------------------- | --------------------- |
| `CLAUDE_WORKDESK_DIR` | Where logs, plans and tickets are saved                     | `~/.claude/workdesk`  |
| `CLAUDE_HANDOFFS_DIR` | Where the web app reads handoffs, as in the handoff plugin  | `~/.claude/handoffs`  |
| `WORKDESK_PORT`       | The port the web app listens on                             | `4747`                |
| `WORKDESK_BROWSER`    | The command that opens an address in the browser            | `open` on macOS, `xdg-open` elsewhere |

## What the script rejects

A document that breaks a rule is not saved. The script lists every problem and prints the layout, and the model fixes it and saves again.

- A first line that is not `# <title>`, or a title longer than 100 characters
- A missing, renamed, repeated or extra section, or sections out of order
- Text between the title and the first section, or a second `#` title line
- An empty section: a section with nothing to record must hold the single line `None.`
- `None.` written as a bullet, or beside other content
- `## To do` in a work log or `## Steps` in a plan that is not a numbered list starting with `1.`
- In a ticket: a story type other than `feature`, `bug` or `chore`, an estimate that is not a whole number, or a due date not written `YYYY-MM-DD`
- A placeholder from the template left in place
- A code fence that is never closed

Headings inside code fences are ignored, and `###` headings are allowed inside a section.

## The script on its own

`scripts/workdesk.mjs` can be run by hand:

```
scripts/workdesk.mjs template <log|plan|ticket>
scripts/workdesk.mjs save <log|plan|ticket> < document.md
scripts/workdesk.mjs list [handoff|log|plan|ticket]
scripts/workdesk.mjs serve
scripts/workdesk.mjs open [page]
scripts/workdesk.mjs stop
```

`serve` runs the web app in the terminal until you press Ctrl-C. `open` starts it in the background instead, and `stop` ends that one. `stop` only ends a process it can confirm is a workdesk web app.

## Limits

- The web app draws the markdown these layouts use: headings, lists, checklists, tables, code, bold, links and quotes. Anything else is shown as plain text.
- It has no search and cannot edit or delete a document.
- `open` knows how to start a browser on macOS and Linux. Elsewhere, set `WORKDESK_BROWSER`.
- The plugin-sync plugin saves nothing, so it has no page.

## Tests

```
node --test tests/workdesk.test.mjs
claude plugin test .
```

The first covers the script and the web app. The second covers `/workdesk:open` in `hooks/register.tsx`.
