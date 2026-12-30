---
name: trim
description: Manage your Claude Code tool allowlist/denylist from your terminal or at 0 tokens here (auto-snapshots live tools so future Claude Code additions stay trimmed).
argument-hint: "[status | apply [--web] | allow <tool|mcp__server...> | off <name...> | on <name...> | reset]"
disable-model-invocation: true
allowed-tools: Bash(workdesk *)
---

# Trim unused tools

If the local hook did not intercept this command, run:

```bash
workdesk trim $ARGUMENTS
```

Reply with what `workdesk trim` printed and stop.
