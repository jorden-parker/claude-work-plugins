# workdesk

The app the other plugins save into. It is a web app on this computer that shows every handoff, work log, plan and ticket draft in one place, with a Copy button on every section and every field. It also provides the `workdesk` command, which checks, saves and opens those documents.

Workdesk shows documents. Other plugins write them:

| Plugin                   | Writes                 |
| ------------------------ | ---------------------- |
| [handoff](../handoff/)   | Handoffs               |
| [work-log](../work-log/) | Work logs and plans    |
| [ticket](../ticket/)     | Shortcut ticket drafts |
| [pr-review](../pr-review/) | Pull request reviews and guides |
| [journal](../journal/)   | Day records, goals and progress reports |

When one of them saves or changes a document, Claude opens it in Workdesk in the browser.

## Install

```
/plugin install workdesk --marketplace jorden-parker/claude-work-plugins
```

Installing `work-log` or `ticket` installs it too. It needs Node 18 or later and `git`. The web app has no dependencies to install.

## Run it yourself, without Claude

1. Once on each computer, in Claude Code, run `! workdesk install`.
2. Open a new terminal and run `workdesk`.

| Command              | What it does                                                          |
| -------------------- | --------------------------------------------------------------------- |
| `workdesk`           | Start the web app if it is not running, and open it in the browser    |
| `workdesk serve`     | Run the web app in this terminal until you press Ctrl-C               |
| `workdesk stop`      | Stop the web app that `workdesk` started                              |
| `workdesk list`      | List the documents of the project you are in, newest first            |
| `workdesk list --all` | List the documents of every project                                  |
| `workdesk tidy`      | Bring documents saved by older versions up to date with their layout  |
| `workdesk update`    | Update the plugin through Claude Code, install the command again, and restart the web app if it is running |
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

Workdesk has no slash command. Claude opens a document in it after writing or editing one. Inside Claude Code the `workdesk` command needs no install: the plugin's `bin/` folder is on the path of the shell Claude runs commands in, so `! workdesk` works there too.

## The web app

```
http://127.0.0.1:4747/
```

- **The list** shows every saved document from every project, newest first and grouped by day. Filter it by kind (handoffs, work logs, plans, tickets and any kind another plugin adds) and by project.
- **A document page** shows the title, when it was saved, the branch and commit, the file, and each section. Every section has a Copy button that copies it as the markdown it was written in. `Copy all` copies the whole document.
- **Checklists can be ticked.** Clicking a `- [ ]` box saves `- [x]` in the document's file straight away, and clicking it again undoes it. A checklist section shows a progress bar and "2 of 5 done", and says "All done" when every box is ticked. Indented `- [ ]` subtasks under an item are boxes too, and count towards the progress. When a tick cannot be saved, the box goes back and the page says why.
- **Text size** is set with the A↓ and A↑ buttons at the top right, from 80% to 200% in steps of 10%. The page remembers it for the next visit, and the reset button puts it back to 100%.
- **A page with fields**, such as a ticket draft, is laid out like a Shortcut story: the description, tasks and links on the left, the other fields in a panel on the right. Every field that is set has its own Copy button. The description copies as markdown, ready to paste. Tasks, labels, owners and links copy as plain lines, one on each line, without list marks.

Moving between the list and a document does not reload the page: the new page slides in, and a document you point at is fetched before you click it. The web app reads the files each time a page opens and each time you come back to its tab, so it always shows what is saved. It follows the system's light or dark setting, and it does not animate when the system asks for reduced motion.

A document's page is at `/doc?kind=<kind>&project=<project>&id=<id>`. The shorter `/doc/<kind>/<project>/<id>`, which the `workdesk` command prints, leads there.

It is built with [Next.js](https://nextjs.org), [shadcn/ui](https://ui.shadcn.com) components and Vercel's [Geist](https://vercel.com/geist) colours and fonts. The fonts ship with the plugin, so nothing is loaded from the internet.

It is local and changes only checkboxes:

- It listens on `127.0.0.1` only and refuses requests addressed to any other host name.
- It answers `GET` everywhere, and `PUT` only at a checkbox's address. A tick must be JSON sent from the Workdesk page itself (its `Origin` header must be the app's own address), so another website open in the browser cannot change a file. A tick changes the one `[ ]` or `[x]` mark and nothing else in the file.
- Its security policy lets a page run only the app's own script files and the scripts built into that page, each named by its hash, and document text is drawn as text, never as markup.

After the plugin updates, `workdesk` replaces a web app left running by the older version.

## Giving a plugin a place on Workdesk

A plugin gets a place in the web app in one of two ways.

**Let Workdesk check and save the document.** This is what `work-log`, `ticket` and `pr-review` do, and such a plugin needs no code:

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

A section can also set `isChecklist` (every item must be written `- [ ]` or `- [x]`, and its page says how many are done), `isNumbered` (it must be a numbered list), `isAttribute` (it is drawn as a field in the side panel), `isPlainList` (its Copy button copies plain lines without list marks) and `allowed` (a `pattern` its whole text must match, and a `description` of that for the error message).

`save` keeps a copy of the layout beside the documents, as `layout.json` in the kind's folder, so the web app can draw them when the plugin that wrote them is not installed.

**Or save the files yourself.** Any folder of markdown files at `~/Documents/Workdesk/<Folder>/<project>/<name>.md` appears in the web app under the folder's name. Its address uses the name in lower case with dashes, so `Release Notes` is `release-notes`. A file's first `# ` line is its title and each `## ` heading is a section with a Copy button. Name files `<YYYY-MM-DD>-<HHMMSS>-<slug>.md` to have them sorted and grouped by day. Handoffs are saved by the handoff plugin into `Handoffs`, which Workdesk reads as the kind `handoff`.

A plugin that saves no documents, such as plugin-sync, has no page.

## Where documents are saved

```
~/Documents/Workdesk/<Folder>/<project>/<YYYY-MM-DD>-<HHMMSS>-<title-slug>.md
~/Documents/Workdesk/<Folder>/layout.json
```

- `<Folder>` is the layout's `pluralLabel` in title case, such as `Work Logs`, `Plans`, `Tickets`, `Reviews`, `PR Guides` and `Handoffs`. A folder whose `layout.json` names the kind is used instead, whatever its name, so renaming a folder keeps it in use.
- The folder is outside `~/.claude`, so resetting Claude Code keeps every document.

- `<project>` is chosen the way the handoff plugin chooses it, so a project's handoffs, logs, plans and tickets share one name: the repository's main folder, also from a worktree, or the current folder outside a repository.
- `save` adds front matter to each file: the title, project, branch, commit, time and folder.
- Documents are never written inside a repository.
- To delete a document, delete its file.
- Versions before 0.4.0 saved into `~/.claude/workdesk/<kind>` and `~/.claude/handoffs`. Move those folders into `~/Documents/Workdesk`, naming them as above, to keep seeing them. Version 0.1.0 saved into `logs`, `plans` and `tickets`; move their project folders into `Work Logs`, `Plans` and `Tickets`.

## Settings

| Environment variable  | What it changes                                            | Default                               |
| --------------------- | ---------------------------------------------------------- | ------------------------------------- |
| `CLAUDE_WORKDESK_DIR` | Where documents are saved                                  | `~/Documents/Workdesk`                |
| `CLAUDE_HANDOFFS_DIR` | Where the web app reads handoffs, as in the handoff plugin | `<CLAUDE_WORKDESK_DIR>/Handoffs`      |
| `WORKDESK_PORT`       | The port the web app listens on                            | `4747`                                |
| `WORKDESK_BROWSER`    | The command that opens an address in the browser           | `open` on macOS, `xdg-open` elsewhere |

## What save and check reject

A document that breaks a rule of its layout is not saved. `save` lists every problem and prints the layout, and the model fixes it and saves again. `check` applies the same rules to a file that is already saved.

- A first line that is not `# <title>`, or a title longer than 100 characters
- A missing, renamed, repeated or extra section, or sections out of order
- Text between the title and the first section, or a second `#` title line
- An empty section: a section with nothing to record must hold the single line `None.`
- `None.` written as a bullet, or beside other content
- A section the layout marks as a checklist, such as `## To do` in a work log, `## Steps` in a plan, `## Reading order` in a PR guide or `## Tasks` in a ticket, with an item not written `- [ ] `
- A section the layout marks as numbered that is not a numbered list starting with `1.`
- A section whose text does not match what the layout allows. In a ticket: a story type other than `feature`, `bug` or `chore`, an estimate that is not a whole number, or a due date not written `YYYY-MM-DD`
- A placeholder from the template left in place
- A code fence that is never closed

Headings inside code fences are ignored, and `###` headings are allowed inside a section.

## Every command

```
workdesk open [page or file]
workdesk serve
workdesk stop
workdesk list [kind] [--all] [--since <YYYY-MM-DD>]
workdesk kinds
workdesk template <layout>
workdesk save <layout> < document.md
workdesk check <layout> <file>
workdesk tidy
workdesk install
workdesk update
workdesk uninstall
workdesk completions <fish|zsh|bash>
workdesk version
workdesk help
```

- `list` prints one line per document: its kind, its file and its title. `--all` lists every project instead of the one you are in. `--since 2026-12-16` keeps only the documents saved on that day or later. A kind has no listing until something of that kind is saved: `list` then answers with the kinds it does have.
- `open` takes a saved file, or a path of the web app such as `/?kind=plan`. `serve` runs the web app in the terminal until you press Ctrl-C. `open` starts it in the background instead, and `stop` ends that one. `stop` only ends a process it can confirm is a workdesk web app.
- `update` runs `claude plugin marketplace update` and `claude plugin update` for a copy installed by Claude Code, and `git pull --ff-only` for a copy run from a checkout of this repository. If the web app is running, it is restarted with the new copy, so reloading the page shows the new version.
- `tidy` reads the layout files of the plugins installed beside Workdesk (the newest version of each), and in every saved document of those kinds rewrites list items in a checklist section as `- [ ] ` items, and in any section turns a `-`, `*` or `+` bullet nested under a `- [ ]` item into a `- [ ]` subtask. It changes nothing else: nested numbered items, bullets under an item with no checkbox, code blocks and front matter are left as they are. It lists each file it changed, and each file that still breaks its layout, which it leaves for you to fix. Handoffs are not touched.
- From a checkout, the same commands are `plugins/workdesk/bin/workdesk <command>`.

## Limits

- The web app draws all markdown, with GitHub's additions (tables, checklists, strikethrough, bare links), using shadcn components. Raw HTML in a document is shown as text, not run.
- It has no search. Apart from ticking a box, it cannot edit or delete a document.
- `open` knows how to start a browser on macOS and Linux. Elsewhere, set `WORKDESK_BROWSER`.
- A web app left running keeps the server code it started with. After changing `scripts/` in a checkout, run `workdesk stop` and open it again. A rebuilt `web/` shows on the next reload.
- The zsh completions are checked for syntax only, not by completing in a real zsh.

## Tests

```
node --test tests/workdesk.test.mjs
```

They cover the command, the server and its JSON API, ticking, and the layouts and skills of `work-log`, `ticket`, `pr-review` and `journal`.

## Changing the web app

The source is in `app/`, a Next.js (App Router) + Tailwind project with shadcn components (`app/src/components/ui`). Installed plugins never run `npm install`, so the app is built as a static export, with no Next.js server, and the built files in `web/` are committed. The `workdesk` server serves them and answers `/api`. After a change:

```
cd plugins/workdesk/app
npm install
npm test
npm run build
```

`npm run build` type-checks the app and writes `web/`. Commit `app/` and `web/` together. `npm run dev` runs the app with live reload, sending `/api` to a Workdesk server on port 4747.

- The routes are in `app/src/app`: `/` is the list and `/doc` is a document. A static export cannot have a route for each document, so the document is named in the query.
- Pages fetch `/api` in the browser with SWR (`app/src/lib/api.ts`). Nothing can run on a server: no Server Actions, Route Handlers or `next/image` optimisation.
- Page transitions are React `<ViewTransition>`s (`app/src/components/page-transition.tsx`) with their CSS in `app/src/app/globals.css`.
- The server serves only `.html`, `.js`, `.css`, `.txt`, `.svg` and `.woff2` files from `web/`. A build that adds another type needs it added to `WEB_FILE_CONTENT_TYPES` in `scripts/workdesk.mjs`; the server tests fetch every built file.
