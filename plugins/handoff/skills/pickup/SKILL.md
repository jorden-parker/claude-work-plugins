---
name: pickup
description: Load a saved handoff of this project and continue the work it describes. Use when the user asks to pick up a handoff, to continue from a previous session, or to list this project's handoffs.
argument-hint: "[id | list]"
allowed-tools: Bash("${CLAUDE_PLUGIN_ROOT}/scripts/handoff.sh" *)
---

# Pick up a handoff

Load a handoff that an earlier session saved for this project, check it against the repository as it is now, and continue the work.

The user's arguments: $ARGUMENTS

## Load it

- With no arguments, load the newest handoff:

  ```bash
  "${CLAUDE_PLUGIN_ROOT}/scripts/handoff.sh" show
  ```

- When the arguments are `list`, run the script with `list`, show the user its output, and stop.
- Otherwise the first word is an id, or part of one. Pass it to `show`. Treat any words after it as extra instructions from the user.

When the script reports that nothing is saved or nothing matches, tell the user what it said and stop. When it reports several matches, show them and ask which one.

## Check it against the repository

The handoff records the state when it was saved. Before acting on it, compare it with the present:

1. Compare `branch` and `commit` in its front matter with the current branch and `git log --oneline -5`.
2. Run `git status` and compare with `uncommitted_changes`.
3. Confirm that the files named under `## Files and commands` still exist.

Tell the user about every difference in one short list. The repository is right where the two disagree.

## Continue

1. Tell the user in a few lines what you loaded: the title, the goal, the first next step, and any open questions.
2. When an open question blocks the first next step, ask it before doing anything else.
3. Otherwise start on item 1 of `## Next steps`, respecting `## Decisions and constraints`.
4. Rerun the checks under `## Verification` before relying on their recorded results.
