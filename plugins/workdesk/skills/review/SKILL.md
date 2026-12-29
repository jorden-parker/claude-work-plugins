---
name: review
description: Draft a pull request review in Conventional Comments without posting to GitHub. Use when asked to review, draft a review, or comment on a PR or current branch.
argument-hint: "[PR number, URL or branch]"
context: fork
allowed-tools: Bash(workdesk *) Bash(gh pr view *) Bash(gh pr diff *) Bash(gh pr list *) Bash(git diff *) Bash(git log *) Bash(git show *)
---

# Draft a pull request review

Read a pull request, draft a review in [Conventional Comments](https://conventionalcomments.org/), save it with the `workdesk` command and open it in the Workdesk app. The draft is a file on this computer, shown on a page where every section has a Copy button. The user posts the review themselves.

Never post, approve, comment on, or change anything on GitHub: no `gh pr review`, `gh pr comment`, `gh pr edit`, `gh api` calls that write, or pushes. This holds even when the user's tools allow it.

The one time to write the file yourself is when the `workdesk` command cannot run at all, because the shell cannot find it or it fails before it checks anything. Then do not stop: write the document to `~/Documents/Workdesk/Projects/<project>/Reviews/<YYYY-MM-DD>-<HHMMSS>-<title-in-lower-case-with-dashes>.md`, where `<project>` is the name of the repository's main folder, and tell the user that it was saved without the layout check, and what the command said.

The pull request: $ARGUMENTS

- A number or URL: that pull request.
- A branch name: the pull request for that branch, or the branch compared with its base when it has none.
- No arguments: the pull request for the current branch (`gh pr view`). When there is none, compare the current branch with the default branch. When the current branch is the default branch, ask the user which pull request to review and stop.

## 1. Read the change

```bash
gh pr view <pr> --json number,title,url,body,baseRefName,headRefName,baseRefOid,headRefOid,files
gh pr diff <pr> --stat
workdesk list review
```

Check `workdesk list review` for an earlier active review of the same PR (if it answers `list takes one of`, no review is saved yet). When an earlier review exists for the same PR and records the same `baseRefOid` and an earlier `headRefOid`, read it with `workdesk show review <earlier-review-id>`. Inspect `git diff <oldHead>..<newHead>` (or incremental commits via `git log <oldHead>..<newHead>`) to focus on what changed since the last review, clearly mark which earlier comments are resolved vs still open, and save the updated review with `--replaces <earlier-review-id>`.

Check `--stat` first so you see diff size before pulling patches. Exclude lockfiles, snapshots, minified/source-map files, and generated or build output (`.next/`, `build/`, `out/`, `dist/`, `web/`, `*.min.*`, `*.map`, `*.snap`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`):

```bash
gh pr diff <pr> -- . ':!package-lock.json' ':!pnpm-lock.yaml' ':!yarn.lock' ':!*.snap' ':!*.min.*' ':!*.map' ':!.next' ':!build' ':!out' ':!dist' ':!web'
```

If `--stat` shows an oversized diff (hundreds of lines across many files), inspect it file-by-file (`gh pr diff <pr> -- <path>`) instead of dumping the whole diff at once.

Without a pull request, run `git diff --stat <base>...HEAD` first, then `git log --oneline <base>..HEAD` and `git diff <base>...HEAD -- . ':!package-lock.json' ':!pnpm-lock.yaml' ':!yarn.lock' ':!*.snap' ':!*.min.*' ':!*.map' ':!.next' ':!build' ':!out' ':!dist' ':!web'` (or file-by-file for oversized diffs).

Search before reading large surrounding files (`rg` or `grep`), and read only the relevant functions, callers, tests, and config around each change so a comment names real behaviour. When `gh` is missing or not signed in, say so in one line and fall back to `git diff`.

## 2. Write the comments

Each comment follows Conventional Comments:

```markdown
### `path/to/file.ts:42`

**label (decorations):** subject

discussion
```

- **Labels**: `praise`, `nitpick`, `suggestion`, `issue`, `todo`, `question`, `thought`, `chore`, `note`.
- **Decorations** (optional, in brackets after the label): `blocking`, `non-blocking`, `if-minor`. Mark every `issue` and `todo` as `blocking` or `non-blocking`.
- **Subject**: one sentence a reader acts on without the discussion.
- **Discussion**: why, and what to do instead. A `suggestion` holds the code in a fenced block. Keep it short.
- The `###` heading is the file and line in the pull request's new version, so the comment can be pasted on that line. A comment about the whole change uses `### General`.

Order the comments by weight: blocking issues first, then other issues and suggestions, then questions, nitpicks and praise. Include at least one `praise` when something is done well. Leave out comments a linter or formatter would make.

Do not invent problems. A comment says what the code does, with the line, and why it matters. When unsure, write a `question`, not an `issue`.

Keep the review easy to scan:

- Put the most important item first in `## Summary` and in each comment.
- One idea per bullet, at most about 20 words. Put details in indented `- ` bullets under it.
- Bold only the one phrase a skimming reader must not miss (besides the Conventional Comments label).
- Keep paragraphs to at most three sentences, and use plain words (say what a term means the first time it appears).

## 3. Write it in this layout

```markdown
# <Review of #, then the pull request's number and title>

## Pull request

<The pull request's URL (or branch compared with its base) and Base/Head commit SHAs.>

## Verdict

<approve, comment or request changes.>

## Summary

<The review's top comment, as it will be pasted into GitHub: what the change does, what was checked and the reason for the verdict.>

## Comments

<One ### heading for each comment, naming the place as `path:line`, then the comment in Conventional Comments form: **label (decorations):** subject, then the discussion.>

## Not checked

<Bullets: what this review did not look at or run.>
```

Rules the command checks:

- The first line is `# ` and the title, at most 100 characters, such as `# Review of #42: Retry failed webhook deliveries`. Without a pull request, `# Review of <branch>`.
- The five sections appear once each, with these exact names, in this order. No other `#` or `##` headings. Use `###` inside a section.
- No section is empty. A section with nothing to record holds only the line `None.`
- `## Verdict` is exactly `approve`, `comment` or `request changes`. Any `blocking` comment means `request changes`.
- In `## Pull request`, include the pull request's URL (or branch compared with its base) and record the base and head commit SHAs on a line such as `` Base: `<baseSha>` · Head: `<headSha>` `` so a later repeat review can diff incrementally. When updating an earlier review, clearly mark in `## Summary` or `## Comments` which earlier comments are resolved vs still open.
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

Pipe the review to the `workdesk` command on standard input, with a quoted heredoc so nothing in it is expanded:

```bash
workdesk save "${CLAUDE_PLUGIN_ROOT}/layouts/review.json" <<'WORKDESK'
# Review of #42: Retry failed webhook deliveries

## Pull request

...
WORKDESK
```

The command picks the folder and file name. Do not write the file any other way. When updating an earlier active review of the same PR, pass `--replaces <earlier-review-id>` after `save`:

```bash
workdesk save --replaces <earlier-review-id> "${CLAUDE_PLUGIN_ROOT}/layouts/review.json" <<'WORKDESK'
...
WORKDESK
```

When it rejects the review, it lists each problem: fix exactly those and run it again.

When the review is saved, the command prints the file and opens its page in the Workdesk app in the browser. When it says the page was not opened, the document is still saved: tell the user that line and carry on.

Then reply with the verdict, a table of the comments (place, label, subject), and the page address. Say in one line that nothing was posted to GitHub.

## 5. Change a saved review

When the user asks to change a review that is already saved, edit its file in place and keep the layout. `workdesk list review` prints the files. Then check the file. The check opens its page again:

```bash
workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/review.json" "<file>"
```

When the check lists problems, fix exactly those in the file and check again.
