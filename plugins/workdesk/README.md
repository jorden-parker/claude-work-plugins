# workdesk

The app the other plugins save into. It is a web app on this computer that shows every handoff, work log, plan and ticket draft in one place, with a Copy button on every section and every field. It also provides the `workdesk` command, which checks, saves and opens those documents.

Workdesk shows documents. Other plugins write them:

| Plugin                   | Writes                 |
| ------------------------ | ---------------------- |
| [handoff](../handoff/)   | Handoffs               |
| [work-log](../work-log/) | Work logs and plans    |
| [ticket](../ticket/)     | Shortcut ticket drafts |

When one of them saves or changes a document, Claude opens it in Workdesk in the browser.

## Install

```
/plugin install workdesk --marketplace jorden-parker/claude-work-plugins
```

Installing `work-log` or `ticket` installs it too. It needs Node 18 or later and `git`. The web app has no dependencies to install.

## Run it yourself, without Claude

1. Once on each computer, in Claude Code, run `/workdesk:open install`.
2. Open a new terminal and run `workdesk`.

| Command              | What it does                                                          |
| -------------------- | --------------------------------------------------------------------- |
| `workdesk`           | Start the web app if it is not running, and open it in the browser    |
| `workdesk serve`     | Run the web app in this terminal until you press Ctrl-C               |
| `workdesk stop`      | Stop the web app that `workdesk` started                              |
| `workdesk list`      | List the documents of the project you are in, newest first            |
| `workdesk update`    | Update the plugin through Claude Code, then install the command again |
| `workdesk uninstall` | Remove the command and its completions. Documents and the plugin stay |
| `workdesk help`      | Print every command                                                   |

`install` writes four files and nothing else:

```
~/.local/bin/workdesk
~/.config/fish/completions/workdesk.fish
~/.local/share/zsh/site-functions/_workdesk
~/.local/share/bash-completion/completions/workdesk
```

- `~/.local/bin` must be on your `PATH`. `install` says so when it is not.
- The command always runs the newest version of the plugin that Claude Code has installed, so a plugin update needs no second install.
- fish loads its completions by itself. zsh loads them when `~/.local/share/zsh/site-functions` is in `fpath` before `compinit` runs. bash loads them when the bash-completion package is set up.
- `install` refuses to replace a `workdesk` command that is not this one, and `uninstall` leaves such a command alone.
- `XDG_CONFIG_HOME` and `XDG_DATA_HOME` move the completion files when they are set.

## In Claude Code

| Command                  | What it does                                                       |
| ------------------------ | ------------------------------------------------------------------ |
| `/workdesk:open`         | Start the web app if it is not running, and open it in the browser |
| `/workdesk:open stop`    | Stop the web app                                                   |
| `/workdesk:open install` | Install the `workdesk` command for your terminal                   |
| `/workdesk:open <what>`  | Open the document or list you describe                             |

With a Claude Code version that loads hooks modules, the first three run the script directly and print its output without starting a turn. Without one, Claude runs the script for you.

Inside Claude Code the `workdesk` command needs no install: the plugin's `bin/` folder is on the path of the shell Claude runs commands in.

## The web app

```
http://127.0.0.1:4747/
```

- **The list** shows every saved document from every project, newest first and grouped by day. Filter it by kind (handoffs, work logs, plans, tickets and any kind another plugin adds) and by project.
- **A document page** shows the title, when it was saved, the branch and commit, the file, and each section. Every section has a Copy button that copies it as the markdown it was written in. `Copy all` copies the whole document.
- **A page with fields**, such as a ticket draft, is laid out like a Shortcut story: the description, tasks and links on the left, the other fields in a panel on the right. Every field that is set has its own Copy button. The description copies as markdown, ready to paste. Tasks, labels, owners and links copy as plain lines, one on each line, without list marks.

The web app reads the files each time a page loads, so a reload always shows what is saved. It follows the system's light or dark setting.

It is read-only and local: it listens on `127.0.0.1` only, refuses requests addressed to any other host name, answers `GET` only, and draws document text as text, never as markup.

After the plugin updates, `workdesk` and `/workdesk:open` replace a web app left running by the older version.

## Giving a plugin a place on Workdesk

A plugin gets a place in the web app in one of two ways.

**Let Workdesk check and save the document.** This is what `work-log` and `ticket` do, and such a plugin needs no code:

1. Add `"dependencies": ["workdesk"]` to the plugin's `plugin.json`.
2. Add a layout file, `layouts/<kind>.json`.
3. In the skill, pipe the document to `workdesk save "${CLAUDE_PLUGIN_ROOT}/layouts/<kind>.json"`, then run `workdesk open "<file>"` with the file it printed. After editing a saved file, run `workdesk check "${CLAUDE_PLUGIN_ROOT}/layouts/<kind>.json" "<file>"` and open it again.

A layout file:

| Field                                  | What it is                                                                                           |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `kind`                                 | The folder the documents are saved in and the name in page addresses: letters, digits, `.`, `_`, `-` |
| `label`, `pluralLabel`                 | What the web app calls one document and many                                                         |
| `titleGuidance`                        | The placeholder for the title line of the template                                                   |
| `sections`                             | The sections in order, each with a `name` and the `guidance` shown in the template                   |
| `tone` (optional)                      | The colour of the kind's dot: `amber`, `blue`, `violet` or `red`                                     |
| `command`, `commandPurpose` (optional) | The slash command that writes this kind, shown where a list is empty                                 |
| `titleLabel` (optional)                | What the title is called on its Copy button. The default is `title`                                  |
| `notice` (optional)                    | A line shown under the title of every page of this kind                                              |
| `attributesLabel` (optional)           | The name of the panel of fields, for screen readers                                                  |

A section can also set `isNumbered` (it must be a numbered list), `isAttribute` (it is drawn as a field in the side panel), `isPlainList` (its Copy button copies plain lines without list marks) and `allowed` (a `pattern` its whole text must match, and a `description` of that for the error message).

`save` keeps a copy of the layout beside the documents, as `~/.claude/workdesk/<kind>/layout.json`, so the web app can draw them when the plugin that wrote them is not installed.

**Or save the files yourself.** Any folder of markdown files at `~/.claude/workdesk/<kind>/<project>/<name>.md` appears in the web app under the folder's name. A file's first `# ` line is its title and each `## ` heading is a section with a Copy button. Name files `<YYYY-MM-DD>-<HHMMSS>-<slug>.md` to have them sorted and grouped by day. The handoff plugin predates this folder and keeps its own, `~/.claude/handoffs`, which Workdesk reads as the kind `handoff`.

A plugin that saves no documents, such as plugin-sync, has no page.

## Where documents are saved

```
~/.claude/workdesk/<kind>/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-slug>.md
~/.claude/workdesk/<kind>/layout.json
```

- `<project>` is chosen the way the handoff plugin chooses it, so a project's handoffs, logs, plans and tickets share one name: the repository's main folder, also from a worktree, or the current folder outside a repository.
- `save` adds front matter to each file: the title, project, branch, commit, time and folder.
- Documents are never written inside a repository.
- To delete a document, delete its file.
- Version 0.1.0 saved into `logs`, `plans` and `tickets`. Documents left there still appear, under those folder names. Move them into `log`, `plan` and `ticket` to have them drawn with their layouts.

## Settings

| Environment variable  | What it changes                                            | Default                               |
| --------------------- | ---------------------------------------------------------- | ------------------------------------- |
| `CLAUDE_WORKDESK_DIR` | Where documents are saved                                  | `~/.claude/workdesk`                  |
| `CLAUDE_HANDOFFS_DIR` | Where the web app reads handoffs, as in the handoff plugin | `~/.claude/handoffs`                  |
| `WORKDESK_PORT`       | The port the web app listens on                            | `4747`                                |
| `WORKDESK_BROWSER`    | The command that opens an address in the browser           | `open` on macOS, `xdg-open` elsewhere |

## What save and check reject

A document that breaks a rule of its layout is not saved. `save` lists every problem and prints the layout, and the model fixes it and saves again. `check` applies the same rules to a file that is already saved.

- A first line that is not `# <title>`, or a title longer than 100 characters
- A missing, renamed, repeated or extra section, or sections out of order
- Text between the title and the first section, or a second `#` title line
- An empty section: a section with nothing to record must hold the single line `None.`
- `None.` written as a bullet, or beside other content
- A section the layout marks as numbered, such as `## To do` in a work log or `## Steps` in a plan, that is not a numbered list starting with `1.`
- A section whose text does not match what the layout allows. In a ticket: a story type other than `feature`, `bug` or `chore`, an estimate that is not a whole number, or a due date not written `YYYY-MM-DD`
- A placeholder from the template left in place
- A code fence that is never closed

Headings inside code fences are ignored, and `###` headings are allowed inside a section.

## Every command

```
workdesk open [page or file]
workdesk serve
workdesk stop
workdesk list [kind]
workdesk kinds
workdesk template <layout>
workdesk save <layout> < document.md
workdesk check <layout> <file>
workdesk install
workdesk update
workdesk uninstall
workdesk completions <fish|zsh|bash>
workdesk version
workdesk help
```

- `open` takes a saved file, or a path of the web app such as `/?kind=plan`. `serve` runs the web app in the terminal until you press Ctrl-C. `open` starts it in the background instead, and `stop` ends that one. `stop` only ends a process it can confirm is a workdesk web app.
- `update` runs `claude plugin marketplace update` and `claude plugin update` for a copy installed by Claude Code, and `git pull --ff-only` for a copy run from a checkout of this repository.
- From a checkout, the same commands are `plugins/workdesk/bin/workdesk <command>`.

## Limits

- The web app draws the markdown these layouts use: headings, lists, checklists, tables, code, bold, links and quotes. Anything else is shown as plain text.
- It has no search and cannot edit or delete a document.
- `open` knows how to start a browser on macOS and Linux. Elsewhere, set `WORKDESK_BROWSER`.
- A web app left running keeps the page code it started with. After changing `scripts/` in a checkout, run `workdesk stop` and open it again.
- The zsh completions are checked for syntax only, not by completing in a real zsh.

## Tests

```
node --test tests/workdesk.test.mjs
claude plugin test .
```

The first covers the command, the web app, and the layouts and skills of `work-log` and `ticket`. The second covers `/workdesk:open` in `hooks/register.tsx`.
