# Workdesk Agent Graph Specification (Draft v0.2)

> **Status:** Draft specification — refined using Graph Engineering principles (*smallest graph that improves the work*, diamond parallelism for read-only work, compounding run residue, and Level 1 → Level 3 staged rollout) before implementation.

## 1. Problem & Goal

Workdesk currently coordinates `/workdesk:plan` and `/workdesk:build` through long skill prompts policed by ~5,100 lines of reactive hooks (`plugins/workdesk/hooks/register.tsx`). On AWS Bedrock Claude 5.5 (5-minute prompt cache), this hits four recurring failure modes:

1. **Stuck-step deadlocks and double cold Opus spend:** Every 2×-failed Haiku step routes to read-only `plan-updater` (`maxTurns: 20`), which mixes diagnosis with bookkeeping (`build-lessons`, plan edits, `workdesk check`) and hits a turn-17 `Edit` denial deadlock—or forces a second cold Opus spawn (`hard-step`).
2. **Skipped exploration:** Models with direct `Read`/`Grep`/`Glob` tools skip `plan-scout` and `Explore`, bloating Opus's 5-minute prompt cache.
3. **Oversized tool prefixes:** Normal Claude Code sessions load ~15–25k tokens of built-in tools, MCP servers, skills, hooks, and memory on every turn—multiplying cold cache writes and pushing Haiku 5.5 toward its >100k 5× pricing cliff.
4. **Weak self-written tests & noisy supervision:** When the same small model writes both tests and code, tests can be shallow or weakened; meanwhile mid-build resets require manual `/clear` + Enter ceremony.

**Goal:** Build **the smallest deterministic Agent Graph that improves the work**—where **0-token TypeScript code owns control flow, checks, locks, residue, and routing**, and **6 ultra-narrow v1 micro-agents (1–3 tools each)** perform one bounded job per node.

### Four Design Tests (Every Node Must Earn Its Keep)

Avoid oversized graphs (*more agents = more noise and coordination cost*). Every node or split must satisfy at least one of four tests:

1. **Removes fake waiting:** Independent read-only work fans out in parallel (Diamond pattern) instead of serializing.
2. **Separates worker from checker:** No coding agent verifies its own diff or weakens its own tests.
3. **Puts human gates where mistakes get expensive:** After Plan, before cold Opus rescue, and before final merge—never mid-loop busywork.
4. **Leaves compounding residue behind it:** Every run writes structured residue (verified file anchors, working check commands, conventions, failure lessons) so the *next* run starts smarter.

---

## 2. Non-Negotiable Requirements & Constraints

1. **Lowest possible Bedrock Claude 5.5 cost:**
   - Target pricing (AWS Bedrock Claude 5.5, **5-minute prompt cache only** — no 1h cache assumed):
     - **Haiku 5.5:** `$0.10` in / `$0.50` out / `$0.01` cache read (`≤100k` context; **5× above 100k**).
     - **Sonnet 5.5:** `$2.00` in / `$10.00` out / `$0.10` cache read (`20×` Haiku input).
     - **Opus 5.5:** `$4.00` in / `$20.00` out / `$5.00` 5m cache write / `$0.20` cache read (`40×` Haiku input).
     - Optional `WORKDESK_BEDROCK_REGIONAL=1` (+10% on non-`global.*` 4.5+ models).
   - Gate execution on confirmed Haiku 5.5 (`ANTHROPIC_DEFAULT_HAIKU_MODEL` or `WORKDESK_HAIKU_WORKER=1`), preventing silent fallback to Haiku 4.5 (`10×` pricier).
2. **Extreme tool minimization (`1–3` built-in tools per v1 headless agent):**
   - Every headless node receives *only* the exact built-in tools required for its single job via `--tools`, `--strict-mcp-config`, and `--bare` (with `WORKDESK_GRAPH_BARE=0` fallback if a host auth helper requires settings).
   - **Zero `Bash` on code editors, test authors, and verifiers.** All tests, builds, linters, `workdesk run-check`, `workdesk browser verify`, `git diff`, `tick`, `build-lessons`, and `mark-verified` run in **0-token deterministic Node CLI nodes**.
3. **Strict single responsibility & hard turn ceilings:**
   - Every headless agent has **one** clear contract and a tight turn ceiling (`2–8` turns max), making runaway Opus loops structurally impossible.
4. **Strict Figma MCP scoping:**
   - The installed Figma MCP server must **never** be exposed to scouts, backend/CLI coders, test authors, diagnosticians, or non-UI verifiers.
   - Figma MCP is attached **only** when a step or plan explicitly links a `figma.com` URL (or `--figma`), and **only** inside a separate UI-scoped session on `STEP_EDITOR` or `VERIFIER` (never mutating tool/MCP config mid-session).
5. **Live per-turn AND combined cost visibility:**
   - Display each LLM turn's tool calls, context tokens, warm/cold status, **exact per-turn `$` cost**, and **running combined `$` cost** in real time, plus an end-of-run per-agent cost ledger.
6. **Bulletproof verification & adversarial TDD:**
   - On any step declaring `Test:`, a separate stronger `TEST_AUTHOR` writes failing tests first; CLI locks test file hashes so coders cannot weaken or alter tests; independent CLI + Sonnet verification gates + cryptographic fingerprint lock must pass before `mark-verified`.
7. **Calm supervision & zero-cost pause/resume:**
   - Glanceable terminal stream (zero raw log firehose), `Ctrl-C` steer/escalate/takeover/pause menu, `--approve-opus` ON by default, and durable checkpoints (`~/.local/share/workdesk/runs/<docId>.json`) that reconcile live git/plan edits on `--resume`.
8. **Zero runtime npm dependencies & portable core:**
   - Built inside `plugins/workdesk` first (Node 18+ built-ins only, reusing Workdesk docs/packets/web UI and single `workdesk update`).
   - Keep `src/graph-runtime.mts` and `src/claude-driver.mts` strictly free of Workdesk imports so the generic engine can be extracted later if needed.

---

## 3. Architecture: When to Graph vs Stay in Chat

Follow the strict boundary between repeatable workflows and open-ended chat:

| Workflow | Mode | Why |
| --- | --- | --- |
| **Multi-step Build & Verify (`workdesk run <plan>`)** | **Agent Graph** (Node CLI + `claude -p`) | Repeatable steps, worker/checker split, locked test hashes, deterministic checks, durable state & audit trail. |
| **Planning & one-off exploration (`/workdesk:plan`, chat)** | **Stay in Chat** (Interactive TUI + thin hooks) | Open-ended Q&A, brainstorming, human approval gate after Plan. Thin hooks ensure `CODE_SCOUT` maps files first so Opus doesn't burn cache exploring. |
| **Front-door triage (`workdesk start`)** | **Phase 2 (Earned Extension)** | 0-token rules + 0-tool Haiku router once the core Build Graph is battle-tested on real work. |

### Rejected Alternatives

- **Pure LLM Orchestrator (Opus delegating every step to subagents):** Fails Bedrock 5.5 economics—per-step cold subagents already measured costlier than Opus alone (`docs/architecture.md`), and waiting 3–5 minutes for subagents expires Opus's 5m prompt cache.
- **Claude Code native `Workflow` tool:** Disqualified because `resumeFromRunId` is same-session only (closing terminal loses state), positional replay breaks on cyclic repair loops, every `agent()` spawns a cold subagent, and `$.tool.call` / `$.agent.list()` cannot inspect workflow agents.
- **Oversized 12+ agent v1 graph:** Splitting every minor variation (`UI_EDITOR`, `BROWSER_DRIVER`, `DEEP_VERIFIER`, `UI_VERIFIER`, `TRIAGE_ROUTER`) upfront adds prompt sprawl and coordination cost before proving real bottlenecks. Collapse variations into **6 lean v1 micro-agents** and only split later when real runs justify it.

---

## 4. Lean v1 Micro-Agent Roster (6 Headless Agents, 1–3 Tools Max)

All headless nodes invoke `claude -p --output-format stream-json --verbose --bare --strict-mcp-config` with a compact `--system-prompt` (injecting only the repository's `CLAUDE.md` excerpt on edit nodes, and never loading slash commands, unrelated MCPs, `Agent`, `Workflow`, `WebSearch`, `WebFetch`, `NotebookEdit`, `EnterWorktree`, `ExitWorktree`, or `AskUserQuestion`).

| v1 Agent Node | Single Responsibility | Model | Effort | Built-In `--tools` | Count | Figma MCP | Max Turns | Session Mode |
| --- | --- | --- | --- | --- | :---: | :---: | :---: | --- |
| **`CODE_SCOUT`** | Map exact `file:line` anchors & callers *(parallel fan-out on multi-area plans)* | Haiku 5.5 | low | `Read, Glob, Grep` | **3** | No | **8** | Stateless |
| **`TEST_AUTHOR`** *(only if step has `Test:`)* | Write failing test(s) for Step N from spec | Sonnet 5.5 *(or Opus 5.5)* | medium | `Read, Edit, Write` | **3** | No | **4** | Warm `--resume` (`<50k` & `≤4m15s`) |
| **`STEP_EDITOR`** | Implement 1 routine step's prod code *(separate UI session if Figma URL)* | Haiku 5.5 | medium | `Read, Edit, Write` | **3** | **Only if step has Figma URL** | **6** | Warm `--resume` (`<65k` & `≤4m15s`) |
| **`OPUS_DIAGNOSE`** | Pinpoint stuck-step root cause from packet → `fix_hint` / `opus_patch` / `needs_user` | Opus 5.5 | medium | `Read, Grep` | **2** | No | **4** | Stateless |
| **`OPUS_PATCHER`** | Apply a surgical code fix Haiku couldn't write | Opus 5.5 | medium | `Read, Edit, Write` | **3** | No | **5** | Stateless |
| **`VERIFIER`** | Independent spec/diff + visual audit of `build-packet` & screenshots *(widens to `Read,Glob,Grep` 8t only on `NEEDS_CONTEXT`)* | Sonnet 5.5 | low *(med on deep)* | `Read` *(+`Glob,Grep` only on deep)* | **1** *(3 deep)* | **Only on UI visual branch w/ Figma URL** | **2** *(8 deep)* | Stateless *(parallel spec + UI branches)* |

### Phase 2 Earned Extensions (Deferred Until Real Runs Prove Need)

| Deferred Node | Trigger to Introduce | Tools |
| --- | --- | --- |
| **`TRIAGE_ROUTER`** (`workdesk start`) | Once `workdesk run` is daily-driven and front-door routing saves time | **0** (`""`, Haiku 1t, `~$0.0001`) |
| **`PLAN_READER`** (Teach-Back) | If saved plans still miss file anchors even after mandatory `CODE_SCOUT` | **3** (`Read, Glob, Grep`, Haiku 8t) |
| **`BROWSER_DRIVER`** | Only if real UI plans need interactive multi-step click/fill beyond `workdesk browser verify` | **2** (`Read, Bash(workdesk browser *)`, Haiku 8t + Figma) |

### Deterministic 0-Token CLI Kernel (In-Process Node)

Instead of separate agent nodes for bookkeeping, deterministic TypeScript executes all control flow using Workdesk's existing modules (`documents`, `check-runner`, `stuck-packet`, `build-packet`, `build-lessons`):

1. **Preflight & Sync:** Confirm Haiku 5.5 pin, repo/checkout match, git baseline, and reconcile checkpoint vs live git/plan state.
2. **Step Scheduler & Session Router:** Pick next runnable unticked step; route to warm `--resume` vs fresh rotation (`<65k` Haiku / `<50k` Test Author AND `≤4m15s` idle); isolate Figma-URL steps in their own UI session so backend steps stay 0-MCP.
3. **TDD & Diff Guards:** Confirm `TEST_AUTHOR` touched **test files only**, run `workdesk run-check --red`, and lock test SHA-256 hashes; confirm `STEP_EDITOR` / `OPUS_PATCHER` left the plan and locked test files untouched (atomic restore + reject on violation).
4. **Build, Check & Checkpoint:** Run declared `Run:` codegen commands, execute `workdesk run-check` (recording SHA-256 receipt, `treeHash`, `errorSignature`), tick passing steps (`setStepsDone`), attach browser screenshots, and save `git stash create` checkpoints.
5. **Circuit Breaker & Stuck Packet:** Detect repeated `errorSignature`, `treeHash` oscillation, `exit 127`, or `attempts >= 2`; generate `<=48 KB` `workdesk stuck-packet --from-ledger`; apply validated `planReplace` with atomic rollback on `workdesk check` failure.
6. **Verification Lock & Compounding Residue:** Run final checks + `workdesk browser verify` in parallel, fan out independent read-only verification branches, verify `--fingerprint` match before `mark-verified`, and write compact **Repo Residue** so the next run starts smarter.

### Figma MCP Isolation Mechanics

- Every headless node passes `--strict-mcp-config` with **no** `--mcp-config` by default (**0 MCP tool schemas** in prompt).
- Only on a step/plan with a `figma.com` URL (or `--figma`), 0-token Node extracts only the Figma server entry from local Claude MCP config into a private `0o600` temp file (deleted immediately on node exit) and passes `--strict-mcp-config --mcp-config <figma-only.json>` to the UI-scoped `STEP_EDITOR` or visual `VERIFIER` branch.
- Non-UI steps and UI steps **never** share a `--resume` session ID, guaranteeing zero prefix churn and zero Figma leak into backend steps.

---

## 5. Diamond Parallelism & Separated Adversarial TDD

### Where Diamond Fan-Out Applies (Removing Fake Waiting)

- **Read-only fan-out (YES — faster wall-clock, $0 extra tokens):**
  1. **Multi-area `CODE_SCOUT`:** On plans touching separate subsystems (e.g., API + UI + tests), spawn 2–3 parallel stateless Haiku scouts (`~$0.002` each) and merge their `file:line` anchors before Opus Turn 1.
  2. **Final Verification Diamond:** Once Gate 1 CLI checks pass, run **Spec Audit (`VERIFIER` on `build-packet`)** and **Visual/Figma Audit (`VERIFIER` on rendered PNGs + Figma)** concurrently in parallel—cutting verification wall-clock in half before the CLI `--fingerprint` lock.
- **Code editing (NO — stay sequential on warm Haiku):**
  - Editing code sequentially in one warm `--resume` Haiku session avoids git merge conflicts and preserves Bedrock's 5m prompt cache (`$0.01/1M` cache read vs 2× cold writes).

### Separated Adversarial TDD Flow (Active on `Test:` Steps)

```mermaid
flowchart LR
  S["Step N (has Test:)"] --> TA["TEST_AUTHOR (3 tools, 4t)"]
  TA --> G1["CLI: test-files-only? + run-check --red + lock SHA-256"]
  G1 -->|not red / bad diff| TA
  G1 -->|red locked| SE["STEP_EDITOR Haiku (3 tools, 6t)"]
  SE --> G2["CLI: locked test untouched? + plan untouched? + run-check"]
  G2 -->|green| TICK["CLI: tick + stash checkpoint"]
  G2 -->|test_bug| TA
  G2 -->|red| CB["CLI: CIRCUIT_BREAKER"]
```

- **Physical anti-cheating:** CLI checks locked test SHA-256 hashes immediately after every `STEP_EDITOR` turn; any edit to a locked test or the plan is atomically reverted and rejected.
- **Clean escape hatch:** If a test itself has a bad assumption, `STEP_EDITOR` returns `outcome: "test_bug"` with evidence, routing cleanly back to `TEST_AUTHOR` or `OPUS_DIAGNOSE`.

---

## 6. Stuck-Step Triage & Anti-Runaway Circuit Breakers

### Deterministic Circuit Breaker Triggers (0 Tokens)

Escalate immediately (no wasted Haiku retries) when any trigger fires:
- `STEP_EDITOR` returns `blocked_missing_fact`, `needs_judgement`, or `turn_cap_exhausted`.
- `workdesk run-check` exits `127` (missing command) or fails with a missing cited file.
- **Error-signature repeat:** Same normalized `receipt.errorSignature` occurs `2×` on the step.
- **Edit oscillation:** Failing `receipt.treeHash` matches *any* earlier failed `treeHash` on this step (`A → B → A`).
- **Attempt cap:** `attempts >= 2` on the step (or `>= 1` after an Opus assist on this step).

### Split Opus Rescue (Max 4–5 Turns, Never 20-Turn Deadlocks)

1. **Human Gate where mistakes get expensive (`--approve-opus`, ON by default in TTY):**
   - Pauses at `$0` idle cost before spending cold Opus:
     - **`[Enter]`** → run `OPUS_DIAGNOSE` (`~$0.04`, 2 tools, ≤4t)
     - **`[s]`** → type a 1-line hint for Haiku `STEP_EDITOR` (`~$0.001` — **50× cheaper** when you already spot the bug in the live HUD)
     - **`[q]`** → save checkpoint and pause.
2. **`OPUS_DIAGNOSE` (`Opus 5.5 --bare`, 2 tools `Read, Grep`, `maxTurns: 4`):**
   - Reads `<=48 KB` `stuck-packet` and emits compact fenced JSON (`workdesk-result`):
     - **`fix_hint`** *(most common)* → exact 2–3 line instruction back to Haiku `STEP_EDITOR` (`$0.001`) + `lesson`.
     - **`opus_patch`** → genuine subtle wiring/logic bug → triggers `OPUS_PATCHER` (`Opus 5.5 --bare`, 3 tools `Read, Edit, Write`, `maxTurns: 5`).
     - **`plan_only_fix`** → wrong command/fact → validated `planReplace` with atomic rollback on `workdesk check` failure.
     - **`needs_user`** → goal/scope/product conflict → **Human Interrupt (exit 20)** with bounded choices + pre-loaded `stuck-packet`.
3. **Global rescue ceiling:** Hard-cap unplanned Opus escalations at **1 per build** (planned `Needs judgement:` steps excluded). A second unplanned stuck step pauses cleanly for the user.

---

## 7. Independent Verification Diamond & Fingerprint Lock

No coding agent can mark work verified. Verification runs as a tight deterministic + parallel diamond:

1. **Gate 1 — Deterministic Execution Proof (CLI, 0 tokens):**
   - Runs every step's `Done when:` and `## Checks` command against the final tree via `workdesk run-check` (plus `workdesk browser verify --screenshot --check-contrast` when UI applies).
   - Verifies SHA-256 check receipts match the **current live `treeHash`**, confirms red-to-green receipts for every `Test:` step, confirms plan + locked test hashes were respected, and records `--fingerprint`.
   - Any red check skips Sonnet completely (saves `$0.03+`) and routes to repair.
2. **Gate 2 — Independent Audit Diamond (`VERIFIER` — Sonnet 5.5 `--bare`, read-only, 0 `Bash`):**
   - **Branch A (always): Spec & Diff Audit** (`1 tool: Read`, `maxTurns: 2`) reads `build-packet` and grades 5 mandatory checks: (1) Goal & scope fidelity, (2) Test integrity (no weakened/skipped tests), (3) Edge cases & regression/security risks, (4) 1-to-1 passing log evidence, (5) Sufficiency (must emit `NEEDS_CONTEXT` naming missing files rather than guessing `PASS`).
   - **Branch B (parallel, UI plans only): Visual & Design Audit** (`1 tool: Read` + Figma MCP *only if Figma URL*, `maxTurns: 2`) judges rendered desktop/mobile PNGs against the Design Contract / Figma frame.
   - **Conditional Deep Widening (only if Branch A emits `NEEDS_CONTEXT`, risky diff paths, or `--full-verify`):** Re-runs `VERIFIER` with `3 tools: Read, Glob, Grep` (`maxTurns: 8`) targeting only the flagged symbols/callers.
3. **Gate 3 — Cryptographic Fingerprint Lock & Bounded Repair (CLI, 0 tokens):**
   - Re-runs `build-packet --fingerprint` after `VERIFIER` returns `PASS`. Only an exact match authorizes `workdesk mark-verified`.
   - Any `FAIL` records a lesson, unticks affected step(s), and runs at most **2 repair cycles** before pausing for Human Interrupt.

---

## 8. The Compounding Loop (Structured Run Residue)

Each graph run should make the **next** run in the same repo start smarter, combining our Agent Graph with Workdesk's lightweight Knowledge Graph:

- **What gets captured at `$0` extra LLM cost on run completion/pause:**
  1. **Verified file anchors** discovered by `CODE_SCOUT` (key entrypoints, test runners, build scripts) with commit SHA staleness check.
  2. **Working check & build recipes** (commands that actually exited `0` in this repo).
  3. **Confirmed failure lessons & gotchas** (`workdesk build-lessons`, pruned/deduplicated so it never bloats prompts).
  4. **Run audit trail** (decisions made at human gates, per-agent costs, step attempts, verification fingerprint).
- **Injection discipline:** Cap residue injected into `CODE_SCOUT` / planning at `<=2 KB` (strictly freshness-checked against recent commits) so it *eliminates* cold exploration turns without bloating the prompt prefix.

---

## 9. Supervision, Per-Turn Cost HUD & Resumability

### Live Per-Turn & Combined Cost HUD

Parsed live from `claude -p --output-format stream-json --verbose` assistant usage events and priced with Bedrock 5.5 rates (`spend.mts`, respecting `WORKDESK_BEDROCK_REGIONAL=1` and Haiku >100k 5× cliff):

```text
▸ [Step 2/5] STEP_EDITOR · Haiku 5.5 (--bare · 3 tools: Read,Edit,Write)
  Turn 1/6  Read src/rate.ts, Edit src/rate.ts    14.2k ctx (warm)  turn $0.0011 | run $0.0042
  Turn 2/6  Edit src/rate.test.ts                 16.8k ctx (warm)  turn $0.0009 | run $0.0051
✓ [CLI] RUN_STEP_CHECK (npm test -- rate)         0 tok             turn $0.0000 | run $0.0051
```

- Quiet 1-line tool actions by default (`--verbose` for full diffs/output).
- Every completed or paused run prints a compact **Cost Ledger** (per-agent turns, cache hit %, per-agent `$`, and combined `$`).

### Real-Time Brakes & Durable Interrupts

- **`Ctrl-C` once (clean brake):** Stops the active `claude -p` turn (keeping edits) and opens a 4-key menu at `$0` idle cost: `[s]` Steer with 1-line hint · `[o]` Escalate to `OPUS_DIAGNOSE` · `[i]` Open interactive `claude` TUI · `[q]` Save checkpoint & exit (`Ctrl-C` twice force-exits).
- **`--approve-opus` (ON by default in TTY):** Human gate before every cold Opus spawn (with `$0.001` Haiku hint shortcut).
- **`--step-gate` (opt-in):** Pauses after each step's check with `git diff --stat`.
- **Durable checkpoints:** Saved atomically (`0o600`) at `~/.local/share/workdesk/runs/<docId>.json` (exit code `20` when paused), reconciling live git `treeHash` and manual plan edits on `--resume`.

---

## 10. Warm 5m Prompt Cache & Token Engineering Rules

1. **Fixed toolset per session:** Never mutate `--tools` or `--mcp-config` inside a `--resume` session (prefix changes bust the KV cache). Non-UI and Figma-UI steps maintain separate session IDs.
2. **Proactive Haiku rotation (`65k` tokens OR `>4m15s` idle):** Keeps Haiku well below its `100k` 5× pricing cliff and avoids cold 50k writes after >5m pauses.
3. **No extra `--json-schema` round-trip turn:** Parse a compact fenced ` ```workdesk-result ` JSON block (`$0` extra turn), with deterministic `error_max_turns` / `error_max_budget_usd` → `turn_cap_exhausted` mapping.
4. **Hook coordination (`WORKDESK_GRAPH_RUNNER=1`):** When non-bare fallback is active, TUI lifecycle hooks (`Auto-Handoff`, `Build Reset`, `Baton Pass`) yield to the graph runner while hard safety guards remain active.
5. **Plan-phase exploration enforcement:** Proactively spawning Haiku `CODE_SCOUT` before interactive Opus Turn 1 + `/workdesk:scout` + 4/8-read Opus `Explore` nudge cuts 30–80k cold Opus reads on planning sessions.

---

## 11. Staged Rollout (Level 1 → Level 2 → Level 3) & Portable Layout

### Portable Module Layout (Inside `plugins/workdesk`, Extractable Later)

- **Portable core (zero Workdesk imports):**
  - `plugins/workdesk/src/graph-runtime.mts` — Durable state-machine kernel, parallel fan-out join, atomic checkpoints, superstep/budget guards, interrupt/resume.
  - `plugins/workdesk/src/claude-driver.mts` — `claude -p --output-format stream-json` runner, `--bare`/`--tools`/`--strict-mcp-config`, per-turn cost telemetry, `SIGINT` steering, fenced JSON parser, mock driver.
- **Workdesk adapters:**
  - `plugins/workdesk/src/figma-mcp.mts` — Temporary Figma-only MCP extractor (`0o600`, auto-cleaned) + optional read-only tool filter.
  - `plugins/workdesk/src/build-graph.mts` — Lean 6-agent Build Graph, TDD hash locks, `OPUS_DIAGNOSE`/`OPUS_PATCHER`, Verification Diamond, Repo Residue writer, live Cost HUD.

### Rollout Sequence (Avoid Building an Oversized Graph Blind)

- **Rep 0 — Manual Dry-Run (Level 1, 1 real task before coding):** Run the exact 5-step handoff sequence manually once (`CODE_SCOUT` → Plan → `TEST_AUTHOR` → `STEP_EDITOR` → `VERIFIER`) using bare `claude -p` calls to confirm real Bedrock `--bare` auth behavior, real token counts, and any prompt friction before encoding it in TypeScript.
- **Phase 1 — Smallest Working Graph (`workdesk run <plan>` + `CODE_SCOUT`):** Ship the lean 6-agent Build Graph (with separated TDD on `Test:` steps, split Opus Diagnose/Patcher, Verification Diamond, Figma MCP isolation, Repo Residue, live per-turn/combined Cost HUD, and `Ctrl-C` steer menu) plus TUI pre-plan `CODE_SCOUT` + `/workdesk:scout` + 4/8-read Opus nudge.
- **Phase 2 — Earned Extensions (only where real runs show a bottleneck):** Add `workdesk start` (`TRIAGE_ROUTER`), `PLAN_READER` Teach-Back, `BROWSER_DRIVER` (if interactive browser steps demand it), and glanceable Web App run controls in `src/api.mts`.

---

## 12. Open Decisions to Lock Before Rep 0 / Phase 1

| # | Decision | Recommended Default | Alternative |
| :---: | --- | --- | --- |
| 1 | **`TEST_AUTHOR` default model** | **Sonnet 5.5** (`~$0.08–$0.10`/plan warm; `--opus-tests` flag for Opus) | **Opus 5.5** default (`~$0.16–$0.20`/plan; keeps Sonnet 100% read-only) |
| 2 | **Figma MCP tool filtering** | Filter to **read-only Figma design tools** on UI-scoped sessions | Expose all tools from the configured Figma MCP server on UI sessions |
| 3 | **Build/codegen commands (e.g. `npm run build:scripts`)** | Declared via `Run:` / `Done when:` and executed by **0-token CLI** (`STEP_EDITOR` stays 3 tools, 0 `Bash`) | Opt-in scoped `Bash` for steps that declare a command |
| 4 | **`LSP` tool on editors** | **Off by default** (leaner prefix; `--with-lsp` opt-in for large TS/Java repos) | Always included on `STEP_EDITOR` / `OPUS_PATCHER` |
| 5 | **Approval defaults in TTY** | **`--approve-opus` ON**, `--step-gate` opt-in | Both opt-in (`--auto`) or both ON |
| 6 | **Start with Rep 0 manual dry-run?** | **Yes — 1 live bare `claude -p` dry-run first** (verifies Bedrock `--bare` + real costs before writing runner code) | **Skip straight to Phase 1** implementation |
