# work-log

Write up work in fixed layouts. `/work-log:log` records what was done and what is left. `/work-log:plan` lays out a piece of work before it starts. Each one is checked, saved and opened in the [Workdesk](../workdesk/) app in the browser.

## Install

```
/plugin install work-log --marketplace jorden-parker/claude-work-plugins
```

This installs the `workdesk` plugin with it: that plugin checks, saves and shows the documents.

## Commands

| Command                 | What it does                                                                                   |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| `/work-log:log`         | Write a work log of this session: what was done, with evidence, and what is still to do        |
| `/work-log:log <focus>` | The same, centred on the focus                                                                 |
| `/work-log:plan <work>` | Plan a piece of work: goal, scope, approach, a checklist of steps with time estimates, risks, checks |

Each command opens the saved document in the Workdesk app when it finishes. Ask Claude to change a saved work log or plan and it edits the file, checks it against the layout, and opens it again.

## What each document records

A work log, from `/work-log:log`:

| Section                     | What it holds                                                   |
| --------------------------- | --------------------------------------------------------------- |
| Summary                     | What was asked for, what came of it, and where it stands        |
| Done                        | Each finished item with its evidence, or the words "not verified" |
| To do                       | A `- [ ]` checklist of what remains, in order                   |
| Decisions                   | Each choice with its reason and who made it                     |
| Blockers and open questions | What the work waits on, and who can unblock it                  |
| References                  | Commits, pull requests, tickets, files and links                |

A plan, from `/work-log:plan`:

| Section        | What it holds                                                                 |
| -------------- | ----------------------------------------------------------------------------- |
| Goal           | What is wanted and why, and what done looks like                              |
| Background     | What exists today and each fact the plan rests on, with where it was read     |
| Scope          | What is in, and what is deliberately left out                                 |
| Approach       | The chosen way, and each alternative set aside with its reason                |
| Steps          | A `- [ ]` checklist: each step bounded, with what done looks like and an estimate |
| Risks          | What could go wrong, how it would show, and what to do then                   |
| Checks         | Each command or test that verifies the finished work, and the result to expect |
| Open questions | What needs an answer, who can give it, and the assumption made until then     |

A section with nothing to record holds the line `None.`

## Where documents are saved

```
~/Documents/Workdesk/Work Logs/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-slug>.md
~/Documents/Workdesk/Plans/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-slug>.md
```

`<project>` is the repository's main folder, also from a worktree, or the current folder outside a repository. Documents are never written inside a repository. To delete one, delete its file.

## How it works

This plugin holds no code. `layouts/log.json` and `layouts/plan.json` describe the two layouts, and each skill pipes its document to `workdesk save <layout>`, then runs `workdesk open <file>`. The [workdesk README](../workdesk/README.md) lists what the check rejects and how a layout file is written.

## Tests

```
node --test ../workdesk/tests/workdesk.test.mjs
```

The workdesk tests check these layouts and that each skill shows the layout it saves with.
