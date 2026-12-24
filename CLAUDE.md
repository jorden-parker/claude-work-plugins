# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repository is

A Claude Code plugin marketplace (`.claude-plugin/marketplace.json`) with one plugin, `plugins/workdesk`. It writes up work as markdown documents in fixed layouts (handoffs, plans, work logs, ticket drafts, reviews, PR guides, day records, goals, progress reports, epics, cleaned-up context documents, voice profiles, drafts) and shows them in a local web app.

The plugin is installed and updated on another machine with `install.sh`, piped from GitHub into `sh`. Keep that script POSIX `sh`, and remember that an installed plugin never runs `npm install`.

When a plugin leaves the marketplace, add its name to `OLD_PLUGINS` in `install.sh`, so the installer uninstalls it.

## Rules for anything added to workdesk

Every kind of document must work the same way as the kinds already there. Nothing is built for one kind only.

- A kind is two files: `layouts/<kind>.json` and `skills/<kind>/SKILL.md`. The skill's `name` is the kind, so the command is `/workdesk:<kind>`. Copy an existing skill, such as `skills/plan/SKILL.md`, and keep its steps and wording: save with `workdesk save`, check an edited file with `workdesk check`, and the paragraph on writing the file by hand when the `workdesk` command cannot run.
- Every kind has the picker and the `#` reference. `/workdesk:pickup <kind>` opens a list to pick from, `/workdesk:build` typed alone opens the same list for plans, `#<kind>:<id>` in a message loads the document as reference, and typing `#` lists the saved documents to complete from. A completed reference carries the whole id, so it names exactly one document.
- The picker and the `#` reference live in `hooks/register.tsx` and know nothing about any one kind: they read `workdesk list` and `workdesk show <kind> <id>`. When something new cannot be reached through those two commands, extend the commands. Do not add a second picker, a second reference syntax or a hook for one kind.
- One document names another as `#<kind>:<id>` in plain text, the same reference a message uses. `scripts/api.mjs` gives each section the pages of the saved documents it names (`links`), and the web app draws them as links. A whole id is also found in another project: every lookup of a reference goes through `findReferencedDocument` in `scripts/documents.mjs`. Do not add another way to link documents.
- Every kind can hold screenshots, written `![What it shows](<path>)`. `save` and `check` copy the file into a folder beside the document with the document's id as its name, `scripts/api.mjs` gives each section their addresses (`images`), and `workdesk show` prints an `Image:` line for each. Every writing skill has the same `### Screenshots` section. A document that names a picture file without showing it is refused, unless git keeps the file. Do not add another way to embed a file.
- Each command has one job. `/workdesk:plan` decides the steps and never does them. `/workdesk:build` does them and never changes them. `/workdesk:handoff` records where the work stopped: it ticks a saved plan's finished steps and names the plan in its first next step, in one line. `/workdesk:pickup` carries on a handoff: it never loads the plan the handoff names, and tells the user to type `/workdesk:build`. `/workdesk:tidy` links a saved plan. No command but plan makes a plan or offers one. When something new seems to need two of these jobs, name the other command instead of doing its job.
- `/workdesk:build` carries out a saved plan. Its skill sets `model: sonnet`, which Claude Code applies only when the user types the command, so `disable-model-invocation` is set and the plan skill tells the user to type it. `agents/hard-step.md` does one step marked `Needs judgement:` on Opus and never touches the plan. The build session runs each check itself, ticks, and puts an after screenshot under each step that changed what a person sees. The plan skill writes the mark and the build skill reads it: change both. A build that itself runs on Opus or Fable does its hard steps itself: the build skill says so, and the `agent.spawn` hook in `hooks/register.tsx` refuses `workdesk:hard-step` there by the parent's model. The same hook keeps the subagent out of the background, because the skill's `model` lasts for one turn and the rest of the build would come back on the session's model. Like pickup, build never makes a plan or changes its steps.
- A plan rests on proven facts and has steps a small model could do. The plan skill proves each fact before it writes a step, asks the user only what is theirs to decide, and has `agents/plan-reader.md` read the saved plan on Haiku and report what it would have to guess. `isReadyToBuild` in the layout makes `save` and `check` refuse an unticked step that only reads or decides, that has no `Done when:`, or that reads a file that is not there. A build that finds a fact wrong stops and names `/workdesk:plan`. `/workdesk:plan simplify` makes a saved plan again from proven facts and saves it with `--replaces`, while `/workdesk:tidy` only changes how a plan reads. When a plan still goes wrong, make the facts or the steps stricter. Do not add more kinds of detail under a step.
- Do not give the routine steps to subagents. Measured on 2026-12-22 on an eight-step plan, one subagent for each step cost more than doing all of it on Opus, because each one starts by reading everything again.
- A saved handoff never gets new steps in place. A session that works from a checklist only ticks it, puts a screenshot of the result under a ticked item, writes what is left of an item as `- [ ]` subtasks under it, and corrects the section that says where the work stands, so that it never contradicts the ticks. That section is `## Current state` in a handoff and `## Summary` in a work log. The rule is in the `### Tick each item when it is done` section and in the pickup skill: change both, and name the section there when a new kind has one. `/workdesk:handoff` then saves a new handoff with `workdesk save --replaces <id>`, which writes `replaces` in the new file's front matter and leaves the earlier file as it was. `workdesk list`, the picker and the web app's list leave a replaced document out, and `list --history` and the newer document's page show it. `--replaces` works for every kind. Do not add another way to keep versions, and never delete or overwrite the earlier file.
- Every kind can be archived, only by the user and only in the web app: with the button on the document's page, or by ticking several in the list. It adds an `archived` line to the front matter and leaves the file where it is, because moving the file would break its links and screenshots and bring the version it replaced back into the lists. Everything that lists documents asks `isActive` in `scripts/documents.mjs`, which leaves out replaced and archived documents. Do not add a command or a skill that archives.
- Every kind has a change log. `recordChanges` in `scripts/changes.mjs` compares a document with its text as last seen, in `.changes` in the workdesk folder, and adds what changed. `save`, `list`, each change made in the web app and each opened page call it, so an edit made by any tool is noticed. It never throws. Do not write to the log from a skill or for one kind.
- Every document has a pal, drawn by `app/src/components/paper-pal.tsx`. The document's address picks its shape and eyes, the layout's `tone` its colour, and `moodOf` in `app/src/lib/paper-pal.ts` its face, from the progress and the archived mark. Always pass `documentAddress(...)` or a link's `href` as its `seed`, so that a document looks the same everywhere. Do not draw a pal for one kind. A pal is hidden from screen readers, so what its face says must also be written as text.
- A look is a theme and a mode, kept in `data-theme` and `data-mode` on `<html>` by `app/src/lib/look.ts`. A theme is an entry in `THEMES` there, a `[data-theme="…"]` block in `globals.css` that sets its colours once with `light-dark()`, its fonts, radius and desk pattern, and, if it has one, a headgear in `paper-pal.tsx`. Components use the tokens (`bg-card`, `text-muted-foreground`, `--ds-*`, `font-heading`) and never a fixed colour or a test for one theme. Text must reach a contrast of 4.5:1 in both modes of every theme.
- A section's `emphasis` and its checklist decide how the sheet draws it: `lead` is larger, `attention` a sticky note, `reference` a folder, a checklist a trail. Do not style a section by its name or its kind.
- Nothing on a page may be cut off or need sideways scrolling. A table's cells carry their column's name (`labelTableCells` in `app/src/lib/markdown.tsx`), and `table-frame` in `globals.css` turns each row into a list when the columns do not fit. `pairShortSections` in `app/src/lib/sheet-layout.ts` decides from a section's content which two share a row on a wide screen.
- `Step <number>` in a document's text links to that step of its numbered checklist, and `app/src/lib/time-left.ts` adds up the estimates written in the steps, such as `(about 20 minutes)`. The plan and log skills ask for both: change them together.
- A document belongs to the project it is filed under, and to each repository named in a section whose layout sets `isRepositoryList`, which is `## Repositories` in an epic. `listDocuments` applies it, so `list`, `show`, the picker and `#` find an epic from all of its repositories. Do not copy a document into a second project.
- `/workdesk:epic` records context and `/workdesk:context` cleans up a raw document. The epic skill runs the context skill for a raw file and names the result as `#context:<id>`. It never cleans one up itself, and never says where the work stands.
- A kind that belongs to no project sets `filedUnder` in its layout, as voice does with `Workdesk`. `saveDocument` files it there, `listDocuments` shows it in every project, and `refileDocuments` moves the documents saved under a project before, with their screenshots and change log. `save`, `list`, `show`, `tidy` and the app's first page run it. `check` and `open <file>` do not, because the move would break the path they were given. Do not move documents in any other way.
- `/workdesk:voice` learns how the user writes, from their work and not from personal repositories, and `/workdesk:draft` writes from it. It collects texts only when no profile is saved or the user asks for it, and otherwise works from the saved profile. Notes about how someone writes, such as from another computer, are a file the user gives the command, which merges them into the saved profile once. This repository is public: never put such notes, or anything else about a person, in it. The draft skill runs the voice skill when no profile is saved, and sends a correction of the tone there. Both read `skills/draft/signs-of-ai-writing.md`: keep that list in this one file, in our own words. A document for another project than the session's is saved with `workdesk save --in <folder>`.
- `/workdesk:setup` asks the user questions and hands each answer to the command that saves it. It never calls `workdesk save`. When something new needs setting up, add a part to it that runs that thing's own command.
- Finished items are ticked in the file. The plan, handoff and log skills hold the same `### Tick each item when it is done` section, word for word: change all three. `hooks/register.tsx` remembers the checklists a session opened and, on `classic.Stop`, sends Claude back once when it did work and none of them changed. It compares the progress that `workdesk list` prints, so it works for every kind. What `workdesk:plan-reader` runs is not counted as work, because it only tests a plan. Do not add a check for one kind.
- A list of things to do or to read is a checklist: the section sets `isChecklist` in the layout and each item is written `- [ ]`.
- A checklist whose items people refer to by number sets `isNumbered` beside `isChecklist`: plan, handoff and log. `numberSteps` in `scripts/documents.mjs` writes the missing numbers as `- [ ] 1. ` on `save`, `check` and `tidy`, and a wrong number is refused. Do not number a checklist in a skill or in the web app.
- A step may depend only on steps above it. `save` and `check` refuse a `Depends on:` that names the step itself, a step that is not there or an unticked step further down, and steps that wait for each other. A ticked step is never refused for its place, so a plan saved before this rule still passes once it is built. `stepDependenciesOf` reads those lines, and the web app's highlight uses its answer. The handoff and plan skills hold the same `### The order of the steps` section, word for word: change both.
- Nothing a person reads may look untidy. Every writing skill holds the same `### Names, spelling and grammar` section, word for word: change all of them. A layout whose title is a name sets `isTitleCased`, and `save` and `check` refuse another title: epic and context. The web app shows a project through `projectNameOf` in `app/src/lib/project-name.ts` and never as the bare folder name. Addresses, files and commands keep the folder name.
- Handoffs and plans never quote the user. Their skills hold the same `**Never quote the user.**` rule, and the tidy skill rewrites saved documents that break it: change all three.
- Add the new kind to `KINDS` and `FOLDER_OF_KIND` in `tests/workdesk.test.mjs`, to the list of kinds in `skills/pickup/SKILL.md`, to the command tables in both READMEs, and to the description in `.claude-plugin/marketplace.json`.

## Commands

Run from the repository root. This is the full set of checks:

```
node --test plugins/workdesk/tests/workdesk.test.mjs
claude plugin test plugins/workdesk
claude plugin validate .
claude plugin validate plugins/workdesk
npm --prefix plugins/workdesk/app test
npm --prefix plugins/workdesk/app run build && git diff --exit-code plugins/workdesk/web
bash tests/install.test.sh
```

One test at a time:

```
node --test --test-name-pattern "<part of the test's name>" plugins/workdesk/tests/workdesk.test.mjs
npm --prefix plugins/workdesk/app test -- -t "<part of the test's name>"
```

`claude plugin test <folder>` has no filter: it runs every `*.test.ts` and `*.test.tsx` under the folder.

Type-check a hooks module with `plugins/workdesk/app/node_modules/.bin/tsc -p plugins/workdesk`. It needs `plugins/workdesk/.claude-plugin/types/`, which is generated and ignored by git. Claude Code writes it when it loads the plugin from this folder (`claude --plugin-dir plugins/workdesk`).

The web app has `npm run dev` (live reload, `/api` sent to a Workdesk server on port 4747) and `npm run lint` (oxlint), both run in `plugins/workdesk/app`.

## How workdesk fits together

- **The command.** `bin/workdesk` starts `scripts/workdesk.mjs`, a Node CLI with no dependencies. Claude Code puts `bin/` on the PATH, so skills call `workdesk` by name. `scripts/documents.mjs` holds layouts, kinds, storage and the checks `save` and `check` apply. `scripts/changes.mjs` keeps the change logs. `scripts/api.mjs` builds the JSON the web app reads.
- **Documents.** Each is a markdown file at `~/Documents/Workdesk/<Folder>/<project>/<YYYY-MM-DD>-<HHMMSS>-<slug>.md`. The file name without `.md` is the id. The project is the repository's folder name. `<Folder>` comes from the layout's `pluralLabel`. A kind exists for `list` and `show` once its folder exists, so a kind with nothing saved yet is reported as not a kind. `handoff` is the one kind that is always known.
- **Saving never depends on the web app.** `save` and `check` open the document's page themselves. When the app cannot start they still exit 0 and print `Not opened in the app:`. `--no-open` skips opening. Skills never call `workdesk open` after a save.
- **The web app.** The source is `app/` (Next.js App Router as a static export, Tailwind, shadcn). Its built files are in `web/` and are committed, because nothing is built at install time. `workdesk serve` serves `web/` and `/api` on `127.0.0.1:4747`. Change `app/`, run the build, and commit `app/` and `web/` together. Read `plugins/workdesk/app/AGENTS.md` before touching Next.js code.
- **The hooks module.** `hooks/hooks.json` names `hooks/register.tsx`. The values it keeps in `$.state` are declared in `types/index.d.ts`, which `plugin.json` names under `types`.

`plugins/workdesk/README.md` has every command, the fields of a layout file, the settings and the limits.

## Traps

- Only hooks tests may be named `*.test.tsx`. The web app's tests are `*.spec.tsx`, because `claude plugin test` would otherwise try to run them as hooks tests.
- `app/src/app/globals.css` starts with `@import "tailwindcss" source("..")`. Without it Tailwind reads the skill files, turns words such as `block` into CSS classes, and changes `web/`.
- The build sometimes writes the tags in the head of `web/index.html` in another order, with nothing changed in `app/`. Build again: the difference goes away.
- The server serves only the file types in `WEB_FILE_CONTENT_TYPES` in `scripts/workdesk.mjs`. A build that adds another type needs it added there.
- A web app left running keeps the server code it started with. After changing `scripts/`, run `workdesk stop` before testing by hand.
- The server's security policy refuses `style` attributes written in the built HTML, and `data:` images. A component that is part of the built page (the header, the loading page) styles with classes only. `style` props are fine in what React draws after the documents load.
- Tests point the command at a scratch folder with `CLAUDE_WORKDESK_DIR`, `WORKDESK_PORT` and `WORKDESK_BROWSER`. A test that starts the server stops it in `t.after` with `cwd: tmpdir()`, or the server outlives the test.
- `claude plugin install` reports "already installed" and exits 0 without updating. `install.sh` runs `claude plugin update` as well for that reason.
- `claude plugin uninstall` refuses a plugin that is enabled at project or local scope unless `--scope` names it. `install.sh` tries all three scopes, and prints what Claude Code answered for any plugin it could not remove. Never send a step's output to `/dev/null` when its failure would otherwise go unseen.
- Under `curl | sh` the script is the standard input. Every `claude` and `loco` call in `install.sh` reads from `/dev/null`, so a command that reads its input cannot swallow the rest of the script.
- `tests/install.test.sh` runs the installer against fake `claude` and `loco` commands. It does not prove what the real commands do: check that in a scratch `HOME` and `CLAUDE_CONFIG_DIR`.
- The test sandbox keeps the real `PATH` behind its own `bin`. Give it a fake of every command `install.sh` calls, or a test run reaches the real one, as it would the real `loco`.
- `install.sh` does the same inside loco when `loco` is on the PATH, because loco keeps its own plugins. `loco plugin` has no `list`, so the installer reads loco's own files to find the old plugins and the version of `workdesk`: `plugins/installed_plugins.json` and `.claude/settings.local.json` under `~/.loco/claude-code`, or under `~/.config/loco/claude-code` for a loco from before its home moved.
- loco holds two copies of a plugin, one at local scope and the one a session loads at user scope. A loco older than its commit `a3857ee` changes only the first. The installer therefore never trusts loco's exit code: it reads the records again after each step and fails when an old plugin or an older version is still there.
