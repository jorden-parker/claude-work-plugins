# pr-review

Understand and review pull requests without posting anything. Each document is saved as a file and opens in the [Workdesk](../workdesk/) app in the browser, where every section has a Copy button.

## Install

```
/plugin install pr-review --marketplace jorden-parker/claude-work-plugins
```

This installs the `workdesk` plugin with it: that plugin checks, saves and shows the documents.

## Commands

| Command                   | What it does                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------------- |
| `/pr-review:guide [pr]`   | Explain a pull request: what it does and why, the order to read the files in, a walkthrough, how to try it and where to look closely |
| `/pr-review:draft [pr]`   | Draft a review: a verdict, the top comment, and line comments in [Conventional Comments](https://conventionalcomments.org/) |

`[pr]` is a number, a URL or a branch. With none, it is the current branch's pull request, or the current branch compared with the default branch.

Claude reads the pull request with `gh pr view` and `gh pr diff`, or `git diff` without one. It never posts, approves or comments on GitHub: you paste the parts you want.

Ask Claude to change a saved review or guide and it edits the file, checks it against the layout, and opens it again.

## What a review records

| Section      | What it holds                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------------- |
| Pull request | The URL, or the branch and its base                                                            |
| Verdict      | `approve`, `comment` or `request changes`                                                      |
| Summary      | The top comment, ready to paste                                                                |
| Comments     | One `### path:line` heading for each comment, then `**label (decorations):** subject` and the discussion |
| Not checked  | What the review did not look at or run                                                         |

## What a guide records

Pull request, In short, Reading order (a checklist), Walkthrough, How to try it, Where to look closely.

## Where documents are saved

```
~/Documents/Workdesk/Reviews/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-slug>.md
~/Documents/Workdesk/PR Guides/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-slug>.md
```

To delete one, delete its file.

## How it works

This plugin holds no code. `layouts/review.json` and `layouts/pr-guide.json` describe the layouts, and each skill pipes its document to `workdesk save <layout>`, then runs `workdesk open <file>`. The [workdesk README](../workdesk/README.md) lists what the check rejects.

## Tests

```
node --test ../workdesk/tests/workdesk.test.mjs
```

The workdesk tests check both layouts, that a review's verdict is one GitHub allows, and that each skill shows the layout it saves with.
