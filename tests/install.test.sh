#!/usr/bin/env bash
set -u

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_SCRIPT="$(dirname "$TESTS_DIR")/install.sh"
EVERY_OLD_PLUGIN="handoff work-log ticket pr-review journal plugin-sync"

passed_test_count=0
failed_test_count=0
current_test_failures=""

record_failure() {
  current_test_failures="${current_test_failures}    $1"$'\n'
}

assert_equals() {
  if [ "$1" != "$2" ]; then
    record_failure "$3: expected [$1], got [$2]"
  fi
}

assert_contains() {
  if [[ "$1" != *"$2"* ]]; then
    record_failure "$3: expected to find [$2] in [$1]"
  fi
}

assert_lacks() {
  if [[ "$1" == *"$2"* ]]; then
    record_failure "$3: expected not to find [$2] in [$1]"
  fi
}

enter_sandbox() {
  sandbox_dir="$(mktemp -d)"
  calls_file="$sandbox_dir/calls"
  installed_file="$sandbox_dir/installed"
  workdesk_scripts_dir="$sandbox_dir/home/.claude/plugins/cache/claude-work-plugins/workdesk/1.0.0/scripts"
  mkdir -p "$sandbox_dir/bin" "$workdesk_scripts_dir"
  : > "$calls_file"
  : > "$sandbox_dir/refused"
  printf 'workdesk user\n' > "$installed_file"
  cat > "$workdesk_scripts_dir/workdesk.mjs" <<'WORKDESK'
import { appendFileSync } from 'node:fs'

appendFileSync(process.env.CALLS_FILE, `workdesk ${process.argv.slice(2).join(' ')}\n`)
WORKDESK
  cat > "$sandbox_dir/bin/claude" <<'FAKE'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$CALLS_FILE"
installed_file="$SANDBOX_DIR/installed"
case "$1 $2" in
  "plugin list")
    while read -r plugin_name scope; do
      printf '  ❯ %s@claude-work-plugins\n    Version: 1.0.0\n    Scope: %s\n\n' "$plugin_name" "$scope"
    done < "$installed_file"
    ;;
  "plugin uninstall")
    [ -n "${UNINSTALL_READS_ITS_INPUT:-}" ] && cat >/dev/null
    plugin_name="${3%@*}"
    scope=user
    [ "${4:-}" = "--scope" ] && scope="$5"
    if grep -qx "$plugin_name" "$SANDBOX_DIR/refused"; then
      echo "✘ Failed to uninstall plugin \"$3\": refused for the test"
      exit 1
    fi
    if ! grep -qx "$plugin_name $scope" "$installed_file"; then
      echo "✘ Failed to uninstall plugin \"$3\": not installed in $scope scope"
      exit 1
    fi
    grep -vx "$plugin_name $scope" "$installed_file" > "$installed_file.next"
    mv "$installed_file.next" "$installed_file"
    echo "✔ Successfully uninstalled plugin: $plugin_name (scope: $scope)"
    ;;
esac
exit 0
FAKE
  chmod +x "$sandbox_dir/bin/claude"
  cat > "$sandbox_dir/bin/loco" <<'FAKE'
#!/usr/bin/env bash
printf 'loco %s\n' "$*" >> "$CALLS_FILE"
[ -n "${LOCO_READS_ITS_INPUT:-}" ] && cat >/dev/null
if [ -n "${LOCO_REFUSES_TO_UPDATE:-}" ] && [ "$1 $2" = "plugin update" ]; then
  echo "✘ Failed to update plugin \"$3\": refused for the test"
  exit 1
fi
exit 0
FAKE
  chmod +x "$sandbox_dir/bin/loco"
}

install_old_plugins_at() {
  for old_plugin in $EVERY_OLD_PLUGIN; do
    printf '%s %s\n' "$old_plugin" "$1" >> "$installed_file"
  done
}

run_installer_as_curl_pipes_it() {
  installer_output="$(cat "$INSTALL_SCRIPT" | env HOME="$sandbox_dir/home" SHELL=/bin/zsh PATH="$sandbox_dir/bin:$PATH" SANDBOX_DIR="$sandbox_dir" CALLS_FILE="$calls_file" "$@" sh 2>&1)"
  installer_exit_code=$?
}

line_number_of_call() {
  grep -n -- "$1" "$calls_file" | "$2" -1 | cut -d: -f1
}

test_removes_every_old_plugin_and_keeps_workdesk() {
  install_old_plugins_at user
  run_installer_as_curl_pipes_it
  assert_equals 0 "$installer_exit_code" "exit code"
  assert_equals "workdesk user" "$(cat "$installed_file")" "plugins left installed"
  assert_contains "$installer_output" "Removed the old plugins: handoff work-log ticket pr-review journal plugin-sync" "what was removed"
  assert_contains "$(tail -1 <<<"$installer_output")" "Done." "last line"
}

test_removes_them_before_the_marketplace_stops_listing_them() {
  install_old_plugins_at user
  run_installer_as_curl_pipes_it
  last_uninstall="$(line_number_of_call "^plugin uninstall" tail)"
  marketplace_update="$(line_number_of_call "^plugin marketplace update" head)"
  if [ -z "$last_uninstall" ] || [ -z "$marketplace_update" ] || [ "$last_uninstall" -gt "$marketplace_update" ]; then
    record_failure "expected every uninstall before the marketplace update, got: $(tr '\n' ';' < "$calls_file")"
  fi
}

test_removes_a_plugin_installed_for_one_project_or_locally() {
  printf 'handoff project\njournal local\n' >> "$installed_file"
  run_installer_as_curl_pipes_it
  assert_equals 0 "$installer_exit_code" "exit code"
  assert_equals "workdesk user" "$(cat "$installed_file")" "plugins left installed"
  assert_contains "$installer_output" "Removed the old plugins: handoff journal" "what was removed"
}

test_a_plugin_that_cannot_be_removed_is_named_at_the_end_with_what_claude_said() {
  install_old_plugins_at user
  printf 'journal\n' > "$sandbox_dir/refused"
  run_installer_as_curl_pipes_it
  assert_equals 1 "$installer_exit_code" "exit code"
  assert_contains "$installer_output" "these old plugins are still installed: journal" "the plugin left"
  assert_contains "$installer_output" "refused for the test" "what claude said"
  assert_contains "$(tail -1 <<<"$installer_output")" "/plugin" "last line says what to do"
  assert_contains "$(cat "$calls_file")" "plugin update workdesk@claude-work-plugins" "workdesk still updated"
  assert_contains "$(cat "$calls_file")" "workdesk install" "workdesk command still installed"
}

test_with_nothing_to_remove_it_uninstalls_nothing_and_says_nothing_of_it() {
  run_installer_as_curl_pipes_it
  assert_equals 0 "$installer_exit_code" "exit code"
  assert_lacks "$(cat "$calls_file")" "plugin uninstall" "calls"
  assert_lacks "$installer_output" "Removed" "output"
  assert_contains "$(tail -1 <<<"$installer_output")" "Done." "last line"
}

test_an_uninstall_that_reads_its_input_does_not_swallow_the_rest_of_the_script() {
  install_old_plugins_at user
  run_installer_as_curl_pipes_it UNINSTALL_READS_ITS_INPUT=1
  assert_equals 0 "$installer_exit_code" "exit code"
  assert_contains "$(cat "$calls_file")" "plugin update workdesk@claude-work-plugins" "workdesk updated after the uninstalls"
  assert_contains "$(tail -1 <<<"$installer_output")" "Done." "last line"
}

test_stops_a_running_web_app_after_installing_the_command() {
  run_installer_as_curl_pipes_it
  assert_contains "$(cat "$calls_file")" "workdesk install
workdesk stop" "workdesk calls in order"
}

test_with_loco_installed_it_brings_locos_copy_of_the_plugin_to_the_same_version() {
  run_installer_as_curl_pipes_it
  assert_equals 0 "$installer_exit_code" "exit code"
  assert_contains "$(cat "$calls_file")" "workdesk stop
loco marketplace add jorden-parker/claude-work-plugins
loco marketplace update claude-work-plugins
loco plugin install workdesk@claude-work-plugins
loco plugin update workdesk@claude-work-plugins" "loco calls in order, after the workdesk command is installed"
  assert_contains "$installer_output" "Restart loco" "what to do about loco"
  assert_contains "$(tail -1 <<<"$installer_output")" "Done." "last line"
}

test_without_loco_it_runs_no_loco_command_and_says_nothing_of_it() {
  rm "$sandbox_dir/bin/loco"
  ln -s "$(command -v node)" "$sandbox_dir/bin/node"
  run_installer_as_curl_pipes_it PATH="$sandbox_dir/bin:/usr/bin:/bin"
  assert_equals 0 "$installer_exit_code" "exit code"
  assert_contains "$(cat "$calls_file")" "workdesk install" "workdesk command still installed"
  assert_lacks "$(cat "$calls_file")" "loco" "calls"
  assert_lacks "$installer_output" "loco" "output"
  assert_contains "$(tail -1 <<<"$installer_output")" "Done." "last line"
}

test_a_loco_update_that_fails_is_named_at_the_end_with_what_loco_said() {
  run_installer_as_curl_pipes_it LOCO_REFUSES_TO_UPDATE=1
  assert_equals 1 "$installer_exit_code" "exit code"
  assert_contains "$installer_output" "refused for the test" "what loco said"
  assert_contains "$(tail -1 <<<"$installer_output")" "loco plugin update workdesk@claude-work-plugins" "last line says what to run"
  assert_lacks "$installer_output" "Done." "output"
  assert_contains "$(cat "$calls_file")" "workdesk install" "workdesk command still installed"
}

test_a_loco_command_that_reads_its_input_does_not_swallow_the_rest_of_the_script() {
  run_installer_as_curl_pipes_it LOCO_READS_ITS_INPUT=1
  assert_equals 0 "$installer_exit_code" "exit code"
  assert_contains "$(cat "$calls_file")" "loco plugin update workdesk@claude-work-plugins" "every loco call ran"
  assert_contains "$(tail -1 <<<"$installer_output")" "Done." "last line"
}

for test_name in $(declare -F | sed -n 's/^declare -f \(test_.*\)$/\1/p'); do
  current_test_failures=""
  enter_sandbox
  "$test_name"
  rm -rf "$sandbox_dir"
  if [ -z "$current_test_failures" ]; then
    passed_test_count=$((passed_test_count + 1))
    printf 'ok      %s\n' "$test_name"
  else
    failed_test_count=$((failed_test_count + 1))
    printf 'FAILED  %s\n%s' "$test_name" "$current_test_failures"
  fi
done

printf '\n%d passed, %d failed\n' "$passed_test_count" "$failed_test_count"
[ "$failed_test_count" -eq 0 ]
