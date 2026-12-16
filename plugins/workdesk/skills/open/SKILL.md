---
name: open
description: Open the workdesk web app in the browser, where every handoff, work log, plan and ticket draft can be read and copied, stop it, or install the workdesk command for the terminal. Use when the user asks to open, see or browse their handoffs, work logs, plans or ticket drafts, to start or stop the workdesk web app, for its address, or to run it without Claude.
argument-hint: "[stop | install]"
allowed-tools: Bash("${CLAUDE_PLUGIN_ROOT}/scripts/workdesk.mjs" *)
---

# Open the workdesk web app

The web app runs on this computer only and changes nothing: it reads the saved handoffs, work logs, plans and ticket drafts and shows them, each with copy buttons.

The user's arguments: $ARGUMENTS

- With no arguments, start the web app if it is not running and open it in the browser:

  ```bash
  "${CLAUDE_PLUGIN_ROOT}/scripts/workdesk.mjs" open
  ```

- When the arguments are `stop`, stop it:

  ```bash
  "${CLAUDE_PLUGIN_ROOT}/scripts/workdesk.mjs" stop
  ```

- When the arguments are `install`, put the `workdesk` command and its shell completions in the user's home folder, so they can run the web app from a terminal without Claude:

  ```bash
  "${CLAUDE_PLUGIN_ROOT}/scripts/workdesk.mjs" install
  ```

- Otherwise the arguments name what to open. Run the script's `list` command to find it. Each line it prints is a kind, a file and a title. Then open the file, or every document of one kind in the project, in quotes:

  ```bash
  "${CLAUDE_PLUGIN_ROOT}/scripts/workdesk.mjs" open "<file>"
  "${CLAUDE_PLUGIN_ROOT}/scripts/workdesk.mjs" open "/?kind=<kind>&project=<project>"
  ```

  The script's `kinds` command prints the kinds.

Tell the user what the script printed, and stop. When the script fails, tell them what it said.
