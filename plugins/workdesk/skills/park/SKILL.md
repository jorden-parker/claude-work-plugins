---
name: park
description: Append a quick thought to the Parking Lot (0-token local hook; fallback runs workdesk park).
argument-hint: "[thought to park, or --list]"
disable-model-invocation: true
allowed-tools: Bash(workdesk *)
---

# Park a thought

If the local hook did not intercept this command, run:

```bash
workdesk park "$ARGUMENTS"
```

Reply with what `workdesk park` printed and stop.
