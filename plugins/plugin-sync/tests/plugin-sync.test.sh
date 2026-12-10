#!/usr/bin/env bash
set -u

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UPDATE_SCRIPT="$(dirname "$TESTS_DIR")/scripts/update-all.sh"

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

TWO_PLUGINS_LISTED='[
  { "id": "handoff@claude-work-plugins", "version": "0.2.1", "scope": "user" },
  { "id": "linter@acme", "version": "1.0.0", "scope": "project" }
]'

enter_sandbox() {
  sandbox_dir="$(mktemp -d)"
  calls_file="$sandbox_dir/calls"
  mkdir -p "$sandbox_dir/bin"
  printf '%s' "$TWO_PLUGINS_LISTED" > "$sandbox_dir/listed.json"
  cat > "$sandbox_dir/bin/claude" <<FAKE
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "$calls_file"
case "\$*" in
  "plugin list --json") cat "$sandbox_dir/listed.json" ;;
  "plugin update linter@acme --scope project") [ -n "\${FAIL_LINTER:-}" ] && { echo "linter update failed" >&2; exit 1; } ;;
esac
exit 0
FAKE
  chmod +x "$sandbox_dir/bin/claude"
}

run_update() {
  update_output="$(PATH="$sandbox_dir/bin:$PATH" "$UPDATE_SCRIPT" 2>&1)"
  update_exit_code=$?
}

test_updates_every_marketplace_then_every_plugin_in_its_scope() {
  run_update
  assert_equals 0 "$update_exit_code" "exit code"
  assert_equals "plugin marketplace update
plugin list --json
plugin update handoff@claude-work-plugins --scope user
plugin update linter@acme --scope project" "$(cat "$calls_file")" "calls in order"
  assert_contains "$update_output" "Updated: handoff@claude-work-plugins" "first plugin"
  assert_contains "$update_output" "Updated: linter@acme" "second plugin"
  assert_contains "$update_output" "Restart Claude Code" "restart reminder"
}

test_a_failed_plugin_is_reported_and_the_rest_still_update() {
  FAIL_LINTER=1 run_update
  assert_equals 1 "$update_exit_code" "exit code"
  assert_contains "$update_output" "Failed: linter@acme" "failed plugin"
  assert_contains "$update_output" "linter update failed" "its error"
  assert_contains "$update_output" "Updated: handoff@claude-work-plugins" "other plugin"
}

test_never_accepts_marketplace_commands_on_the_user_s_behalf() {
  run_update
  if grep -q -- "-y\|--yes\|--accept-command" "$calls_file"; then
    record_failure "an update ran with a flag that accepts commands unseen"
  fi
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
