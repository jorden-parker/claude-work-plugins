#!/bin/sh
set -eu

MARKETPLACE=claude-work-plugins
OLD_PLUGINS="handoff work-log ticket pr-review journal plugin-sync"

old_plugins_installed() {
  installed_plugins=$(claude plugin list 2>/dev/null </dev/null || true)
  for listed_plugin in $OLD_PLUGINS; do
    case "$installed_plugins" in
      *"$listed_plugin@$MARKETPLACE"*) printf '%s ' "$listed_plugin" ;;
    esac
  done
}

uninstall_old_plugins() {
  for old_plugin in $(old_plugins_installed); do
    claude_said="$claude_said$(claude plugin uninstall "$old_plugin@$MARKETPLACE" "$@" 2>&1 </dev/null || true)
"
  done
}

claude plugin marketplace add jorden-parker/claude-work-plugins >/dev/null 2>&1 </dev/null || true

plugins_to_remove=$(old_plugins_installed)
claude_said=
uninstall_old_plugins
uninstall_old_plugins --scope project
uninstall_old_plugins --scope local
plugins_not_removed=$(old_plugins_installed)

claude plugin marketplace update "$MARKETPLACE" </dev/null
claude plugin install "workdesk@$MARKETPLACE" </dev/null
claude plugin update "workdesk@$MARKETPLACE" </dev/null

workdesk_script=$(ls -d "$HOME/.claude/plugins/cache/$MARKETPLACE/workdesk/"*/scripts/workdesk.mjs | sort -V | tail -1)
node "$workdesk_script" install
node "$workdesk_script" stop >/dev/null 2>&1 || true

loco_copy=none
if command -v loco >/dev/null 2>&1; then
  loco marketplace add jorden-parker/claude-work-plugins >/dev/null 2>&1 </dev/null || true
  if loco marketplace update "$MARKETPLACE" </dev/null &&
    loco plugin install "workdesk@$MARKETPLACE" </dev/null &&
    loco plugin update "workdesk@$MARKETPLACE" </dev/null; then
    loco_copy=updated
  else
    loco_copy=behind
  fi
fi

bin_dir="$HOME/.local/bin"
case "$(basename "${SHELL:-sh}")" in
  zsh) shell_rc="$HOME/.zshrc" ;;
  bash) shell_rc="$HOME/.bashrc" ;;
  fish) fish -c "fish_add_path $bin_dir"; shell_rc= ;;
  *) shell_rc="$HOME/.profile" ;;
esac
if [ -n "$shell_rc" ] && ! grep -qs '\.local/bin' "$shell_rc"; then
  printf '\nexport PATH="$HOME/.local/bin:$PATH"\n' >>"$shell_rc"
fi

if [ -n "$plugins_not_removed" ]; then
  echo "Workdesk is installed, but these old plugins are still installed: $plugins_not_removed"
  echo "Claude Code said:"
  printf '%s' "$claude_said"
  echo "Remove each one in Claude Code: run /plugin, open Installed, pick the plugin and uninstall it."
  exit 1
fi
if [ -n "$plugins_to_remove" ]; then
  echo "Removed the old plugins: $plugins_to_remove"
fi
if [ "$loco_copy" = behind ]; then
  echo "Workdesk is installed, but loco's copy of the plugin is not on the same version. What loco said is above."
  echo "Run these yourself: loco marketplace update $MARKETPLACE && loco plugin update workdesk@$MARKETPLACE"
  exit 1
fi
if [ "$loco_copy" = updated ]; then
  echo "loco has the same version of the plugin. Restart loco to load it."
fi
echo "Done. Open a new terminal and run: workdesk. Restart Claude Code to load the plugin."
