# claude-work-plugins

Claude Code plugins and skills for work.

## Install

Install a plugin in one step, on Claude Code 2.1.275 or later:

```
/plugin install handoff --marketplace jorden-parker/claude-work-plugins
```

On an older version, add the marketplace first:

```
/plugin marketplace add jorden-parker/claude-work-plugins
/plugin install handoff@claude-work-plugins
```

## Plugins

| Plugin                       | What it does                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| [handoff](plugins/handoff/) | Hand work off between sessions: `/handoff:save` writes a handoff in one fixed layout to one fixed place, and `/handoff:pickup` loads it |

## Layout of this repository

```
.claude-plugin/marketplace.json   lists the plugins
plugins/<name>/                   one folder per plugin
  .claude-plugin/plugin.json
  skills/<skill>/SKILL.md
  hooks/                           hooks modules and their tests
  scripts/
  tests/
```

## Checks

```
bash plugins/handoff/tests/handoff.test.sh
claude plugin test plugins/handoff
claude plugin validate .
claude plugin validate plugins/handoff
```

## Licence

MIT
