---
name: setup
description: Set up Workdesk interactively: CLI command, tone of voice, goals, epics, and tools you build. Use when asked to set up, configure, get started with Workdesk, or add epics, tools and goals.
argument-hint: "[what to set up: command, voice, goals, epics or tools]"
model: sonnet
context: fork
allowed-tools: Bash(workdesk *) Bash(command -v workdesk) Bash(git rev-parse *) Bash(git remote get-url *) Bash(ls *)
---

# Set Workdesk up with questions and answers

Ask the user a few short questions, and do the work yourself from the answers. The user should not have to know a command, a layout or a folder.

What the user gave: $ARGUMENTS

- Nothing: go through every part below.
- The name of a part, such as `epics`: do step 1, then only that part.
- Anything else is an answer given early. Use it, and do not ask for it again.

This command only asks, and hands each answer to the command that saves it. It writes no document itself. Running it again is safe: it skips what is there and offers to add to it.

## 1. See what is there already

```bash
workdesk version
command -v workdesk
workdesk list voice
workdesk list goals --all
workdesk list epic
workdesk list tool
git rev-parse --show-toplevel
ls ..
```

- `list takes one of` means that nothing of that kind is saved yet. That is not a failure.
- **`The Workdesk plugin is no longer installed in Claude Code`** means that an old copy of the command is first on the path. Until that is repaired, run every `workdesk` command below as `"${CLAUDE_PLUGIN_ROOT}/bin/workdesk"`, and tell the other commands you run to do so too. The terminal command in step 3 repairs it.
- The folders beside this repository are only suggestions for the question about repositories. Do not open them yet.

## 2. How to ask

- Use the question tool of this session when it has one, with choices the user can click. Otherwise ask in plain text with numbered choices.
- **One part at a time, at most three questions at once,** each short and in plain words. Start each part with one line that says what it is for.
- Put the choice you would make first and mark it as recommended. Every part can be skipped.
- Offer what you found as choices, such as the name of a repository. Never offer a made-up goal, epic, tool, person or date.
- Take the answers as they come: half a sentence, a pasted page or a list of files. Correct the spelling and grammar yourself, and write the names of projects, epics and tools in title case, such as Checkout Web, also in your questions. Ask again only when you cannot tell what was meant.
- **Save each part before you ask about the next,** so that nothing is lost when the user stops halfway.
- Wait for the answers. Never answer a question for the user.

First ask which parts to set up, all of them recommended, and leave out the ones that are done: the terminal command, tone of voice, goals, epics, tools.

## 3. The terminal command

Skip this part when `command -v workdesk` prints a path in the user's `.local/bin` and `workdesk version` answers with a version.

Ask whether to install the `workdesk` command, so that typing `workdesk` in any terminal opens everything that is saved. Say that it writes four small files in their home folder: the command, and its completions for fish, zsh and bash. On a yes:

```bash
"${CLAUDE_PLUGIN_ROOT}/bin/workdesk" install
```

Tell the user what it says about the `PATH`. Do not change a shell's settings file yourself. When it refuses because another `workdesk` command is there, show the user what it said and go on.

## 4. Tone of voice

Skip this part when a voice profile is saved.

Ask whether to learn how they write, so that `/workdesk:draft` writes messages and comments that sound like them. Say that it reads their own pull requests, reviews and comments at work on GitHub, changes nothing there, and keeps the result on this computer. Ask in the same question which GitHub organization is their work, and for a few texts they wrote and like. On a yes, run `/workdesk:voice` with what they gave.

## 5. Goals

Ask whether they have goals for a review period, and to paste them or name the file that holds them, with the first and last day they cover.

- With an answer, run `/workdesk:goals <what they gave>`.
- With goals saved already, name them and ask whether they still hold.
- Without goals, skip this. Everything else works without them.

## 6. Epics

Ask which epics or larger projects they are working on now. Then take them one at a time, the most important first. For each one, ask:

1. **What is it for,** and how will they know it is done? Ask for its link in the ticket tool too, if it has one.
2. **Which repositories does it touch?** Offer this one, when it is a repository, and the folders beside it that are repositories, with several choices allowed. None is a fine answer, because an epic is found from every folder. Ask what each one does for the epic when its name does not say.
3. **What should Claude read or know?** Files, links, pasted text and loose notes, in any state. Say that raw files are fine, because they are turned into clean markdown, and that Workdesk keeps a copy of each.

Then run `/workdesk:epic` with everything they gave for that epic. It turns each raw document into clean markdown with `/workdesk:context`, and saves the epic. When it is saved, ask whether there is another epic. Stop asking when they say no.

For an epic that is saved already, ask only whether there is something to add.

When the first epic is saved, tell the user its raw folder, which the command printed: documents dropped there are taken in the next time they type `/workdesk:epic`.

## 7. Tools

Ask which tools of their own they build and share with teammates, such as a developer tool. An epic that the team plans and tracks belongs to step 6. Then take them one at a time, the most important first. For each one, ask:

1. **What is it for, and who uses it?** Ask for the teams or roles, and for the link where a teammate finds it, if it has one.
2. **Which repositories hold it, and how does a teammate install and use it?** Offer this repository, when it is one, and the folders beside it that are repositories, with several choices allowed. None is a fine answer to either.
3. **What should Claude read or know?** Files, links, pasted text and loose notes, in any state, as for an epic.

Then run `/workdesk:tool` with everything they gave for that tool. It turns each raw document into clean markdown with `/workdesk:context`, and saves the tool's document. When it is saved, ask whether there is another tool. Stop asking when they say no.

For a tool that is saved already, ask only whether there is something to add.

When the first tool is saved, tell the user its raw folder, which the command printed: documents dropped there are taken in the next time they type `/workdesk:tool`.

## 8. Finish

When a part was saved, open the list once with `workdesk open` (if that fails, carry on).

Then tell the user, in a short list:

- what is set up now, with the name of each epic and tool and its repositories
- what was skipped, and that `/workdesk:setup <part>` does it later
- anything that failed, with what the command said
- every open question the epics, the tools and their documents still have

End with the three commands to remember: `/workdesk:epic <note>` adds to an epic, and without a note takes in what was dropped in its raw folder, `/workdesk:pickup epic` loads one in a new session (for a tool, both work the same with `tool` in the place of `epic`), and `/workdesk:plan <work>` plans the next piece of work.
