---
name: update
description: Update every plugin marketplace and every installed Claude Code plugin. Use when the user asks to update all plugins or marketplaces, or to bring this machine's plugins up to date.
disable-model-invocation: true
allowed-tools: Bash("${CLAUDE_PLUGIN_ROOT}/scripts/update-all.sh")
---

# Update every marketplace and plugin

Run the script and show the user its whole output in a code block:

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/update-all.sh"
```

Then stop. When a plugin failed, quote its error. Do not rerun an update with `-y`, `--yes` or `--accept-command`: a changed marketplace command must be shown to the user and accepted by them.
