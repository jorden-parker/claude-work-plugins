---
name: setup
description: Set up Workdesk interactively: CLI command, tone of voice, goals, epics, and tools you build. Use when asked to set up, configure, get started with Workdesk, or add epics, tools and goals.
argument-hint: "[what to set up: command, voice, goals, epics or tools]"
disable-model-invocation: true
model: sonnet
allowed-tools: Bash(workdesk *) Bash(command -v workdesk) AskUserQuestion Read
---

# Set Workdesk up

Use what the user already provided and the context that each Workdesk command can discover. Ask only the questions that are needed. The user should not have to know a layout, a folder or the details of their repository.

What the user gave: $ARGUMENTS

- Nothing: offer the parts that still need setting up.
- The name of a part, such as `epics`, with or without further arguments: do step 1, then only that part. Forward the rest of the arguments, including paths, names and links, to its command. Treat ordinary requests to set up a single epic or tool as their respective part.
- Otherwise use the supplied context to infer the intended part when clear. If the request is ambiguous, ask only which part the user wants. Keep every fact that was supplied. Do not ask for it again.

This command coordinates the setup and hands the request to the command that saves each part. It writes no document itself. Invoke the other skills in this same conversation with the Skill tool, so they can read the supplied context and ask the user directly. Running setup again is safe: it skips what is there unless the user asks to add or update it.

## 1. See what is there already

```bash
workdesk version
command -v workdesk
workdesk list voice
workdesk list goals --all
workdesk list epic
workdesk list tool
```

When a part has been selected, check the command and only the relevant saved documents. The epic and tool skills inspect supplied paths, including bare repositories and registered worktrees, in their own discovery steps.

- `list takes one of` means that nothing of that kind is saved yet. That is not a failure.
- **`The Workdesk plugin is no longer installed in Claude Code`** means that an old copy of the command is first on the path. Until that is repaired, run every `workdesk` command below as `"${CLAUDE_PLUGIN_ROOT}/bin/workdesk"`, and tell the other commands you run to do so too. The terminal command in step 3 repairs it.

## 2. How to ask

- In this conversation, call `AskUserQuestion` if a choice is necessary, with short questions and clickable options based on evidence. Put a justified recommendation first, when there is one. Use `multiSelect: true` only for independent selections, and single-select for alternatives. Allow Skip and custom answers through the tool's Other option.
- If the tool is unavailable or fails, ask the essential question in a short chat message and wait. A cancellation is a request to stop, not permission to choose for the user or repeat the question.
- **At most three questions at once,** each short and in plain words. Every part can be skipped. Never offer a made-up goal, epic, tool, person or date.
- Take answers as they come: half a sentence, a pasted page or a list of files. Correct spelling and grammar yourself, and write epic and tool names in title case, and keep project and repository names exact in backticks (such as `checkout-web`). Ask again only when the meaning is unclear and it matters.
- **Save each part before you ask about the next,** so that nothing is lost when the user stops halfway.
- Wait for the answers. Never answer a question for the user.

Only when no part was specified or inferred, ask which parts still need setting up: command, voice, goals, epics, tools. Recommend those that are missing and offer independent selections. When there are more choices than the tool allows in one question, group related parts into separate questions in the same call. Act on parts already chosen, skip declined parts, and do not ask the user to repeat their choices.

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

Run `/workdesk:epic` through the Skill tool in this conversation with the user's original request, including the epic or initiative, any project paths, ticket links, notes, and files. If the user selected epics and did not give a name, ask the skill to set up an epic from the current conversation and relevant repository context; its discovery step identifies what is known before asking. Do not require the user to name repositories, describe the goal, provide a completion criterion or supply documents before the skill explores.

The epic skill checks for an existing document, reads the relevant project evidence, and handles any unresolved material choices through `AskUserQuestion`. It also runs `/workdesk:context` for supplied raw files. Use its result and give the raw folder if it was saved. If the user supplied more than one epic, run the skill for each supplied one. Do not ask whether there is another unless the user is explicitly setting up several and the list is unclear.

## 7. Tools

Run `/workdesk:tool` through the Skill tool in this conversation with the user's original request, including the tool, any host project or component paths, links, notes, and files. If the user selected tools and did not give a name, ask the skill to set up a tool from the current conversation and relevant repository context; its discovery step identifies what is known before asking. Do not require the user to supply the purpose, audience, repository details, install or usage commands before the skill explores.

The tool skill checks for an existing document, reads the relevant project evidence, and handles any unresolved material choices through `AskUserQuestion`. It also runs `/workdesk:context` for supplied raw files. Use its result and give the raw folder if it was saved. If the user supplied more than one tool, run the skill for each supplied one. Do not ask whether there is another unless the user is explicitly setting up several and the list is unclear.

An epic records a larger initiative. A tool records a project the user builds and shares with teammates. When the request makes that distinction clear, route to the correct skill without making the user pick.

## 8. Finish

When the user set up several parts, open the list once with `workdesk open` (if that fails, carry on). A single epic or tool save already opens its own document page.

Give a short result: the parts set up, the saved references and raw folders, and any important unresolved question or failure. Mention a skipped part only when it matters. Do not ask the user to confirm the result again.
