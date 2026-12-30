# Decisions: Windows SSH hosts

### R1 · No discovery spike (start, user, 2026-12-29)

- **Chose:** go straight to design; the failures are already in the discussion body.
- **Over:** hand-running #44019's scripts on the devbox first.
- **Why:** it would only re-prove known failures; avoids probing a work machine.
- **Link:** 01-request-windows-ssh-host.md

### R2 · Reuse #44019's approach and fix its review findings (start, assumed, 2026-12-29)

- **Chose:** start from #44019's design (PowerShell fallback, encoded stdin bootstrap, win32 zip, cached host kind).
- **Over:** a rewrite.
- **Why:** it was tested end to end on a real Windows host. Credit its author in commits.
- **Link:** PR 44019

### R3 · Local branch only, no PR (start, assumed, 2026-12-29)

- **Chose:** commit per phase on this branch; no push, no PR.
- **Over:** upstream PR.
- **Why:** user carries it as a fork patch; AGENTS.md forbids PRs unless asked.
- **Link:** run.md Agreements

### R4 · `cmd.exe` stays in scope for phase 1 (start, assumed, 2026-12-29)

- **Chose:** same bootstrap covers `cmd.exe` and PowerShell.
- **Over:** PowerShell only.
- **Why:** one fallback path serves both; #44019 already did.
- **Link:** run.md

### R5 · Questions and investigate before design (start, user, 2026-12-29)

- **Chose:** Q (neutral questions) then R (blind research): Sonnet 5.5 low lead plus a Haiku 5.5 swarm over current `packages/ssh` code, PR 44019's diff and its 15 review comments.
- **Over:** the driver reading the PR itself, then designing.
- **Why:** keeps the driver's context small and gives cited facts before design.
- **Link:** run.md

### R6 · No gate after Q (start, user, 2026-12-29)

- **Chose:** Q runs straight into R; the only pre-build gate is after P0.
- **Over:** a light gate after Q where the user could add a question.
- **Why:** user does not need it.
- **Link:** run.md Agreements

### R7 · DeepSeek V4.1 Flash as an optional Implementer Worker (start, user, 2026-12-29)

- **Chose:** the Implementer Lead may hand bounded pieces to DeepSeek V4.1 Flash 1214 (OpenCode `opencode-go/deepseek-v4.1-flash`) when a task needs it; confirmed available on this host.
- **Over:** Sonnet 5.5 only.
- **Why:** user's choice; cheaper for self-contained pieces. The lead reviews every piece before committing. Third-party model: it sees only the files the lead names and no secrets, devbox host details or private data (see lead-rules).
- **Link:** run.md Agreements

### R8 · Haiku swarm in Q as well as R (start, user, 2026-12-29)

- **Chose:** Q's locate pass runs as a Haiku 5.5 swarm (paths and one-line roles only, no answers), then the Sonnet 5.5 low lead writes the questions.
- **Over:** the lead locating the code itself.
- **Why:** keeps the lead's context small; this is what the investigate step prescribes.
- **Link:** run.md

### R9 · Plan for upstream, but open no PR until a maintainer asks (P0 gate, user + derived, 2026-12-29)

- **Chose:** the user said "yes i am planning to" send it upstream. Phases stay commits on this branch, sliced so each phase can become one stacked PR of at most about 600 production lines (P1 may split into 1.1 and 1.2). A `pr` step is added only when a maintainer requests the PR.
- **Over:** opening upstream PRs per phase now.
- **Why:** `CONTRIBUTING.md:23-31,67-73` auto-closes "support for additional platforms", even from vouched contributors. The only route is "a maintainer can ask you to open a PR that is not a bug fix. Link the request." Issue #44018 was already closed `not_planned`. Replaces the "no PR" part of R3; R3's commit-per-phase stands.
- **Touches:** run.md Agreements Shipping (updated), outline Shipping (updated).
- **Link:** CONTRIBUTING.md, 05-structure-outline-windows-ssh-host.md

### R10 · Design, outline and the O1/O2 recommendations approved (P0 gate, user "go", 2026-12-29)

- **Chose:** D1–D11 as written; cache re-check moved from P1 to P2; O1: the P1 lead finds how the try build gets a published Windows runtime; O2: CIM is the only launch path in P1.
- **Over:** a thinner P1 without stop.
- **Why:** stop keeps the devbox clean, and checking the process first keeps it safe.
- **Link:** 04-design-discussion-windows-ssh-host.md, 05-structure-outline-windows-ssh-host.md

### R11 · DeepSeek workers used for bounded P1 pieces (P1, user, 2026-12-29)

- **Chose:** the user said "send a follow up the P1 Implement to use deepseek workers". The lead hands DeepSeek the tests (win32 real-PowerShell, pure, stub-spawner) after writing signatures; it keeps `tunnel.ts` dispatch and the stop script.
- **Over:** R7's "only if the task needs it".
- **Why:** user's choice. Lead reviews and commits every piece; DeepSeek sees only named files.
- **Touches:** run.md Roles (updated); P1 lead steered mid-turn.

### R12 · Review Lead is Opus 5.5 high, and Haiku workers explore first (P1 review, user, 2026-12-29)

- **Chose:** the user said "ok go record that, but spawn many haikus to explore differnt areas before, so we dont waste too much context on that pwoerful model". Review Lead = Opus 5.5 (`claude-opus-5-5`, `effort: high`). Before reading code itself, it runs a Haiku 5.5 swarm (one per area, read-only, about 6) that returns `file:line` claims; Opus proves or drops the claims that decide a finding.
- **Over:** Opus 5.6 (not in this host's catalog), Sonnet 5.5 high (the builder's model).
- **Why:** strongest available model, not the builder's; the swarm keeps its context small.
- **Scope (assumed):** applies to every review round of this run, not only P1 round 1.
- **Touches:** run.md Roles (updated), lead-rules.md Helpers (updated).

### R13 · Artifacts committed and the branch pushed (P1, user, 2026-12-29)

- **Chose:** the user said "commit the artifact and push the changes, and get the latest main version of t3code into ours branch". Artifacts go in their own commit (force-added past `.git/info/exclude`, which stays as is since other worktrees share it). Upstream `pingdotgg/t3code` main is merged into the branch, and the branch is pushed to `origin` (the fork).
- **Over:** keeping artifacts local only.
- **Why:** so the run can resume from another machine or thread after the devbox try. AGENTS.md says not to commit agent scratch files; the artifact commit must be dropped before any upstream PR.
- **Touches:** run.md Agreements Shipping (updated), handoff.md (new).

### R14 · The P1 try moved into `phase.md` (P1, user "go", 2026-12-29)

- **Chose:** the try's setup and steps live in `phase-1/phase.md` under "How to try"; `phase-1/try.md` is removed.
- **Over:** a separate `try.md`, which no skill file names.
- **Why:** `verify.md` `[you]` checks and the phase's live rows already cover the try; only the steps needed a durable place. Written after the build, since the exact command was known only then; Expected rows are unchanged.
- **Touches:** phase-1/phase.md (updated), run.md and handoff.md links (updated), retro entry 7 (fix rewritten).

### R15 · This run moved to the new task layout (paused, user, 2026-12-29)

- **Chose:** the user said "go if that cheap task to do, dont read the content for those all fiels". Research moved to `research/` (slices in `research/slices/`); phase 1 moved to `phases/p1-connect-stop/`, with `implement.md` renamed `build.md` and worker reports in `raw/`. Moved with `git mv`; links rewritten by script, without reading the files.
- **Over:** keeping the layout the run started with.
- **Why:** retro entries 7 and 8, now in `artifacts.md`, allow a move while nothing runs.
- **Touches:** run.md, handoff.md, research/03 and phase.md links (updated). Left as written: `decisions.md` and `retro.md` (history), `raw/` worker reports, and one link in `research/slices/slice-D.md` that was already broken.

### R16 · Telemetry is hardcoded off on Windows SSH servers (P1, user "ok go", 2026-12-30)

- **Chose:** `Start-T3Server` in `packages/ssh/src/windowsRemote.ts` sets `T3CODE_TELEMETRY_ENABLED=false` and `T3CODE_OTEL_SDK_DISABLED=true` in the command that starts the remote `t3.exe`.
- **Over:** forwarding the desktop's own values to the remote (cleaner, about 30 to 40 lines across the desktop target, tunnel input and script builder), or setting machine-level variables on the VM by hand (unverified: the server is started through WMI).
- **Why:** a headless `t3 serve` defaults to the Minimal tier and reports to `ingest.t3.codes`, and the work policy is no telemetry. The user wanted it off on the VM now.
- **Consequence:** nobody can turn telemetry on for a Windows SSH server from the app. This is a policy, not a fix, so it must not go into an upstream PR; replace it with forwarding or drop it first. Linux and macOS remotes are not covered.
- **Touches:** `packages/ssh/src/windowsRemote.ts` (one line and a comment).
