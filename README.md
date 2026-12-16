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

To set up a whole machine in one line, with the `workdesk` command on your PATH (zsh, bash or fish):

```
curl -fsSL https://raw.githubusercontent.com/jorden-parker/claude-work-plugins/main/install.sh | sh
```

It installs `workdesk`, `pr-review`, `work-log`, `ticket`, `handoff` and `journal`, or only the plugins you name after `sh -s --`. Run it again to update.

To bring every marketplace and plugin up to date on a machine, install `plugin-sync` the same way and run `/plugin-sync:update`.

## Plugins

| Plugin                       | What it does                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| [handoff](plugins/handoff/) | Hand work off between sessions: `/handoff:save` writes a handoff in one fixed layout to one fixed place, and `/handoff:pickup` loads it |
| [plugin-sync](plugins/plugin-sync/) | `/plugin-sync:update` updates every marketplace, then every installed plugin |
| [workdesk](plugins/workdesk/) | The app the others save into: a local web app that shows every handoff, work log, plan and ticket draft with a Copy button on every field, where checklist boxes can be ticked. Run it with `workdesk` in a terminal |
| [work-log](plugins/work-log/) | `/work-log:log` records what was done and what is left, and `/work-log:plan` lays out a piece of work. Each opens in Workdesk when it is saved |
| [pr-review](plugins/pr-review/) | `/pr-review:guide` explains a pull request and the order to read it in, and `/pr-review:draft` drafts a review in Conventional Comments. Nothing is posted; each opens in Workdesk |
| [ticket](plugins/ticket/) | `/ticket:draft` drafts a Shortcut ticket without creating it, and opens it in Workdesk, where every field has a Copy button |
| [journal](plugins/journal/) | `/journal:day` records a day's work from evidence and what you add, filed under your goals. `/journal:goals` saves the goals, and `/journal:progress` sums up a period by goal for a performance review. Each opens in Workdesk |

### How the plugins fit together

Workdesk shows documents, and the other plugins write them. A plugin that writes a kind of document ships a layout file and saves through the `workdesk` command, which checks the layout, saves the file and opens it in the browser. A new plugin gets its place in the web app the same way, with no change to Workdesk: see [Giving a plugin a place on Workdesk](plugins/workdesk/README.md#giving-a-plugin-a-place-on-workdesk).

## Layout of this repository

```
.claude-plugin/marketplace.json   lists the plugins
install.sh                         sets up a machine in one line
plugins/<name>/                   one folder per plugin
  .claude-plugin/plugin.json
  skills/<skill>/SKILL.md
  layouts/<kind>.json              the layout of a kind of document saved through workdesk
  hooks/                           hooks modules and their tests
  scripts/
  bin/                             commands Claude can run by name
  app/                             a web app's source (Next.js, shadcn)
  web/                             a web app's built files, committed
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
npm --prefix plugins/workdesk/app test
npm --prefix plugins/workdesk/app run build && git diff --exit-code plugins/workdesk/web
claude plugin test plugins/workdesk
claude plugin validate plugins/workdesk
claude plugin validate plugins/work-log
claude plugin validate plugins/ticket
claude plugin validate plugins/pr-review
claude plugin validate plugins/journal
```

## Licence

MIT
