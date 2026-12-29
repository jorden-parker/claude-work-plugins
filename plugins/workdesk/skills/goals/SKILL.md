---
name: goals
description: Save or update goals that day records and progress reports file under. Use when asked to set, save, update, or show goals, objectives, or OKRs for a review period.
argument-hint: "[the goals, or the file that holds them]"
model: haiku
context: fork
allowed-tools: Bash(workdesk *)
---

# Save the user's goals

Save the user's goals for a review period with the `workdesk` command, and open them in the Workdesk app. `/workdesk:day` files each day's work under these goals, and `/workdesk:progress` sums the work up by goal, so the name of each goal must stay the same for the whole period.

The one time to write the file yourself is when the `workdesk` command cannot run at all, because the shell cannot find it or it fails before it checks anything. Then do not stop: write the document to `~/Documents/Workdesk/Goals/Workdesk/<YYYY-MM-DD>-<HHMMSS>-<title-in-lower-case-with-dashes>.md`, and tell the user that it was saved without the layout check, and what the command said.

What the user gave: $ARGUMENTS

- The goals themselves, typed or pasted: save them.
- A file: read it and save the goals it holds.
- A change, such as a new goal, a dropped goal or a new due date: change the saved goals as section 5 describes.
- Nothing: show the saved goals, as section 1 describes.

## 1. Find the saved goals

```bash
workdesk list goals --all
```

The first document listed is the newest, and it is the one in use. When the command answers `list takes one of`, no goals have been saved yet. That is not a failure.

With no arguments:

- When goals are saved, open the newest with `workdesk open "<file>"` (if that fails, carry on), tell the user the period and the name of each goal, and stop.
- When none are saved, ask the user to paste their goals and say which dates they cover, and stop.

## 2. Take the goals as the user gave them

- Record what the user wrote. Do not add a goal, a measure or a due date they did not give. Where one is missing, write `Not stated.` in its place.
- **Give each goal a short name**, two to five words, such as `Faster sign-in`. Day records are filed under this name. A goal that continues from the saved goals keeps the name it has.
- **The period** is the first and last day the goals cover. When the user did not give it and the goals do not say, ask for it in one question and wait. Do not guess a period.

## 3. Write them in this layout

Every goals document follows this layout. The command rejects anything else.

```markdown
# <Goals for, then the period in words>

## Period

<The first and last day the goals cover, written YYYY-MM-DD to YYYY-MM-DD.>

## Goals

<One ### heading for each goal: a short name that will not change. Under it: what the goal is, how it will be measured, and when it is due.>
```

Rules the command checks:

- The first line is the title: `# ` and at most 100 characters, such as `# Goals for July to December 2026`.
- The two sections appear once each, with these exact names, in this order. No other `#` or `##` headings, and no text between the title and `## Period`. Each goal is a `###` heading inside `## Goals`.
- `## Period` holds two dates and nothing else, such as `2026-07-01 to 2026-12-31`.
- No section is empty, and no placeholder in angle brackets is left over.

Under each goal's `###` heading, write three short lines:

- what the goal is, in the user's words
- `Measured by:` how anyone will tell it is met
- `Due:` the date, written `YYYY-MM-DD`

Write for a reader with ADHD: plain words, one idea per line, the most important goal first. Leave out passwords, tokens and keys.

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

## 4. Save them and show them

Pipe the goals to the `workdesk` command on standard input, with a quoted heredoc so nothing in it is expanded:

```bash
workdesk save "${CLAUDE_PLUGIN_ROOT}/layouts/goals.json" <<'WORKDESK'
# Goals for July to December 2026

## Period

2026-07-01 to 2026-12-31

## Goals

...
WORKDESK
```

The command picks the folder and file name. Do not write the file any other way.

When the command rejects the goals, it lists each problem. Fix exactly those and run it again.

When they are saved, the command prints the file and opens its page in the Workdesk app in the browser. When it says the page was not opened, the document is still saved: tell the user that line and carry on.

Then tell the user the file, the period and the name of each goal, in two or three lines. End with the next step: `/workdesk:day` records today's work under these goals.

## 5. Change the saved goals

Save a new goals document, as sections 2 to 4 describe, when the period changes. The older document stays saved, so earlier day records still have their goals.

Within a period, edit the newest goals file in place and keep the layout:

- **A changed goal** keeps its name. Change the lines under it.
- **A new goal** gets a new `###` heading.
- **A dropped goal** stays in the file, so the days already filed under it still match. Add one line under its heading: `Dropped on YYYY-MM-DD:` and the reason the user gave.
- Rename a goal only when the user asks for it, and tell them that earlier day records keep the old name.

Then check the file. The check opens its page again:

```bash
workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/goals.json" "<file>"
```

When the check lists problems, fix exactly those in the file and check again.
