# journal

Keep a record of your work, day by day, filed under your goals, so a performance review starts from evidence and not from memory. Each document is checked, saved and opened in the [Workdesk](../workdesk/) app in the browser.

## Install

```
/plugin install journal --marketplace jorden-parker/claude-work-plugins
```

This installs the `workdesk` plugin with it: that plugin checks, saves and shows the documents. `journal` needs workdesk 0.8.0 or later, for `workdesk list --all --since`.

## Commands

| Command                       | What it does                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------- |
| `/journal:goals <goals>`      | Save your goals for a review period. Paste them, or name the file that holds them |
| `/journal:goals`              | Show the saved goals                                                              |
| `/journal:day`                | Record today's work from the evidence, filed under your goals                     |
| `/journal:day <what you did>` | The same, with work that left no trace, such as a meeting, marked `(from you)`    |
| `/journal:day yesterday`      | Record another day: `yesterday`, a weekday or a date                              |
| `/journal:progress`           | Sum up the day records by goal, from the start of the goals' period to today      |
| `/journal:progress <period>`  | The same for a period, such as `this quarter` or two dates                        |

How to use it:

1. Once per review period, run `/journal:goals` and paste your goals.
2. At the end of each day, run `/journal:day`, and answer its one question: what did you do that left no trace?
3. Before a review, run `/journal:progress`.

## Where a day's evidence comes from

`/journal:day` reads, for the one day:

- every document saved in Workdesk that day, in every project: work logs, handoffs, plans, ticket drafts, reviews
- your commits, in the repository you are in and in each folder those documents name
- your pull requests, reviews and pushed commits on GitHub, in every repository, through `gh`
- the session you run it in
- what you tell it

It only reads. It saves the record from the evidence first, then asks its question, so a day is recorded even when you walk away. Running it again for the same day adds to that day's record.

What it does not read: your calendar, chat, tickets, and commits that were never pushed in a repository it was not told about. Tell it about those.

## What each document records

A day record, from `/journal:day`:

| Section      | What it holds                                                                          |
| ------------ | -------------------------------------------------------------------------------------- |
| Summary      | The result that mattered most that day                                                 |
| Work by goal | One heading per goal worked on. Each item is a result, with its evidence or `(from you)` |
| Other work   | Work that serves no goal, such as a review, support or a meeting                       |
| Not checked  | Each source of evidence that could not be read, and why                                |

Goals, from `/journal:goals`:

| Section | What it holds                                                            |
| ------- | ------------------------------------------------------------------------ |
| Period  | The first and last day the goals cover, as `YYYY-MM-DD to YYYY-MM-DD`    |
| Goals   | One heading per goal: what it is, how it is measured, and when it is due |

A progress report, from `/journal:progress`:

| Section           | What it holds                                                                   |
| ----------------- | ------------------------------------------------------------------------------- |
| Period            | The first and last day the report covers                                        |
| Summary           | The three to five strongest results of the period                               |
| By goal           | One heading per goal: what the records show, then the work with days and evidence |
| Other work        | Work outside the goals, grouped by theme                                        |
| Before the review | A `- [ ]` checklist of gaps to close: days with no record, results with no evidence |
| Sources           | How many day records were read, and the goals document used                     |

A section with nothing to record holds the line `None.`

- A goal keeps one name for the whole period, because days are filed under it. A dropped goal stays in the goals document, marked as dropped.
- The newest goals document is the one in use.
- A progress report repeats what the day records say. It does not rate you.

## Where documents are saved

```
~/Documents/Workdesk/Day Records/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-slug>.md
~/Documents/Workdesk/Goals/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-slug>.md
~/Documents/Workdesk/Progress Reports/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-slug>.md
```

`<project>` is the project the command was run from. A day record still covers every project, and the commands find goals and day records in every project folder. Documents are never written inside a repository. To delete one, delete its file.

## How it works

This plugin holds no code. `layouts/day.json`, `layouts/goals.json` and `layouts/progress.json` describe the three layouts, and each skill pipes its document to `workdesk save <layout>`, then runs `workdesk open <file>`. The skills find saved documents with `workdesk list --all --since <day>`. The [workdesk README](../workdesk/README.md) lists what the check rejects and how a layout file is written.

## Limits

- A day record's title must start with its day, such as `2026-12-16: …`. That is how a day's record is found again. Workdesk does not check it.
- GitHub is read through `gh`. When `gh` is missing or not signed in, the record says so under Not checked.
- A progress report over a long period reads every day record in it, so it takes a while.

## Tests

```
node --test ../workdesk/tests/workdesk.test.mjs
```

The workdesk tests check these layouts and that each skill shows the layout it saves with.
