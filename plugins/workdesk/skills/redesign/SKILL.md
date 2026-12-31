---
name: redesign
description: Redesign or visually upgrade any web UI with real browser baselines, an opinionated design contract, anti-slop discipline, and an independent read-only visual critique.
argument-hint: "[url, page, or what to redesign]"
disable-model-invocation: true
allowed-tools: Bash(workdesk *) Read
---

# Redesign a web UI

Redesign or visually upgrade a web page, flow, or application on any stack. Ground every change in real rendered screenshots, lock an opinionated design direction before editing code, hand multi-step implementation off to `/workdesk:plan` + `/workdesk:build` on Haiku when appropriate, and verify the finished pixels with an independent read-only `workdesk:ui-critic` review.

What to redesign: $ARGUMENTS

## Non-negotiable craft standards (Anti-Slop)

Never ship generic AI-template UI. Reject every item below unless the user explicitly asks for it or the existing brand strictly mandates it:

- **No purple/indigo gradient soup** — no gratuitous dark-mode glow blobs, rainbow accents, or glassmorphism over noisy backgrounds.
- **No card-inside-card-inside-card ("box-itis")** — prefer whitespace, typography, and at most one crisp border or subtle surface step over nested bordered boxes and heavy drop shadows.
- **No badge/pill confetti or decorative icon circles** — every icon, chip, and accent color must earn its pixels by conveying status or action, not filling space.
- **No uniform flat hierarchy** — the single most important element and primary action on every screen must be unmistakable within 2 seconds; secondary controls visually recede.
- **No fake polish over broken fundamentals** — fix alignment, spacing rhythm, line length (`55–75ch` for prose), touch targets (`>= 44px` on mobile), responsive wrapping, contrast (`>= 4.5:1` text, `>= 3:1` UI/large text), and real empty/loading/error states first.
- **Respect the repo's real stack and tokens** — extend existing CSS custom properties, Tailwind theme tokens, or design system primitives instead of scattering one-off hex colors or arbitrary inline styles.

## 1. See the real app and map the UI surface first

Never redesign blindly from code alone. Adapt discovery to the scope:

- **Whole-app redesign (default when no single page/component is named, or when asked to audit/redesign the whole app):**
  1. **Discover routes, shared chrome, and UI debt cheaply:** Spawn one read-only Haiku `Explore` subagent to map the entire UI surface — styling/token files, global layout/nav/header/sidebar shell, all routes/pages, shared UI primitives, and obvious visual inconsistencies (duplicated styles, hardcoded colors, mixed spacing/radii).
  2. **Pick 3–6 representative live screens** covering the core flows (e.g., main dashboard/index, primary detail/editor view, settings/form screen, and key empty/dialog states) — don't stop at the homepage.
- **Scoped redesign (when a specific page or component is named):**
  1. Locate the styling/token config and the target route/components with `Glob`/`Grep`.

Then **capture baseline evidence on local loopback apps with `workdesk browser`**:
- Start the local dev server if not already listening.
- Run `workdesk browser verify` across every chosen screen at desktop (`1280x800`) and mobile (`390x844`) — plus `--theme dark` when dark mode is supported — with `--screenshot --check-contrast --strict-a11y`:

```bash
workdesk browser verify <url> --viewport 1280x800 --theme light --check-contrast --strict-a11y --screenshot --name before-<screen>-desktop
workdesk browser verify <url> --viewport 390x844 --theme light --check-contrast --strict-a11y --screenshot --name before-<screen>-mobile
```

- For interactive states (menus, drawers, modals, tabs, authenticated/populated views), use `workdesk browser start`, `open`, `snapshot`, `click`/`fill`, `screenshot`, and `stop`.
- For non-loopback sites or if `workdesk browser` cannot run, state why and inspect whatever real screenshot or rendered view is available.
- **Open every baseline PNG with `Read`.** Do not critique a screen you have not visually inspected.

## 2. Deliver a blunt visual diagnosis

Before proposing solutions, name the highest-impact concrete flaws visible across the rendered screenshots and code (5 bullets max for a single screen; up to 8 grouped by **System/Shell** and **Per-Screen** for a whole-app audit):
- Cite exact visible areas, routes, and files (e.g., *"Header packs 6 equal-weight buttons beside the title (`Header.tsx:42`), causing wrap and hiding the primary CTA"* or *"3 different card radii and 4 grays used across `/dashboard` vs `/settings`"*).
- Include any real `workdesk browser verify` failures (contrast ratios, horizontal overflow, unlabeled controls, console errors).
- No filler or vague words like *"dated"*, *"clean"*, or *"modern"*.

## 3. Lock the design direction (1 focused round of questions)

Propose **2–3 distinct, concrete visual directions** tailored to the app's actual domain and audience (never generic *"modern clean SaaS"*):
- Name each direction cleanly (for example: **Editorial / Typographic**, **Dense Tactile Utility**, or **Calm Paper Workspace**).
- For each option, specify in 3–4 tight lines: **surface & color strategy** (exact semantic roles, light/dark behavior), **typography & density**, **layout move** (what gets simplified, merged, or promoted), and **trade-off**.
- Mark one **(Recommended)** and explain why in one sentence.
- Ask **at most 3 concrete questions at once** (direction choice, exact page/component scope, and any hard visual or product constraints) and **wait for the user's answer**. Never start editing code while the direction is undecided.

## 4. Write the Design Contract (then choose Plan vs. Direct Edit)

Once the user chooses a direction, lock a tight **Design Contract** before writing UI code:
- **Tokens:** exact semantic surface, text, muted, border, accent, and status tokens (verifying `>= 4.5:1` contrast in every supported theme/mode).
- **Hierarchy & Layout:** primary focal point, navigation/chrome changes, container/grid rules, and mobile (`390x844`) stacking behavior.
- **States:** loading, empty, error, focus-visible, and hover/active treatments.
- **Verification commands:** exact `workdesk browser verify` commands with `--before <baseline-png> --expect-change --check-contrast --strict-a11y --screenshot` for desktop and mobile.

Then route execution cleanly:
- **Whole-app redesign, 3+ files, or token overhaul (default):** Save a phased `/workdesk:plan` (tokens + shared layout shell first, then screen-by-screen steps, with baseline screenshots embedded in `## Background` and exact `workdesk browser verify ... --screenshot --name <slug>` checks on every visual step and `## Checks` so `workdesk tick` and `workdesk check` automatically embed the after screenshots into the plan for `workdesk:build-verifier` and `workdesk:ui-critic`) so `/clear` → `/workdesk:build` executes the bulk CSS/component work on Haiku at ~40× lower cost. If a whole-app redesign spans more than ~8 steps, plan Phase 1 (design tokens + shell + highest-traffic screens) cleanly and list the remaining screens in `## Scope` for a follow-up plan.
- **Focused 1–2 file tweak (only when user wants immediate implementation here):** Apply the changes cleanly matching the repo's conventions and run the project's lint/typecheck/tests.

## 5. Independent visual audit (`workdesk:ui-critic`)

Whenever UI code is implemented (directly or after a redesign build), verify the rendered result with fresh eyes before declaring done:

1. Capture fresh after screenshots at the **exact same URLs, viewports, and themes** as the baselines:

   ```bash
   workdesk browser verify <url> --viewport 1280x800 --theme light --before <before-desktop.png> --expect-change --check-contrast --strict-a11y --screenshot --name after-desktop
   workdesk browser verify <url> --viewport 390x844 --theme light --before <before-mobile.png> --expect-change --check-contrast --strict-a11y --screenshot --name after-mobile
   ```

2. Fix any deterministic `workdesk browser verify` failure (console/network errors, horizontal overflow, contrast `< 4.5:1`, strict a11y) first — never waste a visual critique on broken checks.
3. Call `workdesk:ui-critic` via the Agent tool (foreground, no model override, no worktree isolation) passing ONLY:
   - The 5–8 line Design Contract & goal
   - Exact `before` and `after` screenshot paths (desktop + mobile, light/dark)
   - The `workdesk browser verify` output summary
4. Act on the verdict:
   - **`SHIP`**: report what improved, share before/after screenshot paths, and stop.
   - **`POLISH`**: report the small optional tweaks concisely; apply only if quick and clearly valuable, or let the user decide.
   - **`REWORK`**: fix the exact defects flagged (at most 2 targeted polish rounds — stop and ask the user if taste or scope is ambiguous), recapture after screenshots, and re-run `workdesk:ui-critic` once to confirm `SHIP` or `POLISH`.

Stop any temporary local dev server you started when done.
