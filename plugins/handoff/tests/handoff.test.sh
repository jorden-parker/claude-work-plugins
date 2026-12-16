#!/usr/bin/env bash
set -u

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_DIR="$(dirname "$TESTS_DIR")"
HANDOFF_SCRIPT="$PLUGIN_DIR/scripts/handoff.sh"
SAVE_SKILL_FILE="$PLUGIN_DIR/skills/save/SKILL.md"

passed_test_count=0
failed_test_count=0
current_test_failures=""

record_failure() {
  current_test_failures="${current_test_failures}    $1"$'\n'
}

assert_equals() {
  local expected="$1" actual="$2" label="$3"
  if [ "$expected" != "$actual" ]; then
    record_failure "$label: expected [$expected], got [$actual]"
  fi
}

assert_contains() {
  local text="$1" expected_part="$2" label="$3"
  if [[ "$text" != *"$expected_part"* ]]; then
    record_failure "$label: expected to find [$expected_part] in [$text]"
  fi
}

assert_not_contains() {
  local text="$1" unexpected_part="$2" label="$3"
  if [[ "$text" == *"$unexpected_part"* ]]; then
    record_failure "$label: did not expect [$unexpected_part] in [$text]"
  fi
}

assert_matches() {
  local text="$1" pattern="$2" label="$3"
  if [[ ! "$text" =~ $pattern ]]; then
    record_failure "$label: expected [$text] to match [$pattern]"
  fi
}

run_handoff() {
  handoff_output="$("$HANDOFF_SCRIPT" "$@" 2>&1)"
  handoff_exit_code=$?
}

run_handoff_with_default_store() {
  local claude_config_dir="$1"
  shift
  handoff_output="$(env -u CLAUDE_HANDOFFS_DIR -u CLAUDE_WORKDESK_DIR -u XDG_DATA_HOME HOME="$sandbox_dir/home" CLAUDE_CONFIG_DIR="$claude_config_dir" "$HANDOFF_SCRIPT" "$@" 2>&1)"
  handoff_exit_code=$?
}

run_git() {
  git -c user.name=Test -c user.email=test@example.com -c commit.gpgsign=false -c core.hooksPath=/dev/null "$@"
}

enter_sandbox() {
  sandbox_dir="$(cd "$(mktemp -d)" && pwd -P)"
  export CLAUDE_HANDOFFS_DIR="$sandbox_dir/store"
  repository_dir="$sandbox_dir/acme-api"
  mkdir -p "$repository_dir"
  cd "$repository_dir" || exit 1
  run_git init -q -b main
  run_git commit -q --allow-empty -m "initial"
}

leave_sandbox() {
  cd "$TESTS_DIR" || exit 1
  rm -rf "$sandbox_dir"
}

run_test() {
  local test_name="$1"
  current_test_failures=""
  enter_sandbox
  "$test_name"
  leave_sandbox
  if [ -z "$current_test_failures" ]; then
    passed_test_count=$((passed_test_count + 1))
    printf 'ok      %s\n' "$test_name"
  else
    failed_test_count=$((failed_test_count + 1))
    printf 'FAILED  %s\n%s' "$test_name" "$current_test_failures"
  fi
}

build_handoff_body() {
  printf '# %s\n' "$1"
  shift
  while [ $# -gt 0 ]; do
    printf '\n## %s\n\n%s\n' "$1" "$2"
    shift 2
  done
}

valid_handoff_body() {
  build_handoff_body "Fix login redirect loop" \
    "Goal" "Stop the login page redirecting to itself for every user" \
    "Current state" "- The reproducing test fails and every other test passes." \
    "Done" "- Reproduced the loop with a failing test in \`tests/login.test.ts\`." \
    "Next steps" "- [ ] Make \`redirectAfterLogin\` read the \`next\` parameter."$'\n'"- [ ] Run the full suite." \
    "User instructions and constraints" "- Keep the session cookie name as it is." \
    "Decisions and dead ends" "- Clearing the cookie did not stop the loop, so that was dropped." \
    "Files, commands and checks" "- \`npm test -- login\` fails: expected /dashboard, got /login." \
    "Open questions" "None."
}

saved_handoff_files() {
  find "$CLAUDE_HANDOFFS_DIR" -type f -name '*.md' 2>/dev/null | LC_ALL=C sort
}

saved_handoff_count() {
  saved_handoff_files | grep -c . || true
}

write_stored_handoff() {
  local handoff_id="$1" title="$2"
  mkdir -p "$CLAUDE_HANDOFFS_DIR/acme-api"
  {
    printf -- '---\ntitle: "%s"\nproject: acme-api\nbranch: main\ncommit: abc1234\n' "$title"
    printf -- 'uncommitted_changes: false\ncreated: 2026-01-01T00:00:00+0000\ncwd: /tmp\n---\n\n'
    valid_handoff_body
  } > "$CLAUDE_HANDOFFS_DIR/acme-api/$handoff_id.md"
}

test_save_files_the_handoff_under_the_repository_name() {
  run_handoff save < <(valid_handoff_body)
  assert_equals 0 "$handoff_exit_code" "exit code"
  local saved_file
  saved_file="$(saved_handoff_files)"
  assert_matches "$saved_file" "^$CLAUDE_HANDOFFS_DIR/acme-api/[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{6}-fix-login-redirect-loop\.md$" "saved path"
  assert_contains "$handoff_output" "$saved_file" "output names the saved file"
}

test_save_writes_front_matter_from_the_repository_state() {
  run_handoff save < <(valid_handoff_body)
  local saved_content short_commit
  saved_content="$(cat "$(saved_handoff_files)")"
  short_commit="$(git rev-parse --short HEAD)"
  assert_equals "---" "$(printf '%s\n' "$saved_content" | sed -n '1p')" "first line"
  assert_contains "$saved_content" 'title: "Fix login redirect loop"' "title field"
  assert_contains "$saved_content" "project: acme-api" "project field"
  assert_contains "$saved_content" "branch: main" "branch field"
  assert_contains "$saved_content" "worktree: acme-api" "worktree field"
  assert_contains "$saved_content" "commit: $short_commit" "commit field"
  assert_contains "$saved_content" "uncommitted_changes: false" "uncommitted field"
  assert_contains "$saved_content" "cwd: $repository_dir" "cwd field"
  assert_matches "$saved_content" "created: [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[+-][0-9]{4}" "created field"
}

test_save_keeps_the_body_as_written_after_the_front_matter() {
  run_handoff save < <(valid_handoff_body)
  local saved_body
  saved_body="$(sed '1,/^---$/{/^---$/!d;}' "$(saved_handoff_files)" | sed '1,2d' | sed '/./,$!d')"
  assert_equals "$(valid_handoff_body)" "$saved_body" "body"
}

test_save_removes_carriage_returns() {
  run_handoff save < <(valid_handoff_body | awk '{ printf "%s\r\n", $0 }')
  assert_equals 0 "$handoff_exit_code" "exit code"
  local saved_body
  saved_body="$(sed '1,/^---$/{/^---$/!d;}' "$(saved_handoff_files)" | sed '1,2d' | sed '/./,$!d')"
  assert_equals "$(valid_handoff_body)" "$saved_body" "body"
}

test_save_reports_uncommitted_changes() {
  printf 'draft\n' > notes.txt
  run_handoff save < <(valid_handoff_body)
  assert_contains "$(cat "$(saved_handoff_files)")" "uncommitted_changes: true" "uncommitted field"
}

test_save_from_a_worktree_files_under_the_main_repository_name() {
  run_git worktree add -q "$sandbox_dir/feature-tree" -b feature
  cd "$sandbox_dir/feature-tree" || exit 1
  run_handoff save < <(valid_handoff_body)
  local saved_file
  saved_file="$(saved_handoff_files)"
  assert_contains "$saved_file" "$CLAUDE_HANDOFFS_DIR/acme-api/" "project folder"
  assert_contains "$(cat "$saved_file")" "branch: feature" "branch field"
  assert_contains "$(cat "$saved_file")" "worktree: feature-tree" "worktree field"
}

test_save_from_a_worktree_of_a_hidden_bare_repository_files_under_the_folder_holding_it() {
  run_git clone -q --bare "$repository_dir" "$sandbox_dir/billing/.bare"
  run_git -C "$sandbox_dir/billing/.bare" worktree add -q "$sandbox_dir/billing/main" main
  cd "$sandbox_dir/billing/main" || exit 1
  run_handoff save < <(valid_handoff_body)
  local saved_file
  saved_file="$(saved_handoff_files)"
  assert_contains "$saved_file" "$CLAUDE_HANDOFFS_DIR/billing/" "project folder"
  assert_contains "$(cat "$saved_file")" "project: billing" "project field"
  assert_contains "$(cat "$saved_file")" "worktree: main" "worktree field"
}

test_save_from_the_folder_holding_a_hidden_bare_repository_files_under_that_folder() {
  run_git clone -q --bare "$repository_dir" "$sandbox_dir/billing/.bare"
  printf 'gitdir: ./.bare\n' > "$sandbox_dir/billing/.git"
  cd "$sandbox_dir/billing" || exit 1
  run_handoff save < <(valid_handoff_body)
  local saved_file
  saved_file="$(saved_handoff_files)"
  assert_contains "$saved_file" "$CLAUDE_HANDOFFS_DIR/billing/" "project folder"
  assert_contains "$(cat "$saved_file")" "worktree: none" "worktree field"
}

test_save_from_a_worktree_inside_a_bare_repository_files_under_the_repository_name() {
  run_git clone -q --bare "$repository_dir" "$sandbox_dir/billing"
  run_git -C "$sandbox_dir/billing" worktree add -q "$sandbox_dir/billing/main" main
  cd "$sandbox_dir/billing/main" || exit 1
  run_handoff save < <(valid_handoff_body)
  assert_contains "$(saved_handoff_files)" "$CLAUDE_HANDOFFS_DIR/billing/" "project folder"
}

test_save_without_a_chosen_folder_files_in_the_workdesk_documents_folder() {
  run_handoff_with_default_store "" save < <(valid_handoff_body)
  assert_equals 0 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "Saved handoff: $sandbox_dir/home/Documents/Workdesk/Handoffs/acme-api/" "saved path"
}

test_save_ignores_a_moved_claude_config_folder() {
  run_handoff_with_default_store "$sandbox_dir/claude-config" save < <(valid_handoff_body)
  assert_equals 0 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "Saved handoff: $sandbox_dir/home/Documents/Workdesk/Handoffs/acme-api/" "saved path"
}

test_save_files_in_a_chosen_workdesk_folder() {
  handoff_output="$(env -u CLAUDE_HANDOFFS_DIR HOME="$sandbox_dir/home" CLAUDE_WORKDESK_DIR="$sandbox_dir/desk" "$HANDOFF_SCRIPT" save < <(valid_handoff_body) 2>&1)"
  assert_contains "$handoff_output" "Saved handoff: $sandbox_dir/desk/Handoffs/acme-api/" "saved path"
}

test_list_points_at_handoffs_left_in_the_earlier_folder() {
  local earlier_project_dir="$sandbox_dir/home/.claude/handoffs/acme-api"
  mkdir -p "$earlier_project_dir"
  printf 'earlier handoff\n' > "$earlier_project_dir/2026-01-01-090000-older-work.md"
  run_handoff_with_default_store "" list
  assert_equals 0 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "No handoffs saved for acme-api" "message"
  assert_contains "$handoff_output" "$earlier_project_dir" "earlier folder"
  assert_contains "$handoff_output" "$sandbox_dir/home/Documents/Workdesk/Handoffs/" "folder to move it into"
}

test_list_points_at_handoffs_left_in_the_first_folder() {
  local first_project_dir="$sandbox_dir/home/.local/share/claude-handoffs/acme-api"
  mkdir -p "$first_project_dir"
  printf 'earlier handoff\n' > "$first_project_dir/2026-01-01-090000-older-work.md"
  run_handoff_with_default_store "" list
  assert_contains "$handoff_output" "$first_project_dir" "earlier folder"
}

test_list_stays_quiet_about_the_earlier_folder_when_it_is_absent() {
  run_handoff_with_default_store "" list
  assert_not_contains "$handoff_output" "earlier version" "earlier folder"
}

test_save_outside_a_repository_files_under_the_folder_name() {
  mkdir -p "$sandbox_dir/loose notes"
  cd "$sandbox_dir/loose notes" || exit 1
  run_handoff save < <(valid_handoff_body)
  local saved_file
  saved_file="$(saved_handoff_files)"
  assert_contains "$saved_file" "$CLAUDE_HANDOFFS_DIR/loose-notes/" "project folder"
  assert_contains "$(cat "$saved_file")" "branch: none" "branch field"
  assert_contains "$(cat "$saved_file")" "worktree: none" "worktree field"
  assert_contains "$(cat "$saved_file")" "commit: none" "commit field"
}

test_save_escapes_quotes_in_the_title() {
  run_handoff save < <(valid_handoff_body | sed '1s/.*/# Fix the "next" parameter/')
  assert_contains "$(cat "$(saved_handoff_files)")" 'title: "Fix the \"next\" parameter"' "title field"
  assert_contains "$(saved_handoff_files)" "-fix-the-next-parameter.md" "slug"
}

test_save_twice_with_the_same_title_keeps_both_files() {
  run_handoff save < <(valid_handoff_body)
  run_handoff save < <(valid_handoff_body)
  assert_equals 2 "$(saved_handoff_count)" "saved file count"
}

test_save_rejects_a_missing_section() {
  run_handoff save < <(valid_handoff_body | sed '/^## Decisions and dead ends$/,/^## Files, commands and checks$/{/^## Files, commands and checks$/!d;}')
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "missing section: ## Decisions and dead ends" "problem"
  assert_equals 0 "$(saved_handoff_count)" "saved file count"
}

test_save_rejects_an_unknown_section() {
  run_handoff save < <(valid_handoff_body; printf '\n## Notes\n\nExtra.\n')
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "unknown section: ## Notes" "problem"
  assert_equals 0 "$(saved_handoff_count)" "saved file count"
}

test_save_rejects_a_renamed_section() {
  run_handoff save < <(valid_handoff_body | sed 's/^## Done$/## Done so far/')
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "missing section: ## Done" "missing problem"
  assert_contains "$handoff_output" "unknown section: ## Done so far" "unknown problem"
}

test_save_rejects_sections_out_of_order() {
  run_handoff save < <(build_handoff_body "Fix login redirect loop" \
    "Current state" "- One test fails." \
    "Goal" "Stop the redirect loop." \
    "Done" "- Reproduced the loop." \
    "Next steps" "- [ ] Fix it." \
    "User instructions and constraints" "None." \
    "Decisions and dead ends" "None." \
    "Files, commands and checks" "- \`src/auth/redirect.ts\`" \
    "Open questions" "None.")
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "sections are out of order" "problem"
  assert_equals 0 "$(saved_handoff_count)" "saved file count"
}

test_save_rejects_a_repeated_section() {
  run_handoff save < <(valid_handoff_body; printf '\n## Goal\n\nAgain.\n')
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "repeated section: ## Goal" "problem"
}

test_save_rejects_an_empty_section() {
  run_handoff save < <(valid_handoff_body | sed '/^- Keep the session cookie name as it is\.$/d')
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "empty section: ## User instructions and constraints" "problem"
  assert_contains "$handoff_output" "None." "tells how to mark nothing"
}

test_save_rejects_none_written_as_a_bullet() {
  run_handoff save < <(valid_handoff_body | sed 's/^None\.$/- None./')
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "write None. on a line of its own in ## Open questions, found: - None." "problem"
  assert_equals 0 "$(saved_handoff_count)" "saved file count"
}

test_save_rejects_none_beside_other_content() {
  run_handoff save < <(valid_handoff_body; printf -- '- Which cookie name applies?\n')
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "## Open questions says None. and also has other content" "problem"
}

test_save_rejects_a_body_without_a_title() {
  run_handoff save < <(valid_handoff_body | sed '1d')
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "first line must be the title" "problem"
  assert_not_contains "$handoff_output" "missing section" "sections are still recognised"
}

test_save_rejects_a_title_longer_than_eighty_characters() {
  local long_title
  long_title="$(printf 'a%.0s' $(seq 1 81))"
  run_handoff save < <(valid_handoff_body | sed "1s/.*/# $long_title/")
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "title is longer than 80 characters" "problem"
}

test_save_rejects_a_second_title_line() {
  run_handoff save < <(valid_handoff_body; printf '\n# Another title\n')
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "only one title line is allowed" "problem"
}

test_save_rejects_text_before_the_first_section() {
  run_handoff save < <(valid_handoff_body | sed '1a\
\
You are continuing work on the login page.')
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "text between the title and ## Goal" "problem"
}

test_save_ignores_headings_inside_code_fences() {
  run_handoff save < <(valid_handoff_body | sed 's/^- Keep the session cookie name as it is\.$/```\
## Not a section\
# Not a title\
```/')
  assert_equals 0 "$handoff_exit_code" "exit code"
  assert_equals 1 "$(saved_handoff_count)" "saved file count"
}

test_save_rejects_an_unclosed_code_fence() {
  run_handoff save < <(valid_handoff_body; printf '\n```\nnpm test\n')
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "code fence is never closed" "problem"
}

test_save_rejects_next_steps_written_as_a_numbered_list() {
  run_handoff save < <(valid_handoff_body | sed 's/^- \[ \] Make/1. Make/')
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "## Next steps must be a checklist: write each item as - [ ] (or None.)" "problem"
}

test_save_rejects_a_plain_bullet_among_the_next_steps() {
  run_handoff save < <(valid_handoff_body | sed 's/^- \[ \] Run the full/- Run the full/')
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "## Next steps must be a checklist: write each item as - [ ] (or None.)" "problem"
}

test_save_accepts_next_steps_marked_as_none() {
  run_handoff save < <(valid_handoff_body | sed -e 's/^1\. Make.*/None./' -e '/^2\. Run the full suite\.$/d')
  assert_equals 0 "$handoff_exit_code" "exit code"
}

test_save_rejects_the_unfilled_template() {
  run_handoff save < <("$HANDOFF_SCRIPT" template)
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "placeholder left in the title" "title problem"
  assert_contains "$handoff_output" "placeholder left in ## Goal" "section problem"
  assert_equals 0 "$(saved_handoff_count)" "saved file count"
}

test_save_rejects_an_empty_body() {
  run_handoff save < /dev/null
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "handoff is empty" "problem"
}

test_save_lists_every_problem_and_the_required_layout() {
  run_handoff save < <(valid_handoff_body | sed -e 's/^## Done$/## Finished/' -e 's/^None\.$//')
  assert_contains "$handoff_output" "missing section: ## Done" "missing problem"
  assert_contains "$handoff_output" "unknown section: ## Finished" "unknown problem"
  assert_contains "$handoff_output" "empty section: ## Open questions" "empty problem"
  assert_contains "$handoff_output" "$("$HANDOFF_SCRIPT" template)" "required layout"
}

test_template_lists_the_sections_in_the_required_order() {
  local template_headings
  template_headings="$("$HANDOFF_SCRIPT" template | grep '^## ' | tr '\n' '|')"
  assert_equals "## Goal|## Current state|## Done|## Next steps|## User instructions and constraints|## Decisions and dead ends|## Files, commands and checks|## Open questions|" "$template_headings" "headings"
}

test_save_skill_shows_the_same_template_as_the_script() {
  local template
  template="$("$HANDOFF_SCRIPT" template)"
  assert_contains "$template" "## Goal" "template"
  assert_contains "$(cat "$SAVE_SKILL_FILE")" "$template" "template in the save skill"
}

test_save_skill_opens_the_saved_handoff_in_the_workdesk_app() {
  local save_skill
  save_skill="$(cat "$SAVE_SKILL_FILE")"
  assert_contains "$save_skill" 'workdesk open "<path>"' "the open step in the save skill"
  assert_contains "$save_skill" 'Bash(workdesk open *)' "the open command is allowed in the save skill"
}

test_list_shows_this_project_newest_first() {
  write_stored_handoff "2026-01-01-090000-older-work" "Older work"
  write_stored_handoff "2026-03-05-101500-newer-work" "Newer work"
  mkdir -p "$CLAUDE_HANDOFFS_DIR/other-project"
  cp "$CLAUDE_HANDOFFS_DIR/acme-api/2026-01-01-090000-older-work.md" "$CLAUDE_HANDOFFS_DIR/other-project/2026-06-01-000000-elsewhere.md"
  run_handoff list
  assert_equals 0 "$handoff_exit_code" "exit code"
  assert_equals "2026-03-05-101500-newer-work  main  Newer work" "$(printf '%s\n' "$handoff_output" | sed -n '1p')" "first line"
  assert_equals "2026-01-01-090000-older-work  main  Older work" "$(printf '%s\n' "$handoff_output" | sed -n '2p')" "second line"
  assert_not_contains "$handoff_output" "elsewhere" "other projects are left out"
}

test_list_says_when_there_are_no_handoffs() {
  run_handoff list
  assert_equals 0 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "No handoffs saved for acme-api" "message"
}

test_show_prints_the_newest_handoff_and_its_path() {
  write_stored_handoff "2026-01-01-090000-older-work" "Older work"
  write_stored_handoff "2026-03-05-101500-newer-work" "Newer work"
  run_handoff show
  assert_equals 0 "$handoff_exit_code" "exit code"
  assert_equals "File: $CLAUDE_HANDOFFS_DIR/acme-api/2026-03-05-101500-newer-work.md" "$(printf '%s\n' "$handoff_output" | sed -n '1p')" "first line"
  assert_contains "$handoff_output" 'title: "Newer work"' "front matter"
  assert_contains "$handoff_output" "## Next steps" "body"
}

test_show_finds_a_handoff_by_part_of_its_id() {
  write_stored_handoff "2026-01-01-090000-older-work" "Older work"
  write_stored_handoff "2026-03-05-101500-newer-work" "Newer work"
  run_handoff show older
  assert_equals 0 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" 'title: "Older work"' "front matter"
}

test_show_refuses_an_id_that_matches_several_handoffs() {
  write_stored_handoff "2026-01-01-090000-older-work" "Older work"
  write_stored_handoff "2026-03-05-101500-newer-work" "Newer work"
  run_handoff show work
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "2026-01-01-090000-older-work" "first match"
  assert_contains "$handoff_output" "2026-03-05-101500-newer-work" "second match"
  assert_not_contains "$handoff_output" "## Goal" "no handoff is printed"
}

test_show_fails_when_no_handoff_matches() {
  write_stored_handoff "2026-01-01-090000-older-work" "Older work"
  run_handoff show missing
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "No handoff of acme-api matches missing" "message"
}

test_show_fails_when_there_are_no_handoffs() {
  run_handoff show
  assert_equals 1 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "No handoffs saved for acme-api" "message"
}

test_state_reports_the_branch_recent_commits_and_uncommitted_files() {
  printf 'first\n' > tracked.txt
  run_git add tracked.txt
  run_git commit -q -m "feat: add tracked file"
  printf 'second\n' >> tracked.txt
  printf 'draft\n' > untracked.txt
  run_handoff state
  assert_equals 0 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "Branch: main" "branch"
  assert_contains "$handoff_output" "Worktree: acme-api" "worktree"
  assert_contains "$handoff_output" "$(git rev-parse --short HEAD) feat: add tracked file" "latest commit"
  assert_contains "$handoff_output" " initial" "earlier commit"
  assert_contains "$handoff_output" " M tracked.txt" "modified file"
  assert_contains "$handoff_output" "?? untracked.txt" "untracked file"
  assert_contains "$handoff_output" "tracked.txt | 1 +" "size of the change"
}

test_state_says_when_nothing_is_uncommitted() {
  run_handoff state
  assert_equals 0 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "Uncommitted changes: none" "uncommitted changes"
}

test_state_outside_a_repository_says_so() {
  mkdir -p "$sandbox_dir/loose-notes"
  cd "$sandbox_dir/loose-notes" || exit 1
  run_handoff state
  assert_equals 0 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "Not a git repository" "message"
}

test_doctor_in_a_worktree_reports_the_parent_project_and_its_handoffs() {
  write_stored_handoff "2026-01-01-090000-older-work" "Older work"
  write_stored_handoff "2026-03-05-101500-newer-work" "Newer work"
  local installed_copy="$sandbox_dir/home/.claude/plugins/cache/market/handoff/0.1.0/scripts/handoff.sh"
  mkdir -p "$(dirname "$installed_copy")"
  touch "$installed_copy"
  run_git worktree add -q "$sandbox_dir/acme-api-feature" -b feature
  cd "$sandbox_dir/acme-api-feature" || exit 1
  handoff_output="$(env -u CLAUDE_CONFIG_DIR HOME="$sandbox_dir/home" "$HANDOFF_SCRIPT" doctor 2>&1)"
  handoff_exit_code=$?
  assert_equals 0 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "Script: $HANDOFF_SCRIPT" "script path"
  assert_matches "$handoff_output" "Plugin version: [0-9]+\.[0-9]+\.[0-9]+" "plugin version"
  assert_contains "$handoff_output" "Worktree root: $sandbox_dir/acme-api-feature" "worktree root"
  assert_contains "$handoff_output" "Git common dir: $repository_dir/.git" "git common dir"
  assert_contains "$handoff_output" "Project: acme-api" "project name"
  assert_contains "$handoff_output" "Handoffs dir: $CLAUDE_HANDOFFS_DIR/acme-api" "handoffs dir"
  assert_contains "$handoff_output" "$installed_copy" "installed copy"
  assert_contains "$handoff_output" "2026-03-05-101500-newer-work  main  Newer work" "listed handoff"
}

test_unknown_command_prints_usage() {
  run_handoff frobnicate
  assert_equals 2 "$handoff_exit_code" "exit code"
  assert_contains "$handoff_output" "Usage:" "usage"
}

for test_name in $(declare -F | sed -n 's/^declare -f \(test_.*\)$/\1/p'); do
  run_test "$test_name"
done

printf '\n%d passed, %d failed\n' "$passed_test_count" "$failed_test_count"
[ "$failed_test_count" -eq 0 ]
