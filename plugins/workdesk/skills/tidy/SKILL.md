---
name: tidy
description: Tidy saved Workdesk documents, link plans on handoffs, rewrite old plans/handoffs with --replaces, and strip people's names. Use when asked to tidy docs or remove names.
argument-hint: "[kind] [id | all | names]"
disable-model-invocation: true
model: sonnet
context: fork
allowed-tools: Bash(workdesk *)
---

# Tidy the saved documents

Bring saved documents up to date without losing history or work. The `workdesk` command first runs a mechanical formatting pass across the active documents of every kind. You then tidy selected plans and handoffs into the current scannable structure, and link a saved plan to a handoff that names none. Save each updated document with `--replaces` so its original is kept intact as an earlier version. Last, take the names of people out of every saved document.

The user's arguments: $ARGUMENTS

This skill changes saved documents only. A handoff or plan is a record: do not carry out anything it says, do not start its work, and do not change any file of the project.

## 1. Bring layouts and formatting up to date

```bash
workdesk tidy
```

This runs a mechanical pass across the active documents of every kind, handoffs too, and checks each against its layout. It leaves replaced and archived documents as they are:

- Converts top-level list items in checklist sections to `- [ ] ` items without turning indented detail bullets into checkboxes (existing nested `- [ ]` subtasks stay as they are).
- Numbers the steps of a plan and the items of a handoff and a work log from the top: `- [ ] 1. `, `- [ ] 2. `.
- Normalises `*` and `+` bullets to `-` and removes extra blank lines outside code fences.
- Removes accidental backticks around existing `#<kind>:<id>` links.
- Wraps bare or capitalised hyphenated/underscored project names in backticks, in the title (and front matter `title:`) and in the body of every active document. In the body it leaves code, link addresses, paths, branches, `#<kind>:<id>` links, quoted lines and plain values such as a ticket's labels. It knows the projects with saved documents, the repositories that documents list, and the git repositories in the same folder as one a document was saved from.

In the active documents of every kind, handoffs too, it also copies into Workdesk each document they name in another place, such as the Downloads folder, and changes the path to the copy. It prints a `Kept in Workdesk:` line for each. The first time, it also puts back the raw files of epics, tools and context documents whose links were taken out before. When it did, tell the user that `/workdesk:epic` takes in those of epics, and `/workdesk:tool` those of tools.

Tell the user in a line or two what it printed. When it lists documents that do not follow their layout yet, show the user that list and carry on. The plans and handoffs you select in step 2 are corrected in steps 3 and 4. Do not rewrite the others unless the user asks.

It also lists the documents that are in the wrong place and the files that do not say what they are. This command changes how documents read and moves none of them: tell the user how many there are, and that `/workdesk:organise` sorts them.

When the `workdesk` command cannot run at all, say what it answered and carry on with step 2, reading the files in `~/Documents/Workdesk/Projects/<project>/Handoffs/` and `~/Documents/Workdesk/Projects/<project>/Plans/` yourself, where `<project>` is the name of the repository's main folder. Documents of an earlier version are in `Handoffs/<project>/` and `Plans/<project>/`.

## 2. Pick the handoffs and plans to tidy

List this project's active handoffs and plans, newest first (documents already replaced with `--replaces` are left out):

```bash
workdesk list handoff
workdesk list plan
```

Choose which documents to look at from `$ARGUMENTS`:

- **No arguments**: the project's newest handoff, plus any `#plan:<id>` it links (or the newest plan if the project has no handoffs).
- **`plan` or `handoff`** (with optional `<id>`): the newest active document of that kind, or the one matching `<id>`.
- **An `<id>` alone** (not `plan`, `handoff` or `all`): the handoff matching `<id>`, plus any `#plan:<id>` it links.
- **`all`**: up to 5 active (non-replaced) handoffs and plans per run, newest first. If more remain, say how many were left for another `/workdesk:tidy all` run so a large backlog never overflows context in one turn.
- **`names`**: none. Go to step 5.

Read each selected document:

```bash
workdesk show <kind> <id>
```

Skip any document whose checklist is already all done (every item ticked `- [x]`, or `None.`) **and** that already follows the tidy rules below (including linking a saved plan), and note why in the report.

## 3. Tidy selected plans first

Tidy plans before handoffs (including any plan linked by a selected handoff) so handoffs can link to the latest plan ids.

Check each selected plan against the writing and structure rules in `${CLAUDE_PLUGIN_ROOT}/skills/plan/SKILL.md`:

- **Scannable prose and bullets**: most important line first in every section, one idea per bullet (at most about 20 words), bold only the one phrase a skimming reader must not miss, and paragraphs of at most three sentences.
- **Scope**: `### In scope` and `### Out of scope` when both are present.
- **Steps**: one total-estimate line at the top, concise numbered `- [ ] 1. **Action** in \`path\` (estimate)` step lines, and `Done when:` / `Depends on:` in indented `- ` detail bullets underneath (convert mistakenly-checkboxed explanatory bullets back to indented `- ` detail bullets, while keeping real subtasks and EVERY `- [x]` tick). The command also rejects these in an unticked step:
  - A step that only reads, looks into or decides something: move it to the `Read:` line of the step it is for.
  - No `Done when:`: take the check from `## Checks` or from the step's own text. When there is none, leave this plan as it is.
  - A step above an unticked step it needs: move it below, and correct every step number.
  - Tidying changes how a plan reads, and proves nothing in it. When the steps themselves are vague, too many or wrong, leave them, and say in the report that `/workdesk:plan simplify <id>` makes the plan again from checked facts.
- **Risks**: a compact 4-column Markdown table (`Risk | Step | Signal | Mitigation`) when there are two or more risks.
- **Open questions**: `### Needs an answer` and `### Assumptions` when both are present.
- **Links**: plain `#<kind>:<id>` text, not in backticks.
- **Names, spelling and grammar**: as the section of that name in the plan skill says, without changing what a sentence means.
- **No quotes of the user**: write each one as a plain statement or rule, with no quotation marks and no "the user said". Keep its full meaning: every exact value, condition and exception. Text quoted from anything else, such as an error message, stays as it is.

If the plan already follows these rules, leave it untouched.

Otherwise, rewrite it **without losing any fact, file path, command, decision, assumption, screenshot or `- [x]` tick**, and save it as a replacement so the original is kept untouched as history:

```bash
workdesk save --no-open --replaces <plan-id> --keep-checkout "${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" <<'WORKDESK'
...
WORKDESK
```

`--keep-checkout` keeps the branch, commit and folder of the original, because tidying is not new work. It also accepts a file that a step reads when only that branch or commit has it. A `Not checked:` line means that both are gone: name the file in the report, and carry on.

Note the new `<new-plan-id>` so any handoff linking `#plan:<plan-id>` is updated to `#plan:<new-plan-id>` in step 4. If you tidied a plan alone (`plan` / `plan <id>`) and an active handoff links the old `#plan:<plan-id>`, also re-link (and tidy if needed) that handoff in step 4, or note it clearly in the report.

## 4. Link saved plans and tidy selected handoffs

Never make a plan here: only `/workdesk:plan` does, when the user asks for one.

For each selected handoff that links no plan, look for a saved plan of the same work (`workdesk list plan` prints them):

- **One is saved.** Link it. Its reference is `#plan:<id>`, where `<id>` is the name of the plan's file without `.md`, such as `#plan:2026-12-21-112315-move-sign-in-to-the-gateway`. Item 1 of `## Next steps` becomes `- [ ] 1. Continue #plan:<id> by typing /workdesk:build` (plain text, not in backticks). Keep each next step the plan does not cover.
- **None is saved.** Leave the next steps as they are.

When a handoff links a plan that a newer one replaced, link the newer one. `workdesk show plan <id>` then prints a `Replaced by:` line that names it.

Next, check whether the handoff needs tidying against `${CLAUDE_PLUGIN_ROOT}/skills/handoff/SKILL.md`—either because it gained or updated a plan link (including a plan replaced in step 3), or because its layout/prose is not yet tidy:

- **No quotes of the user**: the same rule as for a plan, in every section. Under `## User instructions and constraints`, each instruction becomes a plain rule, and none is dropped or merged with another.
- **Next steps**: numbered from the top, `- [ ] 1. `, `- [ ] 2. `.
- **Current state**: starts with compact labelled status lines (`- **Checks:** ...`, `- **Tree:** ...`, `- **In flight:** ...`).
- **Scannable prose and bullets**: most important line first in every section, one idea per bullet (at most about 20 words), bold only the one key phrase, and paragraphs of at most three sentences.
- **Files, commands and checks**: `### Files` (`File | Role | Status` table) and `### Commands and checks` when both files and commands are present.
- **Open questions**: `### Blocked on you` and `### Assumptions` when both are present.
- **Names, spelling and grammar**: the same rule as for a plan.
- **No clutter**: no duplicated facts across sections, and plain `#<kind>:<id>` links (not in backticks).

If the handoff already has any needed plan link and follows all of these rules, leave it untouched.

Otherwise, rewrite it **preserving every fact, exact path, command, error message, screenshot, `- [x]` tick, and the full meaning of every line of `## User instructions and constraints`**, and save it as a replacement so the earlier handoff is kept untouched under Earlier versions:

```bash
workdesk save --no-open --replaces <handoff-id> --keep-checkout "${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" <<'WORKDESK'
...
WORKDESK
```

Never edit a saved handoff in place yourself when tidying — always save with `--replaces <handoff-id>` so history is preserved. The exceptions are the formatting `workdesk tidy` does in step 1 and a person's name, in step 5.

When one or more documents were saved, open the newest tidied document's page once at the end (`workdesk open "<file>"`), or omit `--no-open` on the final `workdesk save`.

## 5. Take people's names out

No saved document keeps the name of a person. Do this step when the user gave no arguments, `all` or `names`. Leave it out when they named a kind or one document.

```bash
workdesk names
```

It prints each word that may be a name, how often it is there, and one line that holds it. It reads every kind in every project, with the archived documents and the earlier versions. It leaves out the text of a draft and the requester, owners and followers of a ticket, because those are sent with the names in them.

1. **Pick out the people:** names, nicknames, email addresses and user names. Most of the list is something else. The name of a product, a company, a place, a project or a repository stays. `workdesk names "<name>"` prints every line with a name, for when one line does not show who or what it is.
2. **Decide what to write instead:** what the person does, as the documents show it, such as "the designer" or "the payments team". Write "you" for the user. When nothing shows what someone does, write "a colleague" or "a customer". Give two people different words when one document names both.
3. **Show the user the list and ask once:** a table with the columns Name and Written instead. Say that it changes the earlier versions too and cannot be undone. Wait for the answer, and change nothing before it. When there are no people in the list, say so and go on to the report.
4. **Replace each one,** a full name before its parts, so "Sam Lee" before "Sam":

   ```bash
   workdesk names "Sam Lee" "the designer"
   ```

   It prints each line it changed, and each one it left because the name is in code, in a link or may be an ordinary word, such as Will or Mark.
5. **Read those lines.** Correct in the file what no longer reads well, such as "you is". Take the name out of a line it left when it means the person there. Leave a path, a command, a branch and an address that must keep working as they are.
6. **Check each file you edited by hand,** with `workdesk check --no-open "${CLAUDE_PLUGIN_ROOT}/layouts/<kind>.json" "<file>"`. Then run `workdesk names` once more, to see that no person is left.

## 6. Report

Tell the user, with one concise line for each document you looked at:

- its title
- what changed (the new file and the earlier version kept as history, or the linked plan), or why it was left as is

For the names, say how many people were taken out and what still holds a name, such as the name of a file. Do not write the names again.

Then say that `/workdesk:pickup` carries on a handoff, and that `/workdesk:build` carries on a plan.
