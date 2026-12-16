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

To bring every marketplace and plugin up to date on a machine, install `plugin-sync` the same way and run `/plugin-sync:update`.

## Plugins

| Plugin                       | What it does                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| [handoff](plugins/handoff/) | Hand work off between sessions: `/handoff:save` writes a handoff in one fixed layout to one fixed place, and `/handoff:pickup` loads it |
| [plugin-sync](plugins/plugin-sync/) | `/plugin-sync:update` updates every marketplace, then every installed plugin |
| [workdesk](plugins/workdesk/) | Write up work and read it in one place: `/workdesk:log`, `/workdesk:plan` and `/workdesk:ticket` save a work log, a plan or a Shortcut ticket draft, and `/workdesk:open` shows them with your handoffs in a local web app where every field has a Copy button |

## Layout of this repository

```
.claude-plugin/marketplace.json   lists the plugins
plugins/<name>/                   one folder per plugin
  .claude-plugin/plugin.json
  skills/<skill>/SKILL.md
  hooks/                           hooks modules and their tests
  scripts/
  web/                             a web app's stylesheet and script
  tests/
```

## Checks

```
bash plugins/handoff/tests/handoff.test.sh
claude plugin test plugins/handoff
claude plugin validate .
claude plugin validate plugins/handoff
bash plugins/plugin-sync/tests/plugin-sync.test.sh
claude plugin test plugins/plugin-sync
claude plugin validate plugins/plugin-sync
node --test plugins/workdesk/tests/workdesk.test.mjs
claude plugin test plugins/workdesk
claude plugin validate plugins/workdesk
```

## Licence

MIT
