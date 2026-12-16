#!/usr/bin/env bash
set -euo pipefail

SECTION_NAMES=(
  "Goal"
  "Current state"
  "Done"
  "Next steps"
  "User instructions and constraints"
  "Decisions and dead ends"
  "Files, commands and checks"
  "Open questions"
)
SECTION_GUIDANCE=(
  "<The user's request in their own words and what done looks like, in two or three sentences.>"
  "<Bullets: whether it builds and the checks pass, what was in flight at the stop, what is uncommitted.>"
  "<Bullets: only the finished items a next step builds on or could repeat, one line each, with the check that proved it or the words not verified.>"
  "<Checklist in order, each item written - [ ] step. Item 1 names the file, the command and the result to expect. Later items take one line each. Add if X, then Y for known risks.>"
  "<Bullets: the user's corrections, preferences and standing rules that still apply to the remaining work, quoted word for word.>"
  "<Bullets: each choice the next session could reopen, with its reason and who made it, and each dropped approach it could retry, with what went wrong.>"
  "<Bullets: each file a next step opens or changes with its role, and each command that builds, runs or tests the work, exactly as run, with the result to expect.>"
  "<Bullets: what is blocked on the user, and each assumption made in place of an answer.>"
)
SECTION_COUNT=${#SECTION_NAMES[@]}
FIRST_SECTION_NAME="${SECTION_NAMES[0]}"
CHECKLIST_SECTION_NAME="Next steps"
TITLE_PLACEHOLDER="<Short title naming the work>"
NOTHING_TO_RECORD="None."
MAX_TITLE_LENGTH=80
MAX_SLUG_LENGTH=50
RECENT_COMMIT_COUNT=10
MAX_STATE_LIST_LINES=40

TITLE_LINE_PATTERN='^#[[:space:]]+(.*)$'
SECTION_LINE_PATTERN='^##[[:space:]]*(.*)$'
CODE_FENCE_PATTERN='^(```|~~~)'
PLACEHOLDER_PATTERN='^<.*>$'
CHECKLIST_ITEM_PATTERN='^[-*+][[:space:]]+\[[ xX]\][[:space:]]'
TOP_LEVEL_LIST_ITEM_PATTERN='^([-*+]|[0-9]+[.)])[[:space:]]'
BLANK_LINE_PATTERN='^[[:space:]]*$'
MISWRITTEN_NOTHING_TO_RECORD_PATTERN='^([-*+][[:space:]]+)?None\.?$'

handoff_problems=""
handoff_body_file=""

print_usage() {
  cat <<'USAGE'
Usage: handoff.sh <command>

  state       print the repository's branch, worktree, recent commits and uncommitted changes
  save        read a handoff on standard input, check its layout, and save it
  list        list this project's handoffs, newest first
  show [id]   print the newest handoff, or the one whose id contains [id]
  template    print the layout every handoff must follow
  doctor      print where this script looks for handoffs and why, to debug an empty list
USAGE
}

print_template() {
  local section_index
  printf '# %s\n' "$TITLE_PLACEHOLDER"
  for ((section_index = 0; section_index < SECTION_COUNT; section_index++)); do
    printf '\n## %s\n\n%s\n' "${SECTION_NAMES[section_index]}" "${SECTION_GUIDANCE[section_index]}"
  done
}

report_problem() {
  handoff_problems="${handoff_problems}- $1"$'\n'
}

trim_whitespace() {
  local text="$1"
  text="${text#"${text%%[![:space:]]*}"}"
  text="${text%"${text##*[![:space:]]}"}"
  printf '%s' "$text"
}

is_required_section() {
  local section_index
  for ((section_index = 0; section_index < SECTION_COUNT; section_index++)); do
    if [ "${SECTION_NAMES[section_index]}" = "$1" ]; then
      return 0
    fi
  done
  return 1
}

find_handoff_problems() {
  local body_file="$1"
  local line section_index found_index occurrence_count
  local title=""
  local has_read_first_line=0
  local is_inside_code_fence=0
  local has_text_before_first_section=0
  local has_reported_unchecked_step=0
  local current_section=""
  local current_section_content_line_count=0
  local current_section_says_nothing_to_record=0
  local current_section_has_placeholder=0
  local found_section_names=()
  local found_section_count=0

  close_current_section() {
    if [ -z "$current_section" ]; then
      return 0
    fi
    if [ "$current_section_content_line_count" -eq 0 ]; then
      report_problem "empty section: ## $current_section (write $NOTHING_TO_RECORD when there is nothing to record)"
    elif [ "$current_section_says_nothing_to_record" -eq 1 ] && [ "$current_section_content_line_count" -gt 1 ]; then
      report_problem "## $current_section says $NOTHING_TO_RECORD and also has other content, keep one or the other"
    fi
  }

  note_section_content() {
    local content_line="$1"
    if [ -z "$current_section" ]; then
      if [ "$has_text_before_first_section" -eq 0 ]; then
        has_text_before_first_section=1
        report_problem "text between the title and ## $FIRST_SECTION_NAME is not allowed: $content_line"
      fi
      return 0
    fi
    current_section_content_line_count=$((current_section_content_line_count + 1))
    if [ "$content_line" = "$NOTHING_TO_RECORD" ]; then
      current_section_says_nothing_to_record=1
      return 0
    fi
    if [[ "$content_line" =~ $MISWRITTEN_NOTHING_TO_RECORD_PATTERN ]]; then
      report_problem "write $NOTHING_TO_RECORD on a line of its own in ## $current_section, found: $content_line"
      return 0
    fi
    if [ "$current_section" = "$CHECKLIST_SECTION_NAME" ] && [ "$has_reported_unchecked_step" -eq 0 ] &&
      { [ "$current_section_content_line_count" -eq 1 ] || [[ "$content_line" =~ $TOP_LEVEL_LIST_ITEM_PATTERN ]]; } &&
      [[ ! "$content_line" =~ $CHECKLIST_ITEM_PATTERN ]]; then
      has_reported_unchecked_step=1
      report_problem "## $CHECKLIST_SECTION_NAME must be a checklist: write each item as - [ ] (or $NOTHING_TO_RECORD)"
    fi
    if [[ "$content_line" =~ $PLACEHOLDER_PATTERN ]] && [ "$current_section_has_placeholder" -eq 0 ]; then
      current_section_has_placeholder=1
      report_problem "placeholder left in ## $current_section: $content_line"
    fi
  }

  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    if [ "$is_inside_code_fence" -eq 1 ]; then
      if [[ "$line" =~ $CODE_FENCE_PATTERN ]]; then
        is_inside_code_fence=0
      fi
      continue
    fi
    if [[ "$line" =~ $BLANK_LINE_PATTERN ]]; then
      continue
    fi
    if [ "$has_read_first_line" -eq 0 ]; then
      has_read_first_line=1
      if [[ "$line" =~ $TITLE_LINE_PATTERN ]]; then
        title="$(trim_whitespace "${BASH_REMATCH[1]}")"
        if [ "${#title}" -gt "$MAX_TITLE_LENGTH" ]; then
          report_problem "title is longer than $MAX_TITLE_LENGTH characters"
        fi
        if [[ "$title" =~ $PLACEHOLDER_PATTERN ]]; then
          report_problem "placeholder left in the title: $title"
        fi
        continue
      fi
      report_problem "the first line must be the title, written as: # $TITLE_PLACEHOLDER"
    fi
    if [[ "$line" =~ $CODE_FENCE_PATTERN ]]; then
      is_inside_code_fence=1
      note_section_content "$line"
      continue
    fi
    if [[ "$line" =~ $SECTION_LINE_PATTERN ]]; then
      close_current_section
      current_section="$(trim_whitespace "${BASH_REMATCH[1]}")"
      current_section_content_line_count=0
      current_section_says_nothing_to_record=0
      current_section_has_placeholder=0
      found_section_names[found_section_count]="$current_section"
      found_section_count=$((found_section_count + 1))
      continue
    fi
    if [[ "$line" =~ $TITLE_LINE_PATTERN ]]; then
      report_problem "only one title line is allowed, found another: $line"
      continue
    fi
    note_section_content "$line"
  done < "$body_file"
  close_current_section

  if [ "$has_read_first_line" -eq 0 ]; then
    report_problem "the handoff is empty"
  fi
  if [ "$is_inside_code_fence" -eq 1 ]; then
    report_problem "a code fence is never closed"
  fi

  local has_wrong_section_set=0
  for ((section_index = 0; section_index < SECTION_COUNT; section_index++)); do
    occurrence_count=0
    for ((found_index = 0; found_index < found_section_count; found_index++)); do
      if [ "${found_section_names[found_index]}" = "${SECTION_NAMES[section_index]}" ]; then
        occurrence_count=$((occurrence_count + 1))
      fi
    done
    if [ "$occurrence_count" -eq 0 ]; then
      has_wrong_section_set=1
      report_problem "missing section: ## ${SECTION_NAMES[section_index]}"
    elif [ "$occurrence_count" -gt 1 ]; then
      has_wrong_section_set=1
      report_problem "repeated section: ## ${SECTION_NAMES[section_index]}"
    fi
  done
  for ((found_index = 0; found_index < found_section_count; found_index++)); do
    if ! is_required_section "${found_section_names[found_index]}"; then
      has_wrong_section_set=1
      report_problem "unknown section: ## ${found_section_names[found_index]}"
    fi
  done
  if [ "$has_wrong_section_set" -eq 0 ]; then
    for ((section_index = 0; section_index < SECTION_COUNT; section_index++)); do
      if [ "${found_section_names[section_index]}" != "${SECTION_NAMES[section_index]}" ]; then
        report_problem "sections are out of order, keep the order of the layout below"
        break
      fi
    done
  fi

  validated_title="$title"
}

handoffs_root_dir() {
  printf '%s\n' "${CLAUDE_HANDOFFS_DIR:-${CLAUDE_WORKDESK_DIR:-$HOME/Documents/Workdesk}/Handoffs}"
}

earlier_handoffs_root_dirs() {
  printf '%s\n' "$HOME/.claude/handoffs" "${XDG_DATA_HOME:-$HOME/.local/share}/claude-handoffs"
}

is_inside_git_repository() {
  git rev-parse --git-dir >/dev/null 2>&1
}

resolve_project_name() {
  local git_common_dir project_dir
  if is_inside_git_repository; then
    git_common_dir="$(cd "$(git rev-parse --git-common-dir)" && pwd -P)"
    if [[ "$(basename "$git_common_dir")" == .* ]]; then
      project_dir="$(dirname "$git_common_dir")"
    else
      project_dir="${git_common_dir%.git}"
    fi
  else
    project_dir="$(pwd -P)"
  fi
  basename "$project_dir" | LC_ALL=C sed 's/[^A-Za-z0-9._-]/-/g'
}

project_handoffs_dir() {
  printf '%s/%s\n' "$(handoffs_root_dir)" "$(resolve_project_name)"
}

slugify() {
  local slug
  slug="$(printf '%s' "$1" | LC_ALL=C tr '[:upper:]' '[:lower:]' | LC_ALL=C sed -e 's/[^a-z0-9]\{1,\}/-/g' -e 's/^-//' -e 's/-$//')"
  slug="${slug:0:MAX_SLUG_LENGTH}"
  slug="${slug%-}"
  printf '%s\n' "${slug:-handoff}"
}

quote_for_yaml() {
  local escaped="${1//\\/\\\\}"
  escaped="${escaped//\"/\\\"}"
  printf '"%s"' "$escaped"
}

unquote_from_yaml() {
  local unquoted="${1#\"}"
  unquoted="${unquoted%\"}"
  unquoted="${unquoted//\\\"/\"}"
  unquoted="${unquoted//\\\\/\\}"
  printf '%s' "$unquoted"
}

current_branch_name() {
  local branch
  if ! is_inside_git_repository; then
    printf 'none\n'
    return 0
  fi
  branch="$(git branch --show-current 2>/dev/null || true)"
  printf '%s\n' "${branch:-detached}"
}

current_worktree_name() {
  local worktree_dir
  worktree_dir="$(git rev-parse --show-toplevel 2>/dev/null || true)"
  if [ -z "$worktree_dir" ]; then
    printf 'none\n'
    return 0
  fi
  basename "$worktree_dir"
}

current_commit_id() {
  local commit
  commit="$(git rev-parse --short HEAD 2>/dev/null || true)"
  printf '%s\n' "${commit:-none}"
}

has_uncommitted_changes() {
  if is_inside_git_repository && [ -n "$(git status --porcelain 2>/dev/null)" ]; then
    printf 'true\n'
  else
    printf 'false\n'
  fi
}

choose_unused_handoff_path() {
  local path_without_extension="$1"
  local candidate_path="$path_without_extension.md"
  local copy_number=2
  while [ -e "$candidate_path" ]; do
    candidate_path="$path_without_extension-$copy_number.md"
    copy_number=$((copy_number + 1))
  done
  printf '%s\n' "$candidate_path"
}

save_handoff() {
  local created_at file_timestamp target_dir target_path
  handoff_body_file="$(mktemp)"
  trap 'rm -f "$handoff_body_file"' EXIT
  cat > "$handoff_body_file"

  find_handoff_problems "$handoff_body_file"
  if [ -n "$handoff_problems" ]; then
    {
      printf 'Handoff rejected, nothing was saved. Fix these and save again:\n%s\n' "$handoff_problems"
      printf 'Every handoff must follow this layout:\n\n'
      print_template
    } >&2
    exit 1
  fi

  created_at="$(date +%Y-%m-%dT%H:%M:%S%z)"
  file_timestamp="${created_at:0:10}-${created_at:11:2}${created_at:14:2}${created_at:17:2}"
  target_dir="$(project_handoffs_dir)"
  mkdir -p "$target_dir"
  target_path="$(choose_unused_handoff_path "$target_dir/$file_timestamp-$(slugify "$validated_title")")"

  {
    printf -- '---\n'
    printf 'title: %s\n' "$(quote_for_yaml "$validated_title")"
    printf 'project: %s\n' "$(resolve_project_name)"
    printf 'branch: %s\n' "$(current_branch_name)"
    printf 'worktree: %s\n' "$(current_worktree_name)"
    printf 'commit: %s\n' "$(current_commit_id)"
    printf 'uncommitted_changes: %s\n' "$(has_uncommitted_changes)"
    printf 'created: %s\n' "$created_at"
    printf 'cwd: %s\n' "$(pwd -P)"
    printf -- '---\n\n'
    tr -d '\r' < "$handoff_body_file" | sed '/./,$!d'
  } > "$target_path"

  printf 'Saved handoff: %s\n' "$target_path"
}

list_handoff_paths_newest_first() {
  local target_dir
  target_dir="$(project_handoffs_dir)"
  if [ -d "$target_dir" ]; then
    find "$target_dir" -maxdepth 1 -type f -name '*.md' | LC_ALL=C sort -r
  fi
}

read_front_matter_field() {
  local handoff_path="$1" field_name="$2"
  local line line_number=0
  while IFS= read -r line; do
    line_number=$((line_number + 1))
    if [ "$line_number" -gt 1 ] && [ "$line" = "---" ]; then
      return 0
    fi
    if [[ "$line" == "$field_name: "* ]]; then
      printf '%s\n' "${line#"$field_name: "}"
      return 0
    fi
  done < "$handoff_path"
}

handoff_id_of() {
  basename "$1" .md
}

print_no_handoffs_message() {
  local earlier_root_dir earlier_project_dir
  printf 'No handoffs saved for %s in %s\n' "$(resolve_project_name)" "$(project_handoffs_dir)"
  while IFS= read -r earlier_root_dir; do
    earlier_project_dir="$earlier_root_dir/$(resolve_project_name)"
    if [ -d "$earlier_project_dir" ] && [ "$earlier_project_dir" != "$(project_handoffs_dir)" ]; then
      printf 'An earlier version saved handoffs in %s\nMove that folder into %s/ to use them.\n' "$earlier_project_dir" "$(handoffs_root_dir)"
    fi
  done < <(earlier_handoffs_root_dirs)
}

list_handoffs() {
  local handoff_paths handoff_path
  handoff_paths="$(list_handoff_paths_newest_first)"
  if [ -z "$handoff_paths" ]; then
    print_no_handoffs_message
    return 0
  fi
  while IFS= read -r handoff_path; do
    printf '%s  %s  %s\n' \
      "$(handoff_id_of "$handoff_path")" \
      "$(read_front_matter_field "$handoff_path" branch)" \
      "$(unquote_from_yaml "$(read_front_matter_field "$handoff_path" title)")"
  done <<< "$handoff_paths"
}

show_handoff() {
  local requested_id="${1:-}"
  local handoff_paths handoff_path
  local matching_paths=""
  local matching_count=0
  handoff_paths="$(list_handoff_paths_newest_first)"
  if [ -z "$handoff_paths" ]; then
    print_no_handoffs_message >&2
    exit 1
  fi

  while IFS= read -r handoff_path; do
    if [ -z "$requested_id" ] || [[ "$(handoff_id_of "$handoff_path")" == *"$requested_id"* ]]; then
      matching_paths="${matching_paths}${handoff_path}"$'\n'
      matching_count=$((matching_count + 1))
      if [ -z "$requested_id" ]; then
        break
      fi
    fi
  done <<< "$handoff_paths"

  if [ "$matching_count" -eq 0 ]; then
    printf 'No handoff of %s matches %s. Run the list command to see the ids.\n' "$(resolve_project_name)" "$requested_id" >&2
    exit 1
  fi
  if [ "$matching_count" -gt 1 ]; then
    {
      printf '%s matches %d handoffs. Give more of the id:\n' "$requested_id" "$matching_count"
      while IFS= read -r handoff_path; do
        if [ -n "$handoff_path" ]; then
          printf '  %s\n' "$(handoff_id_of "$handoff_path")"
        fi
      done <<< "$matching_paths"
    } >&2
    exit 1
  fi

  handoff_path="${matching_paths%$'\n'}"
  printf 'File: %s\n\n' "$handoff_path"
  cat "$handoff_path"
}

print_repository_state() {
  local uncommitted_files
  if ! is_inside_git_repository; then
    printf 'Not a git repository: %s\n' "$(pwd -P)"
    return 0
  fi
  printf 'Project: %s\n' "$(resolve_project_name)"
  printf 'Branch: %s\n' "$(current_branch_name)"
  printf 'Worktree: %s\n' "$(current_worktree_name)"
  printf '\nRecent commits, newest first:\n'
  git log --oneline -n "$RECENT_COMMIT_COUNT" 2>/dev/null || printf 'none\n'
  uncommitted_files="$(git status --short 2>/dev/null || true)"
  if [ -z "$uncommitted_files" ]; then
    printf '\nUncommitted changes: none\n'
    return 0
  fi
  printf '\nUncommitted changes:\n'
  printf '%s\n' "$uncommitted_files" | sed -n "1,${MAX_STATE_LIST_LINES}p"
  printf '\nSize of the uncommitted changes to tracked files:\n'
  { git diff --stat HEAD 2>/dev/null || true; } | sed -n "1,${MAX_STATE_LIST_LINES}p"
}

print_diagnosis() {
  local script_path plugin_dir plugin_version installed_plugins_dir
  script_path="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/$(basename "${BASH_SOURCE[0]}")"
  plugin_dir="$(dirname "$(dirname "$script_path")")"
  plugin_version="$(sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "$plugin_dir/.claude-plugin/plugin.json" 2>/dev/null | head -1)"
  installed_plugins_dir="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins"

  printf 'Script: %s\n' "$script_path"
  printf 'Plugin version: %s\n' "${plugin_version:-unknown}"
  printf 'Working directory: %s\n' "$(pwd -P)"
  if is_inside_git_repository; then
    printf 'Worktree root: %s\n' "$(cd "$(git rev-parse --show-toplevel)" && pwd -P)"
    printf 'Git common dir: %s\n' "$(cd "$(git rev-parse --git-common-dir)" && pwd -P)"
  else
    printf 'Worktree root: not a git repository\n'
  fi
  printf 'Project: %s\n' "$(resolve_project_name)"
  printf 'Handoffs dir: %s\n' "$(project_handoffs_dir)"
  printf '\nInstalled copies of this script under %s:\n' "$installed_plugins_dir"
  find "$installed_plugins_dir" -name handoff.sh -path '*/handoff/*/handoff.sh' 2>/dev/null || true
  printf '\nList output:\n'
  list_handoffs
}

command_name="${1:-}"
case "$command_name" in
  state) print_repository_state ;;
  save) save_handoff ;;
  list) list_handoffs ;;
  show) show_handoff "${2:-}" ;;
  template) print_template ;;
  doctor) print_diagnosis ;;
  *)
    print_usage >&2
    exit 2
    ;;
esac
