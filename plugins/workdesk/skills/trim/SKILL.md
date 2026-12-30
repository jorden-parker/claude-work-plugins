---
name: trim
description: Disable unused Claude Code tools and MCP servers to cut prompt context and token spend (0-token local hook; fallback runs workdesk trim).
argument-hint: "[status | apply [--web] | off <tool|mcp__server...> | on <name...> | reset]"
disable-model-invocation: true
allowed-tools: Bash(workdesk *)
---

# Trim unused tools

If the local hook did not intercept this command, run:

```bash
workdesk trim $ARGUMENTS
```

Reply with what `workdesk trim` printed and stop.
