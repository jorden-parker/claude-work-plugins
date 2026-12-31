# Workdesk Agent Graph Specification (Draft v0.3)

> **Status:** Draft specification — unified **Two-Stage Agent Graph** covering both **Planning** (Research → Draft ↔ Skeptic → Human Approval) and **Building** (TDD → Edit ↔ Rescue → Diamond Verify → Compounding Residue), keeping every agent to **1–3 tools** and **0–1 narrow jobs**.

## 1. Problem & Goal

Workdesk currently coordinates `/workdesk:plan` and `/workdesk:build` through long skill prompts policed by ~5,100 lines of reactive hooks (`plugins/workdesk/hooks/register.tsx`). On AWS Bedrock Claude 5.5 (5-minute prompt cache), this hits four recurring failure modes:

1. **Unverified plans & skipped exploration:** In plain chat, Opus skips `plan-scout` (burning 30–80k cold Opus tokens reading files directly) and skips `plan-reader` (the skeptic check). Weak plans then cause expensive stuck-step retries during Build.
2. **Stuck-step deadlocks and double cold Opus spend:** Every 2×-failed Haiku step routes to read-only `plan-updater` (`maxTurns: 20`), which mixes diagnosis with bookkeeping (`build-lessons`, plan edits, `workdesk check`) and hits a turn-17 `Edit` denial deadlock—or forces a second cold Opus spawn (`hard-step`).
3. **Oversized tool prefixes:** Normal Claude Code sessions load ~15–25k tokens of built-in tools, MCP servers, skills, hooks, and memory on every turn—multiplying cold cache writes and pushing Haiku 5.5 toward its >100k 5× pricing cliff.
4. **Weak self-written tests & noisy supervision:** When the same small model writes both tests and code, tests can be shallow or weakened; meanwhile mid-build resets require manual `/clear` + Enter ceremony.

**Goal:** Run a **lean Two-Stage Deterministic Agent Graph** (`Plan Graph` → Human Approval → `Build Graph`) where **0-token TypeScript code owns control flow, checks, locks, residue, and routing**, and **8 ultra-narrow v1 micro-agents (1–3 tools each)** perform one bounded responsibility per node.

### Four Design Tests (Every Node Must Earn Its Keep)

Avoid oversized graphs (*more agents = more noise and coordination cost*). Every node must satisfy at least one of four tests:

1. **Removes fake waiting:** Independent read-only work (`CODE_SCOUT` research, `Spec || UI` verification) fans out in parallel (Diamond pattern).
2. **Separates worker from checker in BOTH stages:** `PLAN_SKEPTIC` audits `PLAN_DRAFTER`'s plan before you read it; `TEST_AUTHOR` and `VERIFIER` guard `STEP_EDITOR`'s code before `mark-verified`.
3. **Puts human gates where mistakes get expensive:** Optional Clarification during planning, mandatory Plan Approval before building, `--approve-opus` before cold Opus rescue, and final merge.
4. **Leaves compounding residue behind it:** Every run writes structured residue (`<=2 KB` verified file anchors, working check recipes, pruned lessons) so the *next* plan and build start smarter.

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
   - **Zero `Bash` on planners, skeptics, code editors, test authors, and verifiers.** All layout validation, path existence checks, tests, builds, linters, `workdesk run-check`, `workdesk browser verify`, `git diff`, `tick`, `build-lessons`, and `mark-verified` run in **0-token deterministic Node CLI nodes**.
3. **Strict single responsibility & hard turn ceilings:**
   - Every headless agent has **one** clear contract and a tight turn ceiling (`2–8` turns max), making runaway Opus loops structurally impossible.
4. **Strict Figma MCP scoping:**
   - The installed Figma MCP server must **never** be exposed to any Stage 1 planning node (`CODE_SCOUT`, `PLAN_DRAFTER`, `PLAN_SKEPTIC`), backend/CLI coders, test authors, diagnosticians, or non-UI verifiers.
   - Figma MCP is attached **only** to agents implementing or visually testing a design in the browser (`STEP_EDITOR` on UI steps and `VERIFIER`'s visual branch), and **only** when a `figma.com` URL is linked (or `--figma`), inside a separate UI-scoped session.
5. **Live per-turn AND combined cost visibility:**
   - Display each LLM turn's tool calls, context tokens, warm/cold status, **exact per-turn `$` cost**, and **running combined `$` cost** in real time, plus an end-of-run per-agent cost ledger.
6. **Bulletproof verification & adversarial TDD:**
   - **Plan verification:** Adversarial `PLAN_SKEPTIC` + 0-token CLI file/layout validation must pass before Human Plan Approval.
   - **Build verification:** On any step declaring `Test:`, a separate stronger `TEST_AUTHOR` writes failing tests first; CLI locks test file hashes so coders cannot weaken or alter tests; independent CLI + parallel Sonnet `VERIFIER` + cryptographic fingerprint lock must pass before `mark-verified`.
7. **Calm supervision & zero-cost pause/resume:**
   - Glanceable terminal stream, `Ctrl-C` steer/escalate/takeover/pause menu, `--approve-opus` ON by default, and durable checkpoints (`~/.local/share/workdesk/runs/<docId>.json`) that reconcile live git/plan edits on `--resume`.
8. **Zero runtime npm dependencies & portable core:**
   - Built inside `plugins/workdesk` first (Node 18+ built-ins only, reusing Workdesk docs/packets/web UI and single `workdesk update`).
   - Keep `src/graph-runtime.mts` and `src/claude-driver.mts` strictly free of Workdesk imports so the generic engine can be extracted later if needed.

---

## 3. Architecture: Two-Stage Graph vs Plain Chat

Follow the strict boundary between repeatable multi-step engineering workflows and open-ended chat:

| Workflow | Mode | Why |
| --- | --- | --- |
| **Stage 1 — Plan Graph (`workdesk plan "<goal>"`)** | **Agent Graph** (Node CLI + `claude -p`) | Physically enforces parallel Haiku research, Opus drafting on a tiny brief (`~$0.15–$0.22` vs `$0.35–$0.65+` in TUI), and adversarial Sonnet skeptic review before Human Approval. |
| **Stage 2 — Build Graph (`workdesk run <plan>`)** | **Agent Graph** (Node CLI + `claude -p`) | Deterministic TDD hash locks, warm Haiku editing (`≤65k`), split Opus rescue, Diamond verification, and compounding residue. |
| **Open-ended brainstorming, quick Q&A, throwaway drafts** | **Stay in Chat** (Interactive Claude Code TUI) | Non-repeatable ideation; once the direction is clear, pass the brief or `#handoff:<id>` into `workdesk plan`. |

### Rejected Alternatives

- **Chat-only planning:** Lets Opus skip exploration (bloating 5m cache writes) and grade its own plan without an independent skeptic.
- **Pure LLM Orchestrator (Opus delegating every step to subagents):** Fails Bedrock 5.5 economics—per-step cold subagents already measured costlier than Opus alone (`docs/architecture.md`), and waiting 3–5 minutes expires Opus's 5m prompt cache.
- **Claude Code native `Workflow` tool:** Disqualified because `resumeFromRunId` is same-session only, positional replay breaks on cyclic repair loops, every `agent()` spawns a cold subagent, and `$.tool.call` / `$.agent.list()` cannot inspect workflow agents.

---

## 4. Lean v1 Micro-Agent Roster (8 Headless Agents, 1–3 Tools Max, 0 Bash)

All headless nodes invoke `claude -p --output-format stream-json --verbose --bare --strict-mcp-config` with a compact `--system-prompt` (never loading slash commands, unrelated MCPs, `Agent`, `Workflow`, `WebSearch`, `WebFetch`, `NotebookEdit`, `EnterWorktree`, `ExitWorktree`, or `AskUserQuestion`).

### Stage 1 — Plan Graph (3 Micro-Agents · Strictly 0 MCPs)

| Agent Node | Single Responsibility | Model | Effort | Built-In `--tools` | Count | Figma MCP | Max Turns | Session Mode |
| --- | --- | --- | --- | --- | :---: | :---: | :---: | --- |
| **`CODE_SCOUT`** | Map exact `file:line` anchors, callers & tests *(parallel fan-out ×1–3)* | Haiku 5.5 | low | `Read, Glob, Grep` | **3** | **No** | **8** | Stateless (`||`) |
| **`PLAN_DRAFTER`** | Draft plan from Scout brief + Residue; ask 1 tight batch of clarify Qs if needed; revise on Skeptic critique | Opus 5.5 | medium | `Read, Grep` | **2** | **No** | **5** | Warm `--resume` (`≤4m15s` for revisions) |
| **`PLAN_SKEPTIC`** | Adversarially try to break the draft plan (missing callers, edge cases, fake checks, vague steps) | Sonnet 5.5 | medium | `Read, Glob, Grep` | **3** | **No** | **6** | Stateless |

### Stage 2 — Build Graph (5 Micro-Agents · Figma Scoped Strictly to UI Build/Verify)

| Agent Node | Single Responsibility | Model | Effort | Built-In `--tools` | Count | Figma MCP | Max Turns | Session Mode |
| --- | --- | --- | --- | --- | :---: | :---: | :---: | --- |
| **`TEST_AUTHOR`** *(only if step has `Test:`)* | Write failing test(s) for Step N from spec | Sonnet 5.5 *(or Opus 5.5)* | medium | `Read, Edit, Write` | **3** | **No** | **4** | Warm `--resume` (`<50k` & `≤4m15s`) |
| **`STEP_EDITOR`** | Implement 1 routine step's prod code *(separate UI session if Figma URL)* | Haiku 5.5 | medium | `Read, Edit, Write` | **3** | **Only if step has Figma URL** | **6** | Warm `--resume` (`<65k` & `≤4m15s`) |
| **`OPUS_DIAGNOSE`** | Pinpoint stuck-step root cause from packet → `fix_hint` / `opus_patch` / `needs_user` | Opus 5.5 | medium | `Read, Grep` | **2** | **No** | **4** | Stateless |
| **`OPUS_PATCHER`** | Apply a surgical code fix Haiku couldn't write | Opus 5.5 | medium | `Read, Edit, Write` | **3** | **No** | **5** | Stateless |
| **`VERIFIER`** | Independent spec/diff + visual audit of `build-packet` & screenshots *(widens to `Read,Glob,Grep` 8t only on `NEEDS_CONTEXT`)* | Sonnet 5.5 | low *(med deep)* | `Read` *(+`Glob,Grep` deep)* | **1** *(3 deep)* | **Only UI branch w/ Figma URL** | **2** *(8 deep)* | Stateless (`Spec || UI`) |

### Phase 2 Earned Extensions (Deferred Until Real Runs Prove Need)

| Deferred Node | Trigger to Introduce | Tools |
| --- | --- | --- |
| **`TRIAGE_ROUTER`** (`workdesk start`) | Once `workdesk plan` + `workdesk run` are daily-driven and front-door routing saves time | **0** (`""`, Haiku 1t, `~$0.0001`) |
| **`BROWSER_DRIVER`** | Only if real UI plans need interactive multi-step click/fill beyond `workdesk browser verify` | **2** (`Read, Bash(workdesk browser *)`, Haiku 8t + Figma) |

### Deterministic 0-Token CLI Kernel (In-Process Node)

Deterministic TypeScript executes all control flow using Workdesk's existing modules (`documents`, `check-runner`, `stuck-packet`, `build-packet`, `build-lessons`):

1. **Plan Stage CLI Nodes:** Load `<=2 KB` Repo Residue, fan out/merge `CODE_SCOUT` briefs, pause at optional Clarify Gate (`$0`), validate drafted plan via `workdesk check` + verify every cited `Read:`/`Test:` file exists on disk, save via `workdesk save plan`, and pause at Human Plan Approval.
2. **Build Preflight & Session Router:** Confirm Haiku 5.5 pin, repo/checkout match, git baseline, reconcile checkpoint vs live git/plan state, and route warm `--resume` vs fresh rotation (`<65k` Haiku / `<50k` Test Author AND `≤4m15s` idle) with strict session separation for Figma-URL steps.
3. **TDD & Diff Guards:** Confirm `TEST_AUTHOR` touched **test files only**, run `workdesk run-check --red`, and lock test SHA-256 hashes; confirm `STEP_EDITOR` / `OPUS_PATCHER` left the plan and locked test files untouched (atomic restore + reject on violation).
4. **Build, Check & Checkpoint:** Run declared `Run:` codegen commands, execute `workdesk run-check` (recording SHA-256 receipt, `treeHash`, `errorSignature`), tick passing steps (`setStepsDone`), attach browser screenshots, and save `git stash create` checkpoints.
5. **Circuit Breaker & Stuck Packet:** Detect repeated `errorSignature`, `treeHash` oscillation, `exit 127`, or `attempts >= 2`; generate `<=48 KB` `workdesk stuck-packet --from-ledger`; apply validated `planReplace` with atomic rollback on `workdesk check` failure.
6. **Verification Lock & Compounding Residue:** Run final checks + `workdesk browser verify`, fan out independent `Spec || UI` verification branches, verify `--fingerprint` match before `mark-verified`, and write compact **Repo Residue** so the next run starts smarter.

### Figma MCP Isolation Mechanics

- Every headless node passes `--strict-mcp-config` with **no** `--mcp-config` by default (**0 MCP tool schemas** in prompt).
- Stage 1 (`CODE_SCOUT`, `PLAN_DRAFTER`, `PLAN_SKEPTIC`) **never** attaches Figma MCP; the plan simply records any linked `figma.com` URL.
- Only on a Stage 2 UI step or visual verification branch with a `figma.com` URL (or `--figma`), 0-token Node extracts only the Figma server entry into a private `0o600` temp file (deleted immediately on node exit) and passes `--strict-mcp-config --mcp-config <figma-only.json>`. Non-UI and UI steps **never** share a `--resume` session ID.

---

## 5. Stage 1 — Plan Graph (Research → Draft ↔ Skeptic → Approve)

```mermaid
flowchart LR
  IN["Goal / Ticket / #handoff"] --> RES["CLI: Load ≤2 KB Residue"]
  RES --> SC["CODE_SCOUT ×1-3 (|| Haiku, 3 tools)"]
  SC --> DR["PLAN_DRAFTER (Opus, 2 tools, 5t)"]
  DR -->|ambiguous scope| CL["Human Clarify Gate ($0)"]
  CL --> DR
  DR --> VAL["CLI: workdesk check + path verify"]
  VAL -->|invalid| DR
  VAL --> SK["PLAN_SKEPTIC (Sonnet, 3 tools, 6t)"]
  SK -->|CRITIQUE ≤2×| DR
  SK -->|PASS| APP["Human Plan Approval ($0)"]
  APP -->|Approve| BLD["Stage 2: Build Graph"]
  APP -->|Tweak| DR
```

- **Why Plan Graph is cheaper AND better than TUI `/workdesk:plan`:**
  - Parallel `CODE_SCOUT` (`~$0.004`) maps exact `file:line` anchors before Opus wakes up, shrinking `PLAN_DRAFTER`'s cold prompt from ~60–80k down to ~10–14k (`~$0.09–$0.14`).
  - `PLAN_SKEPTIC` (`Sonnet 5.5 --bare`, `~$0.04–$0.06`) attacks the draft plan specifically for:
    1. Non-existent or outdated file/symbol/caller references.
    2. Missing edge cases, callers, migrations, or regression risks.
    3. Weak or non-deterministic `Done when:` checks that could pass falsely.
    4. Over-scoped steps that Haiku `STEP_EDITOR` will struggle with (should be split or tagged `Needs judgement:`).
    5. Contradictions with repo conventions (`CLAUDE.md`) or Repo Residue.
  - Because `PLAN_DRAFTER` stays warm via `--resume` (`<4m15s`), a revision round after `CRITIQUE` costs only **`~$0.015`** (cache read `$0.20/1M`).
  - Total verified plan cost: **`~$0.15–$0.22`** (vs `$0.35–$0.65+` in TUI chat without a guaranteed skeptic).
  - Bounded at **max 2 skeptic critique cycles**; if disagreements remain, both views surface cleanly at **Human Plan Approval** so you decide once.

---

## 6. Stage 2 — Build Graph (TDD, Anti-Runaway Rescue, Diamond Verify)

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

- **Physical anti-cheating:** CLI verifies locked test SHA-256 hashes immediately after every `STEP_EDITOR` turn; any edit to a locked test or the plan is atomically reverted and rejected.
- **Clean escape hatch:** If a test itself has a wrong assumption, `STEP_EDITOR` returns `outcome: "test_bug"` with evidence, routing cleanly back to `TEST_AUTHOR` or `OPUS_DIAGNOSE`.

### Stuck-Step Circuit Breaker & Split Opus Rescue (0 Runaway Loops)

- **Deterministic triggers (0 tokens):** `blocked_missing_fact`, `needs_judgement`, `turn_cap_exhausted`, `exit 127`, repeated `receipt.errorSignature` (`2×`), `receipt.treeHash` oscillation (`A → B → A`), or `attempts >= 2` (or `>= 1` after Opus assist).
- **Approval gate (`--approve-opus`, ON by default in TTY):** Pause at `$0` before cold Opus: `[Enter]` run `OPUS_DIAGNOSE` (`~$0.04`) · `[s]` type a 1-line hint for Haiku `STEP_EDITOR` (`~$0.001`) · `[q]` checkpoint & exit.
- **`OPUS_DIAGNOSE` (`Opus 5.5 --bare`, 2 tools `Read, Grep`, `maxTurns: 4`):** Reads `<=48 KB` `stuck-packet` → returns `fix_hint` (hands `$0.001` fix back to Haiku), `opus_patch` (hands to `OPUS_PATCHER`, 3 tools `Read, Edit, Write`, `maxTurns: 5`), `plan_only_fix` (atomic rollback-safe `planReplace`), or `needs_user` (Human Interrupt exit `20`).
- **Global rescue ceiling:** Hard-cap unplanned Opus rescues at **1 per build** (planned `Needs judgement:` steps excluded).

### Independent Verification Diamond & Fingerprint Lock

1. **Gate 1 — Deterministic Execution Proof (CLI, 0 tokens):** Runs every `Done when:` and `## Checks` command via `workdesk run-check` (plus `workdesk browser verify --screenshot --check-contrast` for UI), validates SHA-256 receipts against live `treeHash`, confirms red-to-green TDD receipts and untouched locks, and captures `--fingerprint`.
2. **Gate 2 — Parallel Audit Diamond (`VERIFIER` — Sonnet 5.5 `--bare`, read-only, 0 `Bash`):**
   - **Branch A (always): Spec & Diff Audit** (`1 tool: Read`, `maxTurns: 2`) grades goal/scope fidelity, test integrity, edge cases/security risks, 1-to-1 log evidence, and sufficiency (`NEEDS_CONTEXT` instead of guessing).
   - **Branch B (parallel, UI plans only): Visual & Design Audit** (`1 tool: Read` + Figma MCP *only if Figma URL*, `maxTurns: 2`) judges rendered PNGs against the Design Contract / Figma frame.
   - **Conditional Deep Widening:** Only on `NEEDS_CONTEXT`, risky diff paths, or `--full-verify`, re-runs `VERIFIER` with `3 tools: Read, Glob, Grep` (`maxTurns: 8`).
3. **Gate 3 — Fingerprint Lock & Bounded Repair (CLI, 0 tokens):** Re-runs `build-packet --fingerprint` after `VERIFIER` returns `PASS`. Only an exact match authorizes `workdesk mark-verified`. Any `FAIL` records a lesson, unticks affected step(s), and allows at most **2 repair cycles** before pausing for Human Interrupt.

---

## 7. The Compounding Loop (Structured Repo Residue)

Every completed or paused Plan or Build run leaves structured **Repo Residue** (`$0` extra LLM cost) so the next run in the same repository starts smarter:

- **Verified file anchors** from `CODE_SCOUT` + commit SHA freshness stamp.
- **Working check & build recipes** (commands that actually exited `0`).
- **Pruned failure lessons & gotchas** (`workdesk build-lessons`, deduplicated).
- **Run audit trail** (human gate decisions, per-agent costs, step attempts, verification fingerprint).
- **Strict cap:** Injection into `CODE_SCOUT` / `PLAN_DRAFTER` is capped at `<=2 KB` and freshness-checked against recent git history so it cuts discovery turns without bloating prompts.

---

## 8. Supervision, Per-Turn Cost HUD & Resumability

Parsed live from `claude -p --output-format stream-json --verbose` assistant usage events and priced via Bedrock 5.5 rates (`spend.mts`, respecting `WORKDESK_BEDROCK_REGIONAL=1` and Haiku >100k 5× cliff):

```text
▸ [Stage 1] CODE_SCOUT || ×2 · Haiku 5.5 (--bare · 3 tools)       11.2k ctx (cold)  turn $0.0038 | run $0.0038
▸ [Stage 1] PLAN_DRAFTER · Opus 5.5 (--bare · 2 tools: Read,Grep) 12.6k ctx (cold)  turn $0.0940 | run $0.0978
▸ [Stage 1] PLAN_SKEPTIC · Sonnet 5.5 (--bare · 3 tools)          14.1k ctx (cold)  turn $0.0412 | run $0.1390
✓ [Gate]    PLAN APPROVED · 3 steps · entering Build Graph         0 tok            turn $0.0000 | run $0.1390
▸ [Step 1]  TEST_AUTHOR · Sonnet 5.5 (--bare · 3 tools)            9.1k ctx (cold)  turn $0.0258 | run $0.1648
✓ [CLI]     RED LOCK · SHA-256 locked                              0 tok            turn $0.0000 | run $0.1648
▸ [Step 1]  STEP_EDITOR · Haiku 5.5 (--bare · 3 tools · 0 MCP)    11.4k ctx (cold)  turn $0.0017 | run $0.1665
✓ [CLI]     GREEN · locked test untouched · Step 1 ticked          0 tok            turn $0.0000 | run $0.1665
```

- **`Ctrl-C` once (clean brake):** Stops the active `claude -p` turn (keeping edits) and opens a 4-key menu at `$0` idle cost: `[s]` Steer · `[o]` Escalate to `OPUS_DIAGNOSE` · `[i]` Open interactive `claude` TUI · `[q]` Save checkpoint & exit (`Ctrl-C` twice force-exits).
- **End-of-run Cost Ledger:** Always prints per-agent turn count, cache hit %, per-agent `$`, and combined `$`.
- **Durable checkpoints:** Atomic `0o600` JSON at `~/.local/share/workdesk/runs/<docId>.json` (exit `20` on pause), reconciling live git `treeHash` and manual plan edits on `--resume`.

---

## 9. Warm 5m Prompt Cache & Token Engineering Rules

1. **Fixed toolset per session:** Never mutate `--tools` or `--mcp-config` inside a `--resume` session. Non-UI and Figma-UI steps maintain separate session IDs.
2. **Proactive rotation (`65k` Haiku / `50k` Test Author OR `>4m15s` idle):** Keeps Haiku below its `100k` 5× cliff and avoids cold 50k writes after >5m pauses.
3. **No extra `--json-schema` round-trip turn:** Parse a compact fenced ` ```workdesk-result ` JSON block (`$0` extra turn), mapping `error_max_turns` / `error_max_budget_usd` deterministically to `turn_cap_exhausted`.
4. **Hook coordination (`WORKDESK_GRAPH_RUNNER=1`):** When non-bare fallback is active, TUI lifecycle hooks (`Auto-Handoff`, `Build Reset`, `Baton Pass`) yield to the graph runner while hard safety guards stay active.

---

## 10. Staged Rollout (Level 1 → Level 2 → Level 3) & Portable Layout

### Portable Module Layout (Inside `plugins/workdesk`, Extractable Later)

- **Portable core (zero Workdesk imports):**
  - `plugins/workdesk/src/graph-runtime.mts` — Durable state-machine kernel, parallel fan-out/join, atomic checkpoints, superstep/budget guards, interrupt/resume.
  - `plugins/workdesk/src/claude-driver.mts` — `claude -p --output-format stream-json` runner, `--bare`/`--tools`/`--strict-mcp-config`, per-turn cost telemetry, `SIGINT` steering, fenced JSON parser, mock driver.
- **Workdesk adapters:**
  - `plugins/workdesk/src/figma-mcp.mts` — Temporary Figma-only MCP extractor (`0o600`, auto-cleaned) + optional read-only tool filter.
  - `plugins/workdesk/src/plan-graph.mts` — Stage 1 Plan Graph (`CODE_SCOUT ||` → `PLAN_DRAFTER` ↔ `PLAN_SKEPTIC` → Human Approval).
  - `plugins/workdesk/src/build-graph.mts` — Stage 2 Build Graph (`TEST_AUTHOR`, `STEP_EDITOR`, `OPUS_DIAGNOSE`/`OPUS_PATCHER`, `VERIFIER ||`, Repo Residue, Cost HUD).

### Rollout Sequence

- **Rep 0 — Manual Dry-Run (Level 1, 1 real task before coding):** Run Stage 1 + Stage 2 once manually using bare `claude -p` calls to verify real Bedrock `--bare` auth, real per-turn costs, and prompt handoff quality before writing runner code.
- **Phase 1 — Unified Two-Stage Graph (`workdesk plan` + `workdesk run`):** Ship the lean 8-agent graph (3 Stage 1 planning agents + 5 Stage 2 build agents), Figma MCP isolation, Repo Residue, live Cost HUD, and `Ctrl-C` steer menu side-by-side with existing `/workdesk:plan` and `/workdesk:build`.
- **Phase 2 — Earned Extensions (only where real runs show a bottleneck):** Add `workdesk start` (`TRIAGE_ROUTER`), `BROWSER_DRIVER` (if interactive browser steps demand it), and glanceable Web App run controls in `src/api.mts`.

---

## 11. Open Decisions to Lock Before Rep 0 / Phase 1

| # | Decision | Recommended Default | Alternative |
| :---: | --- | --- | --- |
| 1 | **`TEST_AUTHOR` default model** | **Sonnet 5.5** (`~$0.08–$0.10`/plan warm; `--opus-tests` flag for Opus) | **Opus 5.5** default (`~$0.16–$0.20`/plan; keeps Sonnet 100% read-only) |
| 2 | **Figma MCP tool filtering** | Filter to **read-only Figma design tools** on Stage 2 UI sessions only | Expose all tools from the configured Figma MCP server on UI sessions |
| 3 | **Build/codegen commands (e.g. `npm run build:scripts`)** | Declared via `Run:` / `Done when:` and executed by **0-token CLI** (`STEP_EDITOR` stays 3 tools, 0 `Bash`) | Opt-in scoped `Bash` for steps that declare a command |
| 4 | **`LSP` tool on editors** | **Off by default** (leaner prefix; `--with-lsp` opt-in for large TS/Java repos) | Always included on `STEP_EDITOR` / `OPUS_PATCHER` |
| 5 | **Approval defaults in TTY** | **`--approve-opus` ON**, `--step-gate` opt-in *(Plan Approval always ON)* | Both `--approve-opus` & `--step-gate` ON |
| 6 | **Start with Rep 0 manual dry-run?** | **Yes — 1 live bare `claude -p` dry-run first** (verifies Bedrock `--bare` + real costs before coding) | **Skip straight to Phase 1** implementation |
