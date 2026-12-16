---
name: open
description: Open the workdesk web app in the browser, where every handoff, work log, plan and ticket draft can be read and copied, or stop it. Use when the user asks to open, see or browse their handoffs, work logs, plans or ticket drafts, to start or stop the workdesk web app, or for its address.
argument-hint: "[stop]"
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

- Otherwise the arguments name what to open. Run the script's `list` command to find it. Each line it prints is a kind, a file and a title, and the file ends in `<project>/<id>.md`. Then open one of these, with the path in quotes:

  ```bash
  "${CLAUDE_PLUGIN_ROOT}/scripts/workdesk.mjs" open "/doc/<kind>/<project>/<id>"
  "${CLAUDE_PLUGIN_ROOT}/scripts/workdesk.mjs" open "/?kind=<kind>&project=<project>"
  ```

  The kinds are `handoff`, `log`, `plan` and `ticket`.

Tell the user the address the script printed, and stop. When the script fails, tell them what it said.
