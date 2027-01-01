# Workdesk Agent Graph Specification (Draft v0.5 — Rep 0 Verified)

> **Status:** Draft v0.5 — **decisions locked, Rep 0 verified live**, and hardened with explicit compile-time loop-cap enforcement, fail-closed Diamond barriers, and 4-tool Figma pre-fetch (keeping all coding & verification nodes pure `--bare`, 0 MCP). Ready for **Phase 1A (`workdesk run <plan>`)** implementation.

## 1. Problem & Goal

Workdesk currently coordinates `/workdesk:plan` and `/workdesk:build` through long skill prompts policed by ~5,100 lines of reactive hooks (`plugins/workdesk/hooks/register.tsx`). On AWS Bedrock Claude 5.5 (5-minute prompt cache), this hits four recurring failure modes:

1. **Unverified plans & skipped exploration:** In plain chat, Opus skips `plan-scout` (burning 30–80k cold Opus tokens reading files directly) and skips `plan-reader` (the skeptic check). Weak plans then cause expensive stuck-step retries during Build.
2. **Stuck-step deadlocks and double cold Opus spend:** Every 2×-failed Haiku step routes to read-only `plan-updater` (`maxTurns: 20`), which mixes diagnosis with bookkeeping (`build-lessons`, plan edits, `workdesk check`) and hits a turn-17 `Edit` denial deadlock—or forces a second cold Opus spawn (`hard-step`).
3. **Oversized tool prefixes:** Normal Claude Code sessions load ~15–25k tokens of built-in tools, MCP servers, skills, hooks, and memory on every turn—multiplying cold cache writes and pushing Haiku 5.5 toward its >100k 5× pricing cliff.
4. **Weak self-written tests & noisy supervision:** When the same session writes both tests and code, tests can be shallow or weakened; meanwhile mid-build resets require manual `/clear` + Enter ceremony.

**Goal:** Run **the smallest deterministic Two-Stage Agent Graph** (`Plan Graph` → Human Approval → `Build Graph`) where **0-token TypeScript owns control flow, checks, locks, residue, and routing**, and **7 ultra-narrow v1 micro-agents (1–3 tools each)** perform one bounded job per node.

### Four Design Tests (Every Node Must Earn Its Keep)

1. **Removes fake waiting:** Independent read-only work (`CODE_SCOUT` partitioned recon; `VERIFIER` visual branch when Figma MCP is attached) fans out in parallel.
2. **Separates worker from checker in BOTH stages:** `PLAN_SKEPTIC` audits `PLAN_DRAFTER` before you read the plan; isolated `TEST_AUTHOR` and read-only `VERIFIER` guard `STEP_EDITOR` before `mark-verified`.
3. **Puts human gates where mistakes get expensive:** Optional Clarify Gate during planning, mandatory Plan Approval before building, `--approve-opus` before cold Opus rescue, and immediate `$0` pauses on environment blockers (`exit 127`, `ECONNREFUSED`).
4. **Leaves compounding residue behind it:** Every run updates pruned lessons (`build-lessons.mts`) and verified working check recipes (`<=1 KB`) without caching stale line numbers.

---

## 2. Non-Negotiable Requirements & Constraints

1. **Lowest possible Bedrock Claude 5.5 cost:**
   - Target pricing (AWS Bedrock Claude 5.5, **5-minute prompt cache only** — no 1h cache assumed):
     - **Haiku 5.5:** `$0.10` in / `$0.50` out / `$0.125` 5m write / `$0.01` cache read (`≤100k` context; **5× above 100k**).
     - **Sonnet 5.5:** `$2.00` in / `$10.00` out / `$2.50` 5m write / `$0.10` cache read (`20×` Haiku input).
     - **Opus 5.5:** `$4.00` in / `$20.00` out / `$5.00` 5m write / `$0.20` cache read (`40×` Haiku input; thinking tokens billed at `$20/1M` output).
     - Optional `WORKDESK_BEDROCK_REGIONAL=1` (+10% on non-`global.*` 4.5+ models).
   - Gate execution on confirmed Haiku 5.5 (`ANTHROPIC_DEFAULT_HAIKU_MODEL`, `WORKDESK_HAIKU_WORKER=1`, or proxy mode verified via Turn 1 `init` `responseModel === 'claude-haiku-5-5'`), preventing silent fallback to Haiku 4.5 (`10×` pricier).
2. **Extreme tool minimization (`1–3` built-in tools per v1 headless agent):**
   - Every headless node receives *only* the exact built-in tools required for its single job via `--bare`, `--tools`, `--allowedTools`, `--disable-slash-commands`, `--no-chrome`, and `--strict-mcp-config`.
   - **Zero `Bash` on planners, skeptics, code editors, test authors, rescue, and verifiers.** All layout checks, `Run:` codegen/build steps, `workdesk run-check`, `workdesk browser verify`, diffs, ticks, lessons, and locks run in **0-token deterministic Node CLI nodes**.
3. **Strict single responsibility & hard turn ceilings:**
   - Every headless agent has **one** clear contract and a tight `--max-turns` ceiling (`2–8` turns max), making runaway Opus loops structurally impossible.
4. **Strict Figma MCP scoping:**
   - The installed Figma MCP server must **never** be exposed to Stage 1 planning nodes (`CODE_SCOUT`, `PLAN_DRAFTER`, `PLAN_SKEPTIC`), backend/CLI coders, test authors, `OPUS_RESCUE`, or non-UI verifiers.
   - Figma MCP is attached **only** to agents implementing or visually testing a design in the browser (`STEP_EDITOR` UI-scoped session and `VERIFIER` visual branch), and **only** when a `figma.com` URL is linked (or `--figma`).
5. **Live per-turn AND combined cost visibility:**
   - Display each LLM turn's tool calls, context tokens, warm/cold status, **exact per-turn `$` cost** (coalesced by `(requestId, messageId)` so multi-block assistant events are never double-counted), and **running combined `$` cost**, plus an end-of-run per-agent Cost Ledger.
6. **Bulletproof verification & adversarial TDD:**
   - **Plan verification:** Adversarial `PLAN_SKEPTIC` + 0-token CLI layout & `Read:` path checks must pass before Human Plan Approval.
   - **Build verification:** On any step declaring `Test:`, isolated `TEST_AUTHOR` writes failing tests first; CLI classifies true red vs broken red and locks full test-file bytes for atomic restore; universal CLI `computeVerifyFingerprint` + independent read-only Sonnet `VERIFIER` must pass before `mark-verified`.
7. **Calm supervision & zero-cost pause/resume:**
   - Glanceable terminal stream, `Ctrl-C` steer/escalate/takeover/pause menu with child-group `AbortController` kill, `--approve-opus` ON by default, PID-checked per-repo lockfile, and durable checkpoints (`~/.local/share/workdesk/runs/<runId>.json`) reconciling live git/plan state on `--resume`.
8. **Zero runtime npm dependencies & portable core:**
   - Built inside `plugins/workdesk` first (Node 18+ built-ins only).
   - Keep `src/graph-runtime.mts` and `src/claude-driver.mts` strictly free of Workdesk imports (inject `priceUsage` from `spend.mts` as a callback) so the generic engine can be extracted later if needed.

---

## 3. Headless `claude -p` Bedrock & Auth Contract (Critical Implementation Rules)

Verified against Claude Code `2.1.358`:

1. **Preserve full Bedrock / Proxy / `apiKeyHelper` / `env` / `SessionStart` auth under `--bare`:**
   - `--bare` skips auto-loading `~/.claude/settings.json`, hooks, and keychain reads. Stripping `settings.json` too aggressively would drop `apiKeyHelper`, proxy `ANTHROPIC_BASE_URL` / `env` entries, model pins (`ANTHROPIC_DEFAULT_*_MODEL`), or user `SessionStart` env-bootstrap hooks (e.g. package-registry / artifact auth tokens written to `CLAUDE_ENV_FILE`).
   - **Required driver & preflight behavior:**
     1. **Load full `settings.json` `env` & auth config:** Read `~/.claude/settings.json` (respecting `CLAUDE_CONFIG_DIR`, plus project `settings.local.json` `env` if present), merge **all** configured `env` entries (proxy URLs, model pins, custom auth/registry vars) into `graphEnv`, and resolve the exact full model ID for `--model <fullId>`.
     2. **Bridge user `PreToolUse(Bash)` & `SessionStart` env-refresh hooks inside the 0-token CLI (in-memory only, 60s TTL debounce):**
        - Because headless LLM nodes have zero `Bash`, they stay pure `--bare` (`hooks: {}`) with zero per-turn hook overhead.
        - **On Preflight & `--resume`:** Run any non-Workdesk `SessionStart` hooks from `~/.claude/settings.json` with a private `0o600` temp `CLAUDE_ENV_FILE` into an in-memory-only `graphEnv`.
        - **Before CLI shell commands (`Run:` / `run-check`):** Run matching non-Workdesk `hooks.PreToolUse` (`Bash` / `*`) entries from `~/.claude/settings.json` by passing Claude Code's standard `PreToolUse` JSON payload (`{ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd }`) on stdin (plus a private `0o600` `CLAUDE_ENV_FILE`), debounced on a 60s TTL for back-to-back checks (always bypassing debounce on `--resume` or `401`/`403`/`ExpiredToken` retry). This transparently supports hooks that refresh on-disk credentials (e.g., `~/.npmrc`), write `CLAUDE_ENV_FILE`, or return `hookSpecificOutput.updatedInput.command` — while keeping `receipt.command` set to the original unsensitized command so **secrets are never written to receipts, logs, checkpoints, or LLM prompts** (`WORKDESK_GRAPH_SKIP_ENV_HOOKS=1` opts out).
     3. **Write a sanitized `0o600` temp `--settings <file>`:** Copy all auth/provider/helper/proxy keys verbatim (`apiKeyHelper`, `apiKeyHelperTtlMs`, `awsAuthRefresh`, `awsCredentialExport`, `otelHeadersHelper`, `env`, proxy settings) while explicitly disabling bloat (`hooks: {}`, `enabledPlugins: {}`, `extraKnownMarketplaces: {}`). Per `claude --help`, `apiKeyHelper` via `--settings` works natively under `--bare`.
     4. **Proxy-safe Cost HUD pricing:** `priceUsage()` falls back by requested Claude 5.5 family (`opus` / `sonnet` / `haiku`) whenever a proxy or ARN returns an opaque model ID, so per-turn and combined `$` never degrade to `$0.0000`.
2. **Exact required headless flags:**
   - Base flags on every node: `--bare --output-format stream-json --verbose --disable-slash-commands --no-chrome --strict-mcp-config --permission-prompts none --max-turns <N> --system-prompt-file <path> --tools <exactList> --allowedTools <exactList>`.
   - Edit nodes add `--permission-mode acceptEdits`; read-only nodes add `--permission-mode default --add-dir <packetDir>` (so `/tmp/workdesk-build-packet-...` and Workdesk docs are readable without prompts).
   - **Warm `--resume` nodes MUST pass `--system-prompt-snapshot on`:** `--bare` defaults system-prompt snapshotting to `off`, which risks silent 5-minute cache busts on `--resume`.
   - **Bounded `CLAUDE.md` injection:** Because `--bare` skips `CLAUDE.md`, CLI injects a `<=4 KB` excerpt of repo-root `CLAUDE.md` into `--system-prompt-file` on planning, skeptic, edit, and verify nodes.
3. **Figma MCP isolation & 4-tool pre-fetch (Rep 0 verified on `https://mcp.figma.com/mcp`):**
   - Rep 0 proved three critical facts live: (a) pure `--bare` runs at **79-token base prefix** with `apiKeyHelper` + proxy; (b) `--safe-mode` does not connect remote Figma MCP, whereas **`clean-oauth`** (`--setting-sources "" --disable-slash-commands --no-chrome --strict-mcp-config --mcp-config <figma-only.json> --settings <sanitized>`) connects cleanly with **`leakedMcps=0`**; (c) remote Figma MCP exposes **60 tools (+65,000 tokens)**, and `--disallowedTools` physically strips tool schemas from the prompt (`-43k+` tokens on just the 40 write/weave tools).
   - **Zero-MCP UI Build & Verify architecture:** When a plan or UI step references a `figma.com` URL (or `--figma`), run a single cheap **1–2 turn Haiku `FIGMA_FETCH`** step (`clean-oauth`, `--disallowedTools` stripping 56 of 60 Figma tools to keep ONLY `get_design_context`, `get_screenshot`, `get_metadata`, `get_variable_defs` → `~$0.002`) that writes `design-context.md` + `reference.png` into the run's private folder (`~/.local/share/workdesk/runs/<docId>/figma/`).
   - Both `STEP_EDITOR` (Haiku `--bare`, 0 MCP) and `VERIFIER` (Sonnet `--bare`, 0 MCP, **1 single cold write**) then read `design-context.md` + `reference.png` via `Read` (`--add-dir`), keeping **0 MCP schemas** on every coder and verifier and letting `STEP_EDITOR` share one warm Haiku session across mixed backend + UI steps. (Only if a UI step explicitly needs live interactive Figma querying does it attach 4-tool `clean-oauth`.)
4. **In-process library calls & `--no-open`:**
   - Call Workdesk functions (`saveDocument`, `findProblemsInFile`, `runCheck`, `setStepsDone`, `buildLessons`) in-process (or pass `--no-open` if shelling out) so draft retries never spawn browser tabs.

---

## 4. Lean v1 Micro-Agent Roster (7 Headless Agents, 1–3 Tools Max, 0 Bash)

### Stage 1 — Plan Graph (3 Micro-Agents · Strictly 0 MCPs)

| Agent Node | Single Responsibility | Model | Effort | Built-In `--tools` | Count | Figma MCP | Max Turns | Session Mode |
| --- | --- | --- | --- | --- | :---: | :---: | :---: | --- |
| **`CODE_SCOUT`** | Partitioned repo recon (`impl+callers` vs `tests+config`); receives `git ls-files` + scripts at `$0` | Haiku 5.5 | low | `Read, Glob, Grep` | **3** | **No** | **8** | Stateless (`1–2 ||`) |
| **`SHORTCUT_SCOUT`** *(conditional: `--ticket-search` only)* | Read-only Shortcut search/epic triage via `workdesk shortcut *` wrapper (explicit `sc-<id>` / URL / `--ticket` picker hydrate at `$0` with zero LLM call) | Haiku 5.5 | low | `Bash(workdesk shortcut *)` | **1** | **No** | **4** | Stateless (`||` with `CODE_SCOUT`) |
| **`PLAN_DRAFTER`** | Draft plan from Scout brief + Residue; optional 1-batch Clarify Gate; warm JSON-patch revision (`--fast` uses Haiku 5.5 for tiny 1–2 file tasks) | Opus 5.5 *(Haiku `--fast`)* | medium | `Read, Glob, Grep` | **3** | **No** | **5** | Warm `--resume` (`≤4m15s`) |
| **`PLAN_SKEPTIC`** | Adversarially try to break draft plan (callers, edge cases, fake checks, step size); Haiku default on routine plans, Sonnet on `--strict-plan` / `Needs judgement:` | Haiku 5.5 *(Sonnet strict/judgement)* | medium | `Read, Glob, Grep` | **3** | **No** | **6** | Stateless (`1` cycle default) |

### Stage 2 — Build Graph (4 Micro-Agents · Figma Scoped Strictly to UI Build/Verify)

| Agent Node | Single Responsibility | Model | Effort | Built-In `--tools` | Count | Figma MCP | Max Turns | Session Mode |
| --- | --- | --- | --- | --- | :---: | :---: | :---: | --- |
| **`TEST_AUTHOR`** *(only if step has `Test:`)* | Write failing test(s) for Step N in an isolated context before coding | **Adaptive:** Haiku 5.5 routine; Opus 5.5 on risky / `Needs judgement:` / `--strict-tdd` | medium | `Read, Edit, Write` | **3** | **No** | **4** | Warm `--resume` (`<50k` & `≤4m15s`) |
| **`STEP_EDITOR`** | Implement 1 routine step's prod code *(reads pre-fetched Figma brief/PNG on UI steps)* | Haiku 5.5 | medium | `Read, Edit, Write` | **3** | **No** *(via `$0.002` 4-tool `FIGMA_FETCH`)* | **6** | Warm `--resume` (`<55k` & `≤4m15s`) |
| **`OPUS_RESCUE`** | Diagnose + fix 1 stuck step OR implement 1 planned `Needs judgement:` step in **1 single cold Opus write** | Opus 5.5 | medium | `Read, Edit, Write` | **3** | **No** | **6** | Stateless (`1` unplanned/build) |
| **`VERIFIER`** | Independent spec/diff + visual audit in **1 single cold write** (Haiku for routine small builds; Sonnet deep on risky/large/UI diffs, `--full-verify`, or widen) | Haiku 5.5 *(Sonnet deep)* | low *(med deep)* | `Read` *(+`Glob,Grep` deep)* | **1** *(3 deep)* | **No** *(reads saved Figma PNG)* | **3** *(8 deep)* | Stateless |

*Why merging `OPUS_DIAGNOSE` + `OPUS_PATCHER` → `OPUS_RESCUE` wins:* Splitting them discarded a warm 20k Opus cache (`$0.14`) only to pay a second cold 20k Opus write (`$0.16` = `$0.30` total), and left no implementer for `Needs judgement:` steps. A single 3-tool, 0-`Bash`, `maxTurns: 6` `OPUS_RESCUE` costs **`~$0.16`** (1 cold write), handles both stuck steps and `Needs judgement:`, and structurally cannot loop because `maxTurns: 6` + 0 `Bash` caps every turn.

*Why adaptive `TEST_AUTHOR` wins:* Running Sonnet on every routine `Test:` step costs `$0.20–$0.25`/plan (10× the Haiku implementation), ping-pongs Bedrock's 5m cache, and violates Workdesk's "Sonnet = 100% read-only" rule. Isolated Haiku (`~$0.008`, still physically locked + Sonnet-verified) for routine tests + Opus 5.5 for risky/`Needs judgement:`/`--strict-tdd` tests saves `~$0.18–$0.22`/build.

### Phase 2 Earned Extensions (Deferred Until Real Runs Prove Need)

| Deferred Node | Trigger to Introduce | Tools |
| --- | --- | --- |
| **`TRIAGE_ROUTER`** (`workdesk start`) | Once `workdesk run` + `workdesk plan` are daily-driven | **0** (`""`, Haiku 1t, `~$0.0001`) |
| **`BROWSER_DRIVER`** | Only if real UI plans need interactive multi-step click/fill beyond `workdesk browser verify` | **2** (`Read, Bash(workdesk browser *)`, Haiku 8t + Figma) |

---

## 5. Stage 1 — Plan Graph (Research → Draft ↔ Skeptic → Approve)

```mermaid
flowchart LR
  IN["Goal / Ticket / #handoff"] --> RES["CLI: git ls-files + scripts + lessons"]
  RES --> SC["CODE_SCOUT 1–2 (|| partitioned Haiku)"]
  SC --> DR["PLAN_DRAFTER (Opus, 3 tools, 5t)"]
  DR -->|ambiguous product choice| CL["Human Clarify Gate ($0)"]
  CL --> DR
  DR --> VAL["CLI: workdesk check + Read: paths exist"]
  VAL -->|invalid| DR
  VAL --> SK["PLAN_SKEPTIC (Sonnet, 3 tools, 6t)"]
  SK -->|CRITIQUE → JSON patch (1× default)| DR
  SK -->|PASS| APP["Human Plan Approval ($0)"]
  APP -->|Approve| BLD["Stage 2: Build Graph"]
  APP -->|Tweak| DR
```

- **Explicit scout partitioning & fail-closed barrier validator:** Default to 1 scout on focused tasks, or 2 explicitly partitioned scouts (`impl + callers` vs `tests + build/check config`, chosen deterministically in 0-token TS) to avoid duplicate scanning. Inject bounded `git ls-files` + `package.json` scripts at `$0`. At the fan-in barrier, enforce **`all-required` with 1× single-branch Haiku retry** (never silently dropping a failed branch) and run a 0-token TS validator that cross-checks cited paths against `git ls-files` and verifies required brief sections are non-empty before spending cold Opus on `PLAN_DRAFTER`.
- **Stage 1 path validation & anti-slop rubric:** Validate layout (`findProblemsInFile`) and check **`Read:`** file paths only (exempting files created by earlier steps—never rejecting brand-new `Test:` files that don't exist yet on disk!). Embed a compact 4-bullet anti-rubber-stamp rubric inside `PLAN_SKEPTIC` (no tautological checks, no unverified callers, no oversized steps, no skipped edge cases).
- **Targeted JSON-patch revisions:** On a `PLAN_SKEPTIC` critique, warm-resumed `PLAN_DRAFTER` emits a compact section/step JSON patch (`~700` output tokens → **`~$0.025`**) instead of re-emitting the entire plan Markdown (`~3.5k` tokens → `$0.085`).
- **Realistic Stage 1 cost budget (Bedrock 5.5, including Opus thinking tokens at `$20/1M`):**
  - Routine `<=2`-step plan (Haiku teach-back skeptic): **`~$0.14–$0.18`**.
  - Full multi-file plan (Opus draft + Sonnet skeptic + 1 JSON-patch revision): **`~$0.22–$0.30`** (vs `$0.40–$0.70+` in TUI chat without a guaranteed skeptic).
- **Pre-save checkpointing:** Before `workdesk save plan` creates a `docId`, persist Stage 1 state under `~/.local/share/workdesk/runs/plan-<ts>-<slug>.json`, then link to `<docId>.json` on save.
- **Plain chat stays for brainstorming & quick Q&A:** Non-repeatable ideation stays in TUI chat; hand the resulting brief or `#handoff:<id>` into `workdesk plan`.

---

## 6. Stage 2 — Build Graph (TDD, Anti-Runaway Rescue, Universal Verification)

### Separated Adversarial TDD & Test-Lock Contract (Active on `Test:` Steps)

1. **Test-files-only guard (polyglot):** Verify `TEST_AUTHOR` touched only test files matching expanded patterns (JS/TS `*.test.*`/`*.spec.*`, Python `test_*.py`/`*_test.py`, Go `*_test.go`, Rust `tests/*.rs`, Java/Swift `*Test.*`, plus explicit paths on the step's `Test:` line).
2. **3-way `--red` classifier (prevents false reds):**
   - **Hard-reject back to `TEST_AUTHOR`:** `exit 0` (passed without code), `exit 126/127`, `SyntaxError`, or `0 tests ran`.
   - **Lock immediately:** Behavioral assertion / runtime test failure.
   - **Allow compile/missing-export red ONLY** when the step creates a new file or new export.
3. **Byte-level lock & step lifetime:** Store the **full bytes** of each locked test file in `~/.local/share/workdesk/runs/<docId>/locked-tests/` (not just SHA-256) so atomic restore works even on brand-new untracked test files. Later steps' `TEST_AUTHOR` may append new tests to a previously locked test file and update the lock snapshot; `STEP_EDITOR` may never alter locked test files or the plan file.
4. **Capped `test_bug` bounce:** If `STEP_EDITOR` returns `outcome: "test_bug"` with evidence, route back to `TEST_AUTHOR` at most **1× per step**; a second bounce escalates cleanly to `OPUS_RESCUE` or Human Gate (never infinite loops).

### Deterministic Sequencing, Checkpoints & Environment Blockers

- **Dirty working tree guard:** Preflight records pre-existing dirty files; warns/aborts if dirty paths overlap planned steps and never reverts pre-existing user edits.
- **`Run:` before `run-check` (fixes `check-runner.mts` pre-command `treeHash`):** Execute any declared step `Run:` build/codegen command (e.g., `npm run build:scripts`) in a separate CLI step *before* `workdesk run-check`, so `receipt.treeHash` always matches the post-build working tree. Support multi-command `Done when:` on `Test:` steps cleanly.
- **Untracked-aware step checkpoints:** Replace `git stash create` (which silently drops untracked files) with a temporary `GIT_INDEX_FILE` + `git write-tree` snapshot or private per-step file snapshots.
- **Environment blockers pause at `$0` (never wake Opus):** `exit 127` (missing command/binary) and `ECONNREFUSED` (stopped local dev server during `workdesk browser verify`) route straight to **Human Gate (`$0`)**, not `OPUS_RESCUE`.
- **Missing fenced JSON resilience:** Never throw away passing edits from `STEP_EDITOR` or `TEST_AUTHOR` if they omit ` ```workdesk-result ` — CLI runs diff guards + `run-check` regardless. Require structured JSON only on decision nodes (`PLAN_SKEPTIC`, `VERIFIER`, `OPUS_RESCUE`), with a 1-turn warm-cache format-repair retry.

### Stuck-Step Circuit Breaker & Single-Write `OPUS_RESCUE`

- **Triggers (0 tokens):** `blocked_missing_fact`, `needs_judgement`, `turn_cap_exhausted`, repeated `receipt.errorSignature` (`2×`), `receipt.treeHash` oscillation (`A → B → A`), or `attempts >= 2` (or `>= 1` after an Opus assist).
- **Approval gate (`--approve-opus`, ON by default in TTY):** Pause at `$0`: `[Enter]` run `OPUS_RESCUE` (`~$0.16`, 3 tools, ≤6t) · `[s]` type a 1-line hint for Haiku `STEP_EDITOR` (`~$0.001`) · `[q]` checkpoint & pause.
- **Step-indexed `planReplace`:** Any plan correction returned by `OPUS_RESCUE` uses `{ step: N, markdown }` (blocking edits to `## Goal` / `## Scope`) validated via `findProblemsInFile` with atomic rollback on failure.
- **Global rescue ceiling:** Hard-cap unplanned `OPUS_RESCUE` calls at **1 per build** (planned `Needs judgement:` steps excluded).

### Compile-Time Loop-Cap Registry & Fail-Closed Barriers (`graph-runtime.mts`)

Every backward edge in the graph MUST declare an explicit numeric `maxIterations` cap — `graph-runtime.mts` throws at graph construction time if any cycle is uncapped:

| Loop / Barrier | Hard Ceiling | On Cap Exceeded |
| --- | :---: | --- |
| Stage 1 `VAL → PLAN_DRAFTER` (invalid layout / `Read:` paths) | `maxDraftValidationRetries = 2` | Pause at Human Gate (`$0`) |
| Stage 1 `PLAN_DRAFTER ↔ Clarify` | `maxClarifyRounds = 1` | Draft with stated assumptions |
| Stage 1 `PLAN_SKEPTIC → PLAN_DRAFTER` | `maxSkepticCycles = 1` *(2 opt-in)* | Surface both views at Human Plan Approval |
| Stage 2 `CLI --red reject → TEST_AUTHOR` | `maxTestRedRetries = 2` (`1` on Opus) | Escalate to Human Gate / `OPUS_RESCUE` |
| Stage 2 `STEP_EDITOR test_bug → TEST_AUTHOR` | `maxTestBugBounces = 1` / step | Escalate to `OPUS_RESCUE` / Human Gate |
| Stage 2 `STEP_EDITOR` routine attempts | `maxStepAttempts = 2` (`1` post-Opus) | Trigger Circuit Breaker |
| Stage 2 Unplanned `OPUS_RESCUE` calls | `maxUnplannedOpus = 1` / build | Pause at Human Gate (`$0`) |
| Stage 2 `VERIFIER` shallow → deep widen | `maxVerifyWiden = 1` / pass | Emit final verdict |
| Stage 2 `VERIFIER FAIL` repair cycles | `maxVerifyRepairs = 2` / build | Pause at Human Gate (`$0`) |
| Global run safety rails | `maxSupersteps = 60` · `maxRunUsd = $2.50` (`--max-budget`) | Save checkpoint + exit `20` |
| Parallel fan-in barriers | **`all-required` (fail-closed)** | Never silently drop a failed branch or mark verified on partial completion |

### Universal Verification & Single-Write Audit

1. **Gate 1 — Deterministic Execution Proof (CLI, 0 tokens):** Runs every `Done when:` and `## Checks` command via `workdesk run-check` (sequential by default to avoid shared-artifact/port races; plus `workdesk browser verify --screenshot --check-contrast` for UI), confirms live `treeHash` receipts + red-to-green receipts + untouched locks, and computes a **universal `computeVerifyFingerprint(planPath, root)`** hashing `[planRevision, liveTreeHash]` (decoupled from `build-packet.mts`'s focused-only rejections so it works on 100% of UI, screenshot, `Needs judgement:`, and risky plans).
2. **Gate 2 — Independent Audit (`VERIFIER` — Sonnet 5.5 `--bare`, read-only, 0 `Bash`, 0 MCP):**
   - **Packet builder:** Uses `build-packet` when focused-eligible, and a graph-native diff + check-log + screenshot packet on UI / `Needs judgement:` / `RISKY_PATH` plans (never crashing into empty `Mode: full`).
   - **Single cold write even on Figma UI plans:** Reads the diff packet, rendered desktop/mobile screenshots, and any pre-fetched `figma/design-context.md` + `figma/reference.png` in **one** 0-MCP Sonnet call (`Read`, `maxTurns: 3`), applying an embedded 4-bullet anti-slop rubric (no weakened assertions, dead code, missing callers, or skipped edge cases).
   - **Direct Deep Mode (no shallow→deep double spend):** Jumps straight to `VERIFIER` deep (`Read, Glob, Grep`, `maxTurns: 8`) when `RISKY_PATH`, `Needs judgement:`, oversized diff, or `--full-verify` is known deterministically; otherwise widens at most `1×` if shallow emits `NEEDS_CONTEXT`.
3. **Gate 3 — Universal Fingerprint Lock & Bounded Repair (CLI, 0 tokens):** Recomputes `computeVerifyFingerprint(planPath, root)` after `VERIFIER` returns `PASS`. Only an exact match authorizes `workdesk mark-verified`. Any `FAIL` records a lesson, unticks affected step(s), and allows at most **2 repair cycles** before Human Interrupt.

---

## 7. Slim Compounding Residue (Zero Stale Line Numbers)

Combine existing Workdesk memory with lightweight run receipts at `$0` extra LLM cost:

- **Reuse `build-lessons.mts`:** Keep confirmed failure lessons & gotchas in Workdesk's existing deduplicated, sanitized lesson store (`listBuildLessons()`).
- **Add `<=1 KB` `recipes.json` per repo:** Record only verified passing check/build/dev-server commands (e.g., unit test runner, typecheck, build script) with last-passed timestamp.
- **0-token cross-run ledger telemetry:** Persist per-node retry counts, loop-cap hits, `errorSignature` frequencies, and cache hit rates inside `~/.local/share/workdesk/runs/<runId>.json` to highlight recurring friction without spending LLM tokens.
- **No cached `file:line` anchors:** Line numbers go stale across commits and poison `PLAN_DRAFTER`; live `CODE_SCOUT` + `$0` `git ls-files` stays fresh for `$0.004`.

---

## 8. Supervision, Accurate Cost HUD & Hardened Resumability

- **Coalesced live Cost HUD:** Export a pure `priceUsage()` helper from `plugins/workdesk/src/spend.mts` (adding model-family fallback pricing for opaque Bedrock ARNs) and inject it as a callback into `claude-driver.mts`. Coalesce `stream-json` assistant events by `(requestId, messageId)` (matching `coalesceTranscriptEvents` in `spend.mts:556`) so per-turn and combined `$` costs are exact.
- **End-of-run Cost Ledger:** Prints per-agent turn count, cache hit %, per-agent `$`, and combined `$`.
- **`Ctrl-C` clean brake + child-group kill:** Track every spawned `claude -p` PID under an `AbortController`. First `Ctrl-C` cleanly terminates ALL active/parallel children (`SIGTERM` → grace → `SIGKILL` so no orphaned Bedrock tokens burn), preserves completed parallel branch results if `treeHash` is unchanged, and opens `[s]` Steer · `[o]` Escalate to `OPUS_RESCUE` · `[i]` Interactive TUI takeover · `[q]` Checkpoint & exit.
- **Stale `--resume` invalidation:** Killing `claude -p` mid-tool leaves dangling `tool_use` blocks (HTTP 400 on `--resume`), and manual `[i]` edits invalidate prior model context + test locks. Automatically drop warm session IDs after mid-turn interrupts or any live `treeHash` / `planRevision` change during pause, resuming cleanly in a fresh session.
- **Concurrency lockfile:** Acquire a PID-checked per-repo lockfile (mirroring `takeClaim` in `src/plan-draft.mts`) so two terminals never mutate one working tree concurrently.

---

## 9. Warm 5m Prompt Cache & Token Engineering Rules

1. **Fixed toolset per session:** Never mutate `--tools` or `--mcp-config` inside a `--resume` session; UI Figma steps and backend steps keep separate session IDs.
2. **Explicit `--system-prompt-snapshot on`** on all warm `--resume` sessions (`PLAN_DRAFTER`, `TEST_AUTHOR`, `STEP_EDITOR`).
3. **Proactive Haiku rotation at `55k` tokens OR `>4m15s` idle:** Rotating Haiku costs `~$0.0012` while keeping a 45k safety buffer below Haiku 5.5's `100k` 5× pricing cliff (Test Author rotates at `50k` / `>4m15s`).
4. **No extra `--json-schema` round-trip turn:** Parse compact fenced ` ```workdesk-result ` JSON (`$0` extra turn), mapping `error_max_turns` / `error_max_budget_usd` deterministically to `turn_cap_exhausted`.
5. **Hook coordination (`WORKDESK_GRAPH_RUNNER=1`):** If any node runs non-bare (`--safe-mode`), TUI lifecycle hooks (`Auto-Handoff`, `Build Reset`, `Baton Pass`) yield while hard safety guards stay active.

---

## 10. Staged Rollout & Portable Module Layout

### Portable Module Layout (Inside `plugins/workdesk`, Extractable Later)

- **Portable core (zero Workdesk imports):**
  - `plugins/workdesk/src/graph-runtime.mts` — Durable state-machine kernel, parallel fan-out/join with `AbortController`, atomic checkpoints, superstep/budget guards, interrupt/resume.
  - `plugins/workdesk/src/claude-driver.mts` — Headless `claude -p --output-format stream-json` runner, Bedrock settings/env resolver, `(requestId, messageId)` coalesced cost telemetry (injected pricer), `SIGINT` steering, fenced JSON parser, mock driver.
- **Workdesk adapters:**
  - `plugins/workdesk/src/figma-mcp.mts` — Multi-scope Figma-only MCP extractor (`0o600`, auto-cleaned) + optional read-only tool filter.
  - `plugins/workdesk/src/build-graph.mts` — Stage 2 Build Graph (`TEST_AUTHOR`, `STEP_EDITOR`, `OPUS_RESCUE`, `VERIFIER`, universal verify fingerprint, byte-level test locks, `recipes.json`, Cost HUD).
  - `plugins/workdesk/src/plan-graph.mts` — Stage 1 Plan Graph (`CODE_SCOUT`, `PLAN_DRAFTER`, `PLAN_SKEPTIC`, Clarify & Approval gates).

### Rollout Sequence

- **Rep 0 — Live Auth, Proxy & Figma Dry-Run (`workdesk graph-probe`, DONE — `v1.71.0`):** Verified live on target work machine (`$0.0111`): bare Haiku 5.5 = **79-token prefix** via `apiKeyHelper` + proxy; `clean-oauth` connects remote Figma MCP (`leakedMcps=0`, 60 tools / `+65k` tokens, `-43k+` via `--disallowedTools`); all `PreToolUse(Bash)` env hooks exit `0` cleanly.
- **Phase 1A — Build Graph (`workdesk run <plan>`, NEXT):** Ship portable `graph-runtime.mts` (with compile-time loop-cap registry + fail-closed barriers) + Stage 2 Build Graph (`FIGMA_FETCH` 4-tool pre-fetch, adaptive `TEST_AUTHOR` + byte locks, warm `--bare` `STEP_EDITOR`, 1-write `OPUS_RESCUE`, universal verify lock + single-write Sonnet `VERIFIER`, 60s-debounced `PreToolUse(Bash)` bridge, live Cost HUD, and `Ctrl-C` steering).
- **Phase 1B — Plan Graph (`workdesk plan "<goal>"`):** Add Stage 1 Plan Graph (`CODE_SCOUT ||` → `PLAN_DRAFTER` ↔ `PLAN_SKEPTIC` → Human Approval) using the battle-tested Phase 1A runtime.
- **Phase 2 — Earned Extensions:** Add `workdesk start` (`TRIAGE_ROUTER`), `BROWSER_DRIVER` (if needed), and glanceable Web App run controls in `src/api.mts`.

---

## 11. Locked Decisions (Ready for Rep 0 → Phase 1A)

| # | Decision | Locked Choice |
| :---: | --- | --- |
| 1 | **`TEST_AUTHOR` model** | **Adaptive:** Isolated Haiku 5.5 routine (`~$0.008`) + **Opus 5.5** on risky / `Needs judgement:` / `--strict-tdd` *(keeps Sonnet 100% read-only)* |
| 2 | **Figma MCP (`https://mcp.figma.com/mcp` OAuth)** | **Read-only Figma tools** on Stage 2 UI nodes using keychain-capable isolation; all non-Figma nodes stay `--bare` (0 MCP) |
| 3 | **Phase 1 rollout order** | **`1A` Build Graph (`workdesk run`) first → `1B` Plan Graph (`workdesk plan`)** |
| 4 | **Stateless node transcripts vs `workdesk spend`** | **Keep `.jsonl` transcripts tagged `#plan:<id>`** (auto-tracked in `workdesk spend`) |
| 5 | **Codegen commands & `LSP` on editors** | **0-token CLI runs `Run:` lines (0 `Bash` on coders) + `LSP` off** (`--with-lsp` opt-in) |
| 6 | **Start with Rep 0 live dry-run** | **Yes — `workdesk graph-probe` Rep 0 dry-run first** (verifies Bedrock/proxy `apiKeyHelper`, `--bare` + `--resume` cache, Figma OAuth isolation, and `PreToolUse(Bash)` hook bridge before Phase 1A) |
