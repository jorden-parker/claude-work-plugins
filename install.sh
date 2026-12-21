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

old_plugins_loco_holds() {
  for listed_plugin in $OLD_PLUGINS; do
    if grep -qs "\"$listed_plugin@$MARKETPLACE\"" "$loco_plugin_records" ||
      grep -qs "\"$listed_plugin@$MARKETPLACE\": *true" "$loco_plugin_home/.claude/settings.local.json"; then
      printf '%s ' "$listed_plugin"
    fi
  done
}

workdesk_version_loco_holds() {
  node -e '
    const [recordsFile, pluginName, versionClaudeHas] = process.argv.slice(1)
    const records = JSON.parse(require("node:fs").readFileSync(recordsFile, "utf8"))
    const versionsHeld = [...new Set((records.plugins[pluginName] || []).map((record) => record.version))]
    const otherVersions = versionsHeld.filter((version) => version !== versionClaudeHas)
    console.log((otherVersions.length > 0 ? otherVersions : versionsHeld).join(" and "))
  ' "$loco_plugin_records" "workdesk@$MARKETPLACE" "$claude_version" 2>/dev/null </dev/null || true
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
claude_version=$(basename "$(dirname "$(dirname "$workdesk_script")")")
node "$workdesk_script" install
node "$workdesk_script" stop >/dev/null 2>&1 || true

loco_copy=none
plugins_to_remove_from_loco=
plugins_loco_kept=
if command -v loco >/dev/null 2>&1; then
  loco marketplace add jorden-parker/claude-work-plugins >/dev/null 2>&1 </dev/null || true
  loco_plugin_home="${LOCO_HOME:-$HOME/.loco}/claude-code"
  [ -d "$loco_plugin_home" ] || loco_plugin_home="${XDG_CONFIG_HOME:-$HOME/.config}/loco/claude-code"
  loco_plugin_records="$loco_plugin_home/plugins/installed_plugins.json"

  plugins_to_remove_from_loco=$(old_plugins_loco_holds)
  loco_said=
  for old_plugin in $plugins_to_remove_from_loco; do
    loco_said="$loco_said$(loco plugin uninstall "$old_plugin@$MARKETPLACE" 2>&1 </dev/null || true)
"
  done
  plugins_loco_kept=$(old_plugins_loco_holds)

  loco_copy=refused
  if loco marketplace update "$MARKETPLACE" </dev/null &&
    loco plugin install "workdesk@$MARKETPLACE" </dev/null &&
    loco plugin update "workdesk@$MARKETPLACE" </dev/null; then
    loco_copy=updated
  fi
  loco_version=$(workdesk_version_loco_holds)
  case "$loco_copy $loco_version" in
    "updated $claude_version") loco_copy=same ;;
    "updated ") loco_copy=unchecked ;;
    *) loco_copy=behind ;;
  esac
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
if [ -n "$plugins_loco_kept" ]; then
  echo "Workdesk is installed, but these old plugins are still installed in loco: $plugins_loco_kept"
  echo "loco said:"
  printf '%s' "$loco_said"
  echo "Update loco (loco update) and run this installer again. If they are still there, remove each one yourself: loco plugin uninstall <plugin>@$MARKETPLACE"
  exit 1
fi
if [ -n "$plugins_to_remove_from_loco" ]; then
  echo "Removed the old plugins from loco: $plugins_to_remove_from_loco"
fi
if [ "$loco_copy" = behind ]; then
  echo "Workdesk is installed, but loco has ${loco_version:+version }${loco_version:-no readable record} of the plugin and claude has $claude_version. What loco said is above."
  echo "Update loco (loco update) and run this installer again, or run these yourself: loco marketplace update $MARKETPLACE && loco plugin update workdesk@$MARKETPLACE"
  exit 1
fi
if [ "$loco_copy" = same ]; then
  echo "loco has Workdesk $loco_version, the same as claude. Restart loco to load it."
fi
if [ "$loco_copy" = unchecked ]; then
  echo "loco updated its copy of the plugin, but which version it has could not be checked: $loco_plugin_records could not be read. Restart loco to load it."
fi
echo "Done. Open a new terminal and run: workdesk. Restart Claude Code to load the plugin."
