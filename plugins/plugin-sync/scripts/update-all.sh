#!/usr/bin/env bash
set -uo pipefail

if ! command -v jq >/dev/null 2>&1; then
  echo "update-all needs jq to read the plugin list. Install jq and run it again." >&2
  exit 1
fi

printf 'Updating every marketplace...\n'
if ! claude plugin marketplace update 2>&1; then
  printf 'Failed: marketplace update. Plugins below update from the catalogs already on disk.\n'
fi

installed_plugins_json="$(claude plugin list --json)" || {
  echo "Could not list the installed plugins." >&2
  exit 1
}

failed_count=0
while IFS=$'\t' read -r plugin_id plugin_scope; do
  if update_output="$(claude plugin update "$plugin_id" --scope "$plugin_scope" 2>&1 </dev/null)"; then
    printf 'Updated: %s (%s)\n' "$plugin_id" "$plugin_scope"
  else
    failed_count=$((failed_count + 1))
    printf 'Failed: %s (%s)\n%s\n' "$plugin_id" "$plugin_scope" "$update_output"
  fi
done < <(printf '%s' "$installed_plugins_json" | jq -r '.[] | [.id, .scope] | @tsv' | sort -u)

printf '\nRestart Claude Code to load the updated plugins.\n'
[ "$failed_count" -eq 0 ]
