---
name: pr-guide
description: Write a guide explaining a pull request, what it changes, why, and reading order. Use when asked to explain, walk through, or summarise a PR or branch before review.
argument-hint: "[PR number, URL or branch]"
model: sonnet
context: fork
allowed-tools: Bash(workdesk *) Bash(gh pr view *) Bash(gh pr diff *) Bash(gh pr list *) Bash(git diff *) Bash(git log *) Bash(git show *)
---

# Write a guide to a pull request

Read a pull request and write a guide that lets someone who has not seen it understand it quickly: what it does, why, and the order to read it in. Save it with the `workdesk` command and open it in the Workdesk app.

The guide explains; it does not judge. Leave verdicts and change requests to `/workdesk:review`. Never post, comment on or change anything on GitHub.

The one time to write the file yourself is when the `workdesk` command cannot run at all, because the shell cannot find it or it fails before it checks anything. Then do not stop: write the document to `~/Documents/Workdesk/Projects/<project>/PR Guides/<YYYY-MM-DD>-<HHMMSS>-<title-in-lower-case-with-dashes>.md`, where `<project>` is the name of the repository's main folder, and tell the user that it was saved without the layout check, and what the command said.

The pull request: $ARGUMENTS

- A number or URL: that pull request.
- A branch name: the pull request for that branch, or the branch compared with its base when it has none.
- No arguments: the pull request for the current branch (`gh pr view`). When there is none, compare the current branch with the default branch. When the current branch is the default branch, ask the user which pull request to explain and stop.

## 1. Read the change

```bash
gh pr view <pr> --json number,title,url,body,baseRefName,headRefName,files,commits
gh pr diff <pr> --stat
```

Check `--stat` first so you see diff size before pulling patches. Exclude lockfiles, snapshots, minified/source-map files, and generated or build output (`.next/`, `build/`, `out/`, `dist/`, `web/`, `*.min.*`, `*.map`, `*.snap`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`):

```bash
gh pr diff <pr> -- . ':!package-lock.json' ':!pnpm-lock.yaml' ':!yarn.lock' ':!*.snap' ':!*.min.*' ':!*.map' ':!.next' ':!build' ':!out' ':!dist' ':!web'
```

If `--stat` shows an oversized diff (hundreds of lines across many files), inspect it file-by-file (`gh pr diff <pr> -- <path>`) instead of dumping the whole diff at once.

Without a pull request, run `git diff --stat <base>...HEAD` first, then `git log --oneline <base>..HEAD` and `git diff <base>...HEAD -- . ':!package-lock.json' ':!pnpm-lock.yaml' ':!yarn.lock' ':!*.snap' ':!*.min.*' ':!*.map' ':!.next' ':!build' ':!out' ':!dist' ':!web'` (or file-by-file for oversized diffs).

Search before reading large surrounding files (`rg` or `grep`), and read only the relevant functions or lines around each change so the guide explains how the new code fits the code that was already there. When `gh` is missing or not signed in, say so in one line and fall back to `git diff`.

## 2. What goes in each section

**In short.** Three to five plain sentences, the most important first: the problem, what the change does about it, and anything a reader would not guess. Take the why from the pull request's description and commits; when they do not say, write that the reason is not stated.

**Reading order.** Every changed file that matters, in the order that builds understanding: usually types and data first, then the core logic, then its callers, then tests. One checklist line each: `` - [ ] `path` `` and what changed in it. Group generated files, lockfiles and snapshots on one last line.

**Walkthrough.** One `###` heading for each part of the change, in the reading order. For each: what it did before, what it does now, and how it connects to the next part. Quote short pieces of the diff in fenced blocks where they make it clearer. Name functions and files exactly.

**How to try it.** The commands or steps that show the change working, from the pull request's description, its tests or the project's scripts. `None.` when there is no way to try it by hand.

**Where to look closely.** The places a reviewer should spend time on: tricky logic, changed behaviour callers depend on, missing tests, security or data handling. Each with `` `path:line` `` and why. These are pointers, not verdicts.

Write for a reader with ADHD: one idea per bullet, no paragraph longer than three sentences, plain words, and the one phrase that must not be missed in bold.

## 3. Write it in this layout

```markdown
# <Guide to #, then the pull request's number and title>

## Pull request

<The pull request's URL, or the branch compared with its base when there is no pull request.>

## In short

<What the change does and why, in a few plain sentences, for someone who has not seen the code.>

## Reading order

<Checklist: each file to read, written - [ ] `path`, in the order that makes the change easiest to follow, with what changed in it in one line.>

## Walkthrough

<One ### heading for each part of the change: what it did before, what it does now, and how it connects to the other parts, quoting short pieces of the diff.>

## How to try it

<Bullets: each command or step that shows the change working, and what to expect.>

## Where to look closely

<Bullets: the places a reviewer should spend time on, with `path:line` and why.>
```

Rules the command checks:

- The first line is `# ` and the title, at most 100 characters, such as `# Guide to #42: Retry failed webhook deliveries`. Without a pull request, `# Guide to <branch>`.
- The six sections appear once each, with these exact names, in this order. No other `#` or `##` headings. Use `###` inside a section.
- No section is empty. A section with nothing to record holds only the line `None.`
- `## Reading order` is a checklist: every file is written `- [ ] ` so the reader can tick it off.
- No placeholder in angle brackets is left over.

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

Pipe the guide to the `workdesk` command on standard input, with a quoted heredoc so nothing in it is expanded:

```bash
workdesk save "${CLAUDE_PLUGIN_ROOT}/layouts/pr-guide.json" <<'WORKDESK'
# Guide to #42: Retry failed webhook deliveries

## Pull request

...
WORKDESK
```

The command picks the folder and file name. Do not write the file any other way. When it rejects the guide, it lists each problem: fix exactly those and run it again.

When the guide is saved, the command prints the file and opens its page in the Workdesk app in the browser. When it says the page was not opened, the document is still saved: tell the user that line and carry on.

Then reply with the In short section and the page address, and offer `/workdesk:review` in one line to draft a review next.

## 5. Change a saved guide

When the user asks to change a guide that is already saved, edit its file in place and keep the layout. `workdesk list pr-guide` prints the files. Then check the file. The check opens its page again:

```bash
workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/pr-guide.json" "<file>"
```

When the check lists problems, fix exactly those in the file and check again.
