# Workdesk Agent Graph Specification (Draft)

> **Status:** Draft specification — iterating on requirements, tool boundaries, verification gates, and cost controls before implementation.

## 1. Problem & Goal

Workdesk currently coordinates `/workdesk:plan` and `/workdesk:build` through long skill prompts policed by ~5,100 lines of reactive hooks (`plugins/workdesk/hooks/register.tsx`). In practice on AWS Bedrock Claude 5.5 (5-minute prompt cache), this hits four recurring failure modes:

1. **Stuck-step deadlocks and double cold Opus spend:** Every 2×-failed Haiku step routes to read-only `plan-updater` (`maxTurns: 20`), which mixes diagnosis with bookkeeping (`build-lessons`, plan edits, `workdesk check`) and hits a turn-17 `Edit` denial deadlock—or forces a second cold Opus spawn (`hard-step`).
2. **Skipped exploration:** Models with direct `Read`/`Grep`/`Glob` tools skip `plan-scout` and `Explore`, bloating Opus's 5-minute prompt cache.
3. **Oversized tool prefixes:** Normal Claude Code sessions load ~15–25k tokens of built-in tools, MCP servers, skills, hooks, and memory on every turn—multiplying cold cache writes and pushing Haiku 5.5 toward its >100k 5× pricing cliff.
4. **Weak self-written tests & noisy supervision:** When the same small model writes both tests and code, tests can be shallow or weakened; meanwhile mid-build resets require manual `/clear` + Enter ceremony.

**Goal:** Replace reactive build policing with a **deterministic, cost-first Agent Graph** where **0-token TypeScript code owns control flow, checks, locks, and routing**, and **ultra-narrow micro-agents (0–3 tools each)** perform one bounded responsibility per node.

---

## 2. Non-Negotiable Requirements & Constraints

1. **Lowest possible Bedrock Claude 5.5 cost:**
   - Target pricing (AWS Bedrock Claude 5.5, **5-minute prompt cache only** — no 1h cache assumed):
     - **Haiku 5.5:** `$0.10` in / `$0.50` out / `$0.01` cache read (`≤100k` context; **5× above 100k**).
     - **Sonnet 5.5:** `$2.00` in / `$10.00` out / `$0.10` cache read (`20×` Haiku input).
     - **Opus 5.5:** `$4.00` in / `$20.00` out / `$5.00` 5m cache write / `$0.20` cache read (`40×` Haiku input).
     - Optional `WORKDESK_BEDROCK_REGIONAL=1` (+10% on non-`global.*` 4.5+ models).
   - Gate execution on confirmed Haiku 5.5 (`ANTHROPIC_DEFAULT_HAIKU_MODEL` or `WORKDESK_HAIKU_WORKER=1`), preventing silent fallback to Haiku 4.5 (`10×` pricier).
2. **Extreme tool minimization (`0–3` built-in tools per headless agent):**
   - Every headless node receives *only* the exact built-in tools required for its single job via `--tools`, `--strict-mcp-config`, and `--bare` (with `WORKDESK_GRAPH_BARE=0` fallback if a host auth helper requires settings).
   - **Zero `Bash` on code editors, test authors, and verifiers.** All tests, builds, linters, `workdesk run-check`, `workdesk browser verify`, `git diff`, `tick`, `build-lessons`, and `mark-verified` run in **0-token deterministic Node CLI nodes**.
3. **Strict single responsibility & hard turn ceilings:**
   - No Swiss-army agents. Every headless agent has **one** clear contract and a tight turn ceiling (`1–8` turns max), making runaway Opus loops structurally impossible.
4. **Strict Figma MCP scoping:**
   - The user's installed Figma MCP server must **never** be exposed to routers, scouts, backend/CLI coders, test authors, diagnosticians, or non-UI verifiers.
   - Figma MCP is attached **only** to UI implementation / browser testing / UI verification agents (`UI_EDITOR`, `BROWSER_DRIVER`, `UI_VERIFIER`), and **only** when the plan or active step references a Figma URL (or explicit `--figma` flag).
5. **Live per-turn AND combined cost visibility:**
   - Display each LLM turn's tool calls, context tokens, warm/cold status, **exact per-turn `$` cost**, and **running combined `$` cost** in real time, plus an end-of-run per-agent cost ledger.
6. **Bulletproof verification & adversarial TDD:**
   - A separate, stronger `TEST_AUTHOR` writes failing tests before Haiku implements; CLI locks test file hashes so coders cannot weaken or alter tests; four independent verification gates + cryptographic fingerprint lock must pass before `mark-verified`.
7. **Calm supervision & zero-cost pause/resume:**
   - Glanceable terminal stream (low cognitive load, zero raw log firehose), `Ctrl-C` steer/escalate/takeover/pause menu, `--approve-opus` ON by default, and durable checkpoints (`~/.local/share/workdesk/runs/<docId>.json`) that survive sleep/reboots and reconcile live git/plan state on `--resume`.
8. **Zero runtime npm dependencies & portable core:**
   - Built inside `plugins/workdesk` first (Node 18+ built-ins only, reusing Workdesk docs/packets/web UI and single `workdesk update`).
   - Keep `src/graph-runtime.mts` and `src/claude-driver.mts` strictly free of Workdesk imports so the generic engine can be extracted into a standalone project later if needed.

---

## 3. Architecture: Hybrid Graph + TUI Plan Bookends

Split cleanly by interactivity:

| Workflow | Execution Surface | Why |
| --- | --- | --- |
| **Front-door triage (`workdesk start`)** | Node CLI (`TRIAGE_ROUTER`) | 0-token rules + `~$0.0001` bare Haiku classifier with 1-key confirmation picks the cheapest right path. |
| **Build & Verify (`workdesk run <plan>`)** | Node CLI Graph (`claude -p`) | 95% deterministic loop: enforces exact `--tools`, warm `--resume` chunks, `65k`/`4m15s` auto-rotation, locked TDD hashes, and 4-gate verification. |
| **Planning & open chat (`/workdesk:plan`, `/workdesk:scout`)** | Interactive Claude Code TUI | Needs natural Q&A, `#` pickers, and user decisions; thin hooks force pre-plan `CODE_SCOUT` and post-save `PLAN_READER` Teach-Back plus a 4/8-read `Explore` nudge. |

### Rejected Alternatives

- **Pure LLM Orchestrator (Opus delegating every step to subagents):** Fails Bedrock 5.5 economics—per-step cold subagents already measured costlier than Opus alone (`docs/architecture.md`), and waiting 3–5 minutes for subagents expires Opus's 5m prompt cache.
- **Claude Code native `Workflow` tool:** Disqualified because `resumeFromRunId` is same-session only (closing terminal loses state), positional replay breaks on cyclic repair loops, every `agent()` spawns a cold subagent, and `$.tool.call` / `$.agent.list()` cannot inspect workflow agents.

---

## 4. Micro-Agent Roster (0–3 Tools Max)

All headless nodes invoke `claude -p --output-format stream-json --verbose --bare --strict-mcp-config` with an explicit compact `--system-prompt` (injecting only the repository's `CLAUDE.md` excerpt on code/test editing nodes, and never loading slash commands, unrelated MCPs, `Agent`, `Workflow`, `WebSearch`, `WebFetch`, `NotebookEdit`, `EnterWorktree`, `ExitWorktree`, or `AskUserQuestion`).

| Agent Node | Single Responsibility | Model | Effort | Built-In `--tools` | Count | Figma MCP | Max Turns | Session Mode |
| --- | --- | --- | --- | --- | :---: | :---: | :---: | --- |
| **`TRIAGE_ROUTER`** | Route a ticket/task to 1 of 4 paths | Haiku 5.5 | low | *(none)* `""` | **0** | No | **1** | Stateless |
| **`CODE_SCOUT`** | Map exact `file:line` anchors & callers | Haiku 5.5 | low | `Read, Glob, Grep` | **3** | No | **8** | Stateless |
| **`PLAN_READER`** | Teach-Back audit of a saved plan | Haiku 5.5 | low | `Read, Glob, Grep` | **3** | No | **8** | Stateless |
| **`TEST_AUTHOR`** | Write failing test(s) for Step N from spec | Sonnet 5.5 *(or Opus 5.5)* | medium | `Read, Edit, Write` | **3** | No | **4** | Warm `--resume` (`<50k` & `≤4m15s`) |
| **`CODE_EDITOR`** | Implement production code for 1 routine step | Haiku 5.5 | medium | `Read, Edit, Write` | **3** | No | **6** | Warm `--resume` (`<65k` & `≤4m15s`) |
| **`UI_EDITOR`** | Implement 1 UI step matching a Figma design | Haiku 5.5 | medium | `Read, Edit, Write` | **3** | **If Figma URL** | **6** | Warm `--resume` (UI steps) |
| **`BROWSER_DRIVER`** | Run interactive click/fill browser flows *(rare)* | Haiku 5.5 | low | `Read, Bash(workdesk browser *)` | **2** | **If Figma URL** | **8** | Stateless |
| **`OPUS_DIAGNOSE`** | Pinpoint stuck-step root cause from packet → `fix_hint` / `opus_patch` / `needs_user` | Opus 5.5 | medium | `Read, Grep` | **2** | No | **4** | Stateless |
| **`OPUS_PATCHER`** | Apply a surgical code fix Haiku couldn't write | Opus 5.5 | medium | `Read, Edit, Write` | **3** | No | **5** | Stateless |
| **`SPEC_VERIFIER`** | Audit `build-packet` diff + logs vs plan contract | Sonnet 5.5 | low | `Read` | **1** | No | **2** | Stateless |
| **`DEEP_VERIFIER`** | Inspect callers/edge cases on `NEEDS_CONTEXT` / risky paths | Sonnet 5.5 | medium | `Read, Glob, Grep` | **3** | No | **8** | Stateless |
| **`UI_VERIFIER`** | Visually judge before/after PNGs (+ Figma if linked) | Sonnet 5.5 | low | `Read` | **1** | **If Figma URL** | **2** | Stateless |
| **`PLAN_INTERACTIVE`** | Interactive planning Q&A with the user | Opus 5.5 (TUI) | high | Standard trimmed TUI | — | User config | — | Interactive TUI |

### Deterministic 0-Token CLI Nodes (In-Process Node)

These 12 nodes consume **0 tokens** and execute directly in TypeScript/Node using Workdesk's existing modules (`documents`, `check-runner`, `stuck-packet`, `build-packet`, `build-lessons`):

1. `PREFLIGHT` — Confirm Haiku 5.5 pin, repo/checkout match, git baseline, and reconcile checkpoint vs live git/plan state.
2. `SELECT_NEXT_STEP` — Pick the first unticked step whose `Depends on:` are satisfied; detect `Test:`, `Run:`, `Needs judgement:`, and Figma URLs.
3. `PREPARE_SESSION` — Decide warm `--resume` vs fresh rotation (`<65k` Haiku / `<50k` Test Author AND idle `≤4m15s`).
4. `GUARD_TEST_DIFF` — Confirm `TEST_AUTHOR` touched **test files only**, run `workdesk run-check --red` to prove red, and lock test file SHA-256 hashes.
5. `RUN_PRE_BUILD` — Execute any declared step `Run:` build/codegen command (e.g., `npm run build:scripts`).
6. `GUARD_CODE_DIFF` — Confirm `CODE_EDITOR` / `OPUS_PATCHER` did **not** mutate the plan file or any locked test file (atomic restore + reject on violation).
7. `RUN_STEP_CHECK` — Execute `Done when:` via `workdesk run-check` (records SHA-256 receipt, `treeHash`, `errorSignature`, browser screenshots).
8. `TICK_AND_CHECKPOINT` — Tick step (`setStepsDone`), auto-attach screenshots, save `git stash create` checkpoint.
9. `CIRCUIT_BREAKER` — Deterministic escalation check (`errorSignature` repeat, `treeHash` cycle, `attempts >= 2`, `exit 127`, turn cap, global Opus/budget caps).
10. `BUILD_STUCK_PACKET` — Generate `<=48 KB` `workdesk stuck-packet --from-ledger` (including `Read:`/`Test:` source slices).
11. `APPLY_OUTCOME` — Record build lesson (`workdesk build-lessons`), apply/validate any `planReplace` with atomic rollback on `workdesk check` failure, route next edge.
12. `FINAL_GATES_AND_LOCK` — Run all final checks, build review packet, recheck `--fingerprint` after Sonnet verification, and call `mark-verified`.

### Figma MCP Isolation Mechanics

- Every headless node passes `--strict-mcp-config` with **no** `--mcp-config` by default, guaranteeing **0 MCP tool schemas** in the system prompt.
- For `UI_EDITOR`, `BROWSER_DRIVER`, and `UI_VERIFIER`—and **only** when the plan or active step references a `figma.com` URL (or `--figma` is explicitly passed)—0-token Node extracts only the Figma server entry from the user's local Claude MCP configuration into a private `0o600` temp JSON file (cleaned up immediately on node exit) and passes `--strict-mcp-config --mcp-config <figma-only.json>`.
- Optionally restrict `--allowedTools` to read-only Figma design tools (e.g., `get_design_context`, `get_screenshot`, `get_metadata`) so unused Figma write/comment schemas don't bloat the prompt.

---

## 5. Separated Adversarial TDD Flow

Applies automatically to any step that includes a `Test:` line (steps without `Test:` skip straight to `CODE_EDITOR` / `UI_EDITOR` at `$0` extra cost):

```mermaid
flowchart LR
  S["Step N (has Test:)"] --> TA["TEST_AUTHOR (3 tools, 4t)"]
  TA --> G1["CLI: test-files-only? + run-check --red + lock SHA-256"]
  G1 -->|not red / bad diff| TA
  G1 -->|red locked| CE["CODE_EDITOR Haiku (3 tools, 6t)"]
  CE --> G2["CLI: locked test untouched? + plan untouched? + run-check"]
  G2 -->|green| TICK["CLI: tick + stash checkpoint"]
  G2 -->|test_bug| TA
  G2 -->|red| CB["CLI: CIRCUIT_BREAKER"]
```

- **Physical anti-cheating:** Because `CODE_EDITOR` has its edited files verified against the locked test SHA-256 hash immediately after every turn, Haiku cannot weaken assertions, add `.skip`, or delete failing tests.
- **Clean escape hatch:** If the test itself has a wrong assumption, `CODE_EDITOR` returns `outcome: "test_bug"` with evidence, routing cleanly back to `TEST_AUTHOR` or `OPUS_DIAGNOSE` rather than editing the test itself.
- **Warm reuse:** `TEST_AUTHOR` stays warm via `--resume` across steps (`<50k` tokens & `≤4m15s` idle), avoiding repeated cold writes.

---

## 6. Stuck-Step Triage & Anti-Runaway Circuit Breakers

### Deterministic Circuit Breaker Triggers (`CIRCUIT_BREAKER`, 0 tokens)

Escalate immediately (no wasted Haiku retries) when any trigger fires on the active step:
- `CODE_EDITOR` reports `blocked_missing_fact`, `needs_judgement`, or `turn_cap_exhausted`.
- `RUN_STEP_CHECK` exits `127` (missing command) or fails with a missing cited file.
- **Error-signature repeat:** Same normalized `receipt.errorSignature` occurs `2×` on the step.
- **Edit oscillation:** Failing `receipt.treeHash` matches *any* earlier failed `treeHash` on this step (`A → B → A`).
- **Attempt cap:** `attempts >= 2` on the step (or `>= 1` after an Opus assist on this step).

### Split Opus Rescue (Max 4–5 Turns, Never 20-Turn Deadlocks)

1. **Approval gate (`--approve-opus`, ON by default in TTY):**
   - Pauses before spending cold Opus (`$0` while waiting):
     - **`[Enter]`** → run `OPUS_DIAGNOSE` (`~$0.04`, 2 tools, ≤4t)
     - **`[s]`** → type a 1-line hint for Haiku `CODE_EDITOR` (`~$0.001` — **50× cheaper** when the user already sees the bug in the live HUD!)
     - **`[q]`** → save checkpoint and pause.
2. **`OPUS_DIAGNOSE` (`Opus 5.5 --bare`, 2 tools `Read, Grep`, `maxTurns: 4`):**
   - Reads the `stuck-packet` and pinpoints the root cause, returning compact fenced JSON (`workdesk-result`):
     - **`fix_hint`** *(most common)* → exact 2–3 line fix instruction handed back to Haiku `CODE_EDITOR` (`$0.001`), plus `lesson`.
     - **`opus_patch`** → genuinely subtle logic/wiring bug → triggers `OPUS_PATCHER` (`Opus 5.5 --bare`, 3 tools `Read, Edit, Write`, `maxTurns: 5`).
     - **`plan_only_fix`** → wrong command/fact only → returns `planReplace` validated by 0-token CLI with atomic rollback on `workdesk check` failure.
     - **`needs_user`** → goal/scope/product conflict → triggers **Human Interrupt (exit 20)** with bounded choices + pre-loaded `stuck-packet` for interactive `/workdesk:plan`.
3. **Global rescue ceiling:** Hard-cap unplanned Opus escalations at **1 per build** (planned `Needs judgement:` steps excluded). A second unplanned stuck step pauses cleanly for the user—indicating the plan itself needs tightening rather than more cold Opus rescues.

---

## 7. Four-Gate Independent Verification Pipeline

No coding agent can mark work verified. All four gates + cryptographic fingerprint lock must pass:

1. **Gate 1 — Deterministic Execution Proof (CLI, 0 tokens):**
   - Runs every step's `Done when:` and every `## Checks` command against the final working tree via `workdesk run-check`.
   - Verifies SHA-256 check receipts match the **current live `treeHash`** (no stale passes), confirms red-to-green receipts exist for every `Test:` step, confirms plan + locked test hashes were respected, and captures `--fingerprint`.
   - Any red check skips Sonnet completely (saves `$0.03+`) and routes to repair.
2. **Gate 2 — Independent Spec & Diff Audit (`SPEC_VERIFIER` — Sonnet 5.5 `--bare`, 1 tool `Read`, `maxTurns: 2`):**
   - Reads `workdesk build-packet` once and grades 5 mandatory dimensions:
     1. Goal & scope fidelity (no missing requirements, no unrequested creep).
     2. Test integrity (no skipped, weakened, or mocked-away assertions).
     3. Edge cases, callers, and security/regression risks.
     4. 1-to-1 passing log evidence for every required check.
     5. Sufficiency—must return `NEEDS_CONTEXT` (naming missing files/symbols) rather than guessing `PASS` if truncated.
3. **Gate 3 — Targeted Deep Audit (`DEEP_VERIFIER` — Sonnet 5.5 `--bare`, 3 tools `Read, Glob, Grep`, `maxTurns: 8`):**
   - Runs **only** when Gate 2 emits `NEEDS_CONTEXT`, the diff touches risky paths (auth/security/migrations/concurrency), the plan had `Needs judgement:` steps, or `--full-verify` was requested.
   - Strictly read-only (zero `Bash`, zero `Edit`/`Write`).
4. **Gate 4 — Visual & Design Fidelity Audit (`UI_VERIFIER` — Sonnet 5.5 `--bare`, 1 tool `Read` + conditional Figma MCP, `maxTurns: 2`):**
   - Runs **only** for UI plans (screenshots, Design Contract, or Figma URL).
   - CLI first captures desktop/mobile screenshots via `workdesk browser verify --screenshot --check-contrast` and attaches them to the plan; `UI_VERIFIER` compares rendered PNGs against the Design Contract / Figma frame for layout, clipping, contrast, and fidelity.
5. **Cryptographic Fingerprint Lock & Bounded Repair (CLI, 0 tokens):**
   - Re-runs `build-packet --fingerprint` after Gates 2–4. Only an exact match authorizes `workdesk mark-verified`.
   - Any `FAIL` records a build lesson, unticks the affected step(s), and runs at most **2 repair cycles** before pausing for Human Interrupt. A `FAIL` can never be overridden by re-running a different verifier without a repair.

---

## 8. Front-Door Decision Agent (`workdesk start`)

Single low-friction entry point for tickets, Workdesk references, or plain tasks:

1. **0-token deterministic pre-rules:**
   - `#plan:<id>` → directly runs `workdesk run <id>`.
   - `#handoff:<id>` with `Haiku-ready: N/N` (small scope) → Route 1.
2. **Bare Haiku classifier (`TRIAGE_ROUTER`, 0 tools, 1 turn, `~$0.0001`, `<1s`):**
   - Optional 2-turn `CODE_SCOUT` sniff (`~$0.002`) only if a ticket names no files and scope is unclear.
   - Classifies into 4 routes with asymmetric safety bias (cheap recovery if Haiku struggles; auth/migrations/ambiguous specs bias toward Plan or Opus):
     1. **`1. Direct Haiku` (`~$0.02`):** Clear 1–2 file fix, copy tweak, config, or isolated test.
     2. **`2. Plan → Build Graph` (`~$0.55`):** Multi-file feature/ticket → auto `CODE_SCOUT` → interactive Opus `/workdesk:plan` → `workdesk run`.
     3. **`3. Investigate` (`~$0.25`):** Q&A, debugging, or RCA → `CODE_SCOUT` → lean Opus synthesis.
     4. **`4. Direct Opus` (`~$0.80+`):** High-risk auth, data migration, or deep architecture refactor.
3. **1-key confirmation (never silent):**
   - Prints route, 1-line rationale, and estimated `$` cost. Press **`Enter`** to accept or **`1`/`2`/`3`/`4`** to override immediately.

---

## 9. Supervision, Per-Turn Cost HUD & Resumability

### Live Per-Turn & Combined Cost HUD

Parsed directly from `claude -p --output-format stream-json --verbose` assistant events and priced live via Bedrock 5.5 rates (`spend.mts`, respecting `WORKDESK_BEDROCK_REGIONAL=1` and Haiku >100k 5× cliff):

```text
▸ [Step 2/5] CODE_EDITOR · Haiku 5.5 (--bare · 3 tools: Read,Edit,Write)
  Turn 1/6  Read src/rate.ts, Edit src/rate.ts    14.2k ctx (warm)  turn $0.0011 | run $0.0042
  Turn 2/6  Edit src/rate.test.ts                 16.8k ctx (warm)  turn $0.0009 | run $0.0051
✓ [CLI] RUN_STEP_CHECK (npm test -- rate)         0 tok             turn $0.0000 | run $0.0051
```

- Quiet 1-line tool actions by default (`--verbose` for full diffs/output).
- Every run (completed or paused) prints a compact **Cost Ledger** broken down by agent + combined total + cache hit ratio + turn counts.

### Real-Time Brakes & Durable Interrupts

- **`Ctrl-C` once (clean brake, not a crash):** Stops the active `claude -p` turn (keeping edits) and opens a 4-key menu at `$0` idle cost:
  - `[s]` Steer with a 1-line hint · `[o]` Escalate to `OPUS_DIAGNOSE` · `[i]` Open interactive `claude` TUI · `[q]` Save checkpoint & exit (`Ctrl-C` twice force-exits).
- **`--approve-opus` (ON by default in TTY):** Approves every cold Opus spawn (or lets you type a `$0.001` Haiku hint instead).
- **`--step-gate` (opt-in):** Pauses after each step's check with `git diff --stat` before ticking/continuing.
- **Durable checkpoints:** Saved atomically (`0o600`) at `~/.local/share/workdesk/runs/<docId>.json` (survives terminal close, sleep, or reboot; exits code `20` when paused).
- **Live git/plan reconciliation on `--resume`:** Recomputes live `treeHash` and re-reads plan ticks so manual edits or interactive `/workdesk:plan` updates made during a break are honored automatically.

---

## 10. Warm 5m Prompt Cache & Token Engineering Rules

1. **Fixed toolset per session:** Never mutate `--tools` or `--mcp-config` inside a `--resume` session (prefix changes bust the KV cache).
2. **Proactive Haiku rotation (`65k` tokens OR `>4m15s` idle):** Keeps Haiku well below its `100k` 5× pricing cliff and prevents cold 50k writes after a >5m pause.
3. **No extra `--json-schema` round-trip turn:** Parse a compact fenced ` ```workdesk-result ` JSON block from each agent's final response (`$0` extra turn), with deterministic `error_max_turns` / `error_max_budget_usd` → `turn_cap_exhausted` mapping.
4. **Hook coordination (`WORKDESK_GRAPH_RUNNER=1`):** When non-bare fallback is active, TUI lifecycle hooks (`Auto-Handoff`, `Build Reset`, `Baton Pass`) yield to the graph runner while hard safety guards remain active.
5. **Plan-phase exploration enforcement (biggest daily `$` lever):** Proactively spawning Haiku `CODE_SCOUT` before interactive Opus Turn 1 + `/workdesk:scout` + 4/8-read Opus `Explore` nudge cuts 30–80k cold Opus reads on every planning/chat session.

---

## 11. Portable Module Layout & Phased Rollout

Built inside `plugins/workdesk` with a strict dependency boundary so the generic graph engine can be extracted cleanly into a standalone project later:

- **Portable core (zero Workdesk imports):**
  - `plugins/workdesk/src/graph-runtime.mts` — Durable state-machine kernel, atomic checkpoints, superstep/budget guards, interrupt/resume protocol.
  - `plugins/workdesk/src/claude-driver.mts` — `claude -p --output-format stream-json` runner, `--bare`/`--tools`/`--strict-mcp-config`, per-turn cost telemetry, `SIGINT` steering, fenced JSON + turn-cap parser, mock driver.
- **Workdesk adapters:**
  - `plugins/workdesk/src/figma-mcp.mts` — Temporary Figma-only MCP config extractor (`0o600`, auto-cleaned) + optional read-only tool filter.
  - `plugins/workdesk/src/build-graph.mts` — Build Graph, separated TDD + locked test hashes, `OPUS_DIAGNOSE` / `OPUS_PATCHER`, 4-gate verification, live Cost HUD.
  - `plugins/workdesk/src/triage-router.mts` — `workdesk start` Front-Door Decision Agent.

### Rollout Sequence

- **Phase 1 — Core Build Graph (`workdesk run <plan>`):** Portable runtime + driver, separated TDD + locked test hashes, `OPUS_DIAGNOSE`/`OPUS_PATCHER`, 4-gate verification, Figma MCP isolation, live per-turn/combined Cost HUD, `Ctrl-C` steer menu, side-by-side with `/workdesk:build`.
- **Phase 2 — Exploration & Front Door (`workdesk start` + TUI Plan Graph):** Front-door `TRIAGE_ROUTER`, hook-enforced pre-plan `plan-scout` + post-save `plan-reader` Teach-Back, `/workdesk:scout`, `output-styles/focus.md` update, and 4/8-read Opus `Explore` nudge.
- **Phase 3 — Glanceable Web App Control:** Expose `~/.local/share/workdesk/runs/<docId>.json` in `src/api.mts` to show live node progress, cost ledger, and 1-click interrupt/steer controls on the Workdesk Plan page.

---

## 12. Open Decisions to Lock Before Implementation

| # | Decision | Recommended Default | Alternative |
| :---: | --- | --- | --- |
| 1 | **`TEST_AUTHOR` default model** | **Sonnet 5.5** (`~$0.08–$0.10`/plan warm; `--opus-tests` flag for Opus) | **Opus 5.5** default (`~$0.16–$0.20`/plan; keeps Sonnet 100% read-only) |
| 2 | **Figma MCP tool filtering** | Filter to **read-only Figma design tools** on `UI_EDITOR` / `UI_VERIFIER` | Expose all tools from the configured Figma MCP server on UI nodes |
| 3 | **Build/codegen commands (e.g. `npm run build:scripts`)** | Declared via `Run:` / `Done when:` and executed by **0-token CLI** (`CODE_EDITOR` stays 3 tools, 0 `Bash`) | Opt-in scoped `Bash` for steps that declare a command |
| 4 | **`LSP` tool on editors** | **Off by default** (leaner prefix; `--with-lsp` opt-in for large TS/Java repos) | Always included on `CODE_EDITOR` / `OPUS_PATCHER` |
| 5 | **Approval defaults in TTY** | **`--approve-opus` ON**, `--step-gate` opt-in | Both opt-in (`--auto`) or both ON |
| 6 | **Initial ship scope** | **Phase 1 + Phase 2 together** (biggest total Bedrock `$` reduction) | **Phase 1 first** (`workdesk run`), then Phase 2 |
