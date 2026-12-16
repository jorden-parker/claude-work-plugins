#!/bin/sh
set -eu

MARKETPLACE=claude-work-plugins
PLUGINS="${*:-pr-review work-log ticket handoff journal}"

claude plugin marketplace add jorden-parker/claude-work-plugins >/dev/null 2>&1 || true
claude plugin marketplace update "$MARKETPLACE"
for plugin in workdesk $PLUGINS; do
  claude plugin install "$plugin@$MARKETPLACE" || claude plugin update "$plugin@$MARKETPLACE"
done

workdesk_script=$(ls -d "$HOME/.claude/plugins/cache/$MARKETPLACE/workdesk/"*/scripts/workdesk.mjs | sort -V | tail -1)
node "$workdesk_script" install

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

echo "Done. Open a new terminal and run: workdesk. Restart Claude Code to load the plugins."
