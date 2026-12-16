---
name: pickup
description: Load a saved handoff of this project and continue the work it describes. Use when the user asks to pick up a handoff, to continue from a previous session, or to list this project's handoffs.
argument-hint: "[id | list | doctor]"
allowed-tools: Bash("${CLAUDE_PLUGIN_ROOT}/scripts/handoff.sh" *)
---

# Pick up a handoff

Load a handoff that an earlier session saved for this project, check it against the repository as it is now, and continue the work.

The user's arguments: $ARGUMENTS

## 1. Load it

- With no arguments, load the newest handoff:

  ```bash
  "${CLAUDE_PLUGIN_ROOT}/scripts/handoff.sh" show
  ```

- When the arguments are `list`, run the script with `list`, show the user its output, and stop.
- When the arguments are `doctor`, run the script with `doctor`, show the user its whole output in a code block, and stop.
- Otherwise the first word is an id, or part of one. Pass it to `show`. Treat any words after it as extra instructions from the user.

When the script reports that nothing is saved or nothing matches, tell the user what it said and stop. When it reports several matches, show them and ask which one.

## 2. Check it against the repository

The handoff records the state when it was saved, and its `## Done` section holds claims, not facts. Before acting on it:

1. Run the script's `state` command and compare the branch, the worktree, the latest commit and the uncommitted changes with the handoff's front matter and its `## Current state`.
2. Confirm that the files named under `## Files, commands and checks` still exist.
3. Rerun the checks listed there and compare each result with the one the handoff expects.

Where the repository and the handoff disagree, the repository is right.

## 3. Read it back

Before changing anything, tell the user in a few lines:

- the title and the goal
- the current state, as you just confirmed it
- the first next step
- every difference you found between the handoff and the repository
- the open questions

## 4. Continue

1. When an open question or a difference you found makes the first next step wrong or unsafe, ask the user before doing anything else.
2. Otherwise start on the first unticked item of `## Next steps`, and only that item. Go on to the next when it is finished and checked.
3. Follow `## User instructions and constraints` as if the user had just said them.
4. Do not reopen a choice recorded under `## Decisions and dead ends`, and do not retry an approach it lists as dropped, unless you have evidence the earlier session did not have. Say so when you do.
