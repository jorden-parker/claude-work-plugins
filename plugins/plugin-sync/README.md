# plugin-sync

Bring a machine's Claude Code plugins up to date in one step.

## Commands

| Command               | What it does                                                                 |
| --------------------- | ---------------------------------------------------------------------------- |
| `/plugin-sync:update` | Update every marketplace, then every installed plugin, and print the result |

Each plugin is updated in the scope it is installed in. A plugin that fails to update is reported with its error, and the rest still update. Restart Claude Code afterwards to load the new versions.

The command runs `scripts/update-all.sh`, which needs `jq`. With a Claude Code version that loads hooks modules, the hooks module runs the script directly and prints its output without starting a turn. Without one, Claude runs the script for you.

## Security

The script never passes `-y`, `--yes` or `--accept-command` to `claude plugin update`. When a marketplace changes the command a plugin installs with, that plugin fails here with the command shown. Run `claude plugin update <plugin>` yourself to see it and accept it.

A project- or local-scope plugin installed for another project may fail when you run the command outside that project.

## Tests

```
bash tests/plugin-sync.test.sh
claude plugin test .
```
