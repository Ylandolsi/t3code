---
type: work-run
flow: design (questions and investigate first; no devbox spike)
repos:
  - identifier: pingdotgg/t3code (fork Ylandolsi/t3code), branch fix/ssh-windows-host-launch
    sha: 85a41121fd0c3b5b970e7aae2846a20ec96409e6
---

# Windows hosts for SSH environments

> **Start gate passed (user: "go", 2026-12-29).**
> **Driver, after a context summary or a resume:** read this page and `C:/Users/USER/.claude/skills/work-mode/references/orchestration.md` before the next action.

**Goal:** a Windows OpenSSH host (PowerShell or `cmd.exe` default shell) works as a managed T3 SSH environment.
**Done when:** the user connects their work devbox, runs a thread on it, reconnects and stops it cleanly; Linux/macOS behaviour is unchanged.

[request](01-request-windows-ssh-host.md) · [rules for leads](lead-rules.md) · [decisions](decisions.md) · [retro](retro.md) · [telemetry off](telemetry-off.md) · [phone access](phone-access.md) · [key login](ssh-key-login.md) · [version drift](version-drift.md)

## Now

- **State:** P1 built (`67a5ecce75`); the first devbox try hit a stdin-EOF hang on Windows OpenSSH, fixed by length-framing the script (`604682ad63`); the user reports Add Environment now works. Fork `origin/main` merged (`f904229382`). Branch renamed to `fix/ssh-windows-host-launch`. See [handoff](handoff.md).
- **Built** yes · **verified** partly (focused tests and static checks pass; connect confirmed live; review, thread, reconnect and stop owed) · **used by a person** connect only
- **Next:** record the rest of the try (thread, reconnect, stop), then review round 1 with Opus 5.5 high after a Haiku swarm (R12), scope `85a41121fd..HEAD`. Resume: `work-mode C:/Users/USER/.t3/worktrees/t3code/t3-25fae022-f16490aa5c2050d3/.agents/artifacts/windows-ssh-host`
- **Hardcoded:** Windows SSH servers start with telemetry forced off, see [R16](decisions.md). Drop or replace it before any upstream PR.
- **Known:** 16 existing `tunnel.test.ts` tests fail on this PC with `spawnSync /bin/sh ENOENT` (before and after the merge); not this change.

## You do

**Now**

- The [first devbox try](phases/p1-connect-stop/phase.md#how-to-try), about 10 minutes; report each step's result.

**Later**

- After P2: a second try (reconnect, restart desktop, 2FA if your devbox needs it).
- Upstream (R9): on request, a draft comment for #63380; you approve the text.

## You may change

- Reuse #44019 code (R2), `cmd.exe` in scope (R4), the Haiku-first rule covering every review round (R12).
- P1 lead's four derived choices, listed in [implement.md](phases/p1-connect-stop/build.md).

## Flow

```text
 Q questions ─► R investigate ─► P0 design+outline ─► P1 connect+stop ─► YOU TRY ─► P2 reconnect ─► YOU TRY ─► P3 errors+docs
    done            done              done              ▶ running          devbox       (full)        devbox        (light)
```

Per full phase: implement ─► review (new reviewer) ─► fix ─► verify ─► commit.
Per light phase: implement ─► one review ─► live look ─► commit.

| Phase                         | What it gives                                                                                                                                                                                | Lane  | Lead                             | State                                                                                                                                                                       |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q Questions                   | neutral questions about current `packages/ssh` code, PR 44019 and its review comments (Explore Lead, knows the goal); a Haiku swarm first maps where the code, docs, tests and PR files live | –     | Sonnet 5.5 low + Haiku 5.5 swarm | done ([questions](research/02-research-questions-windows-ssh-host.md))                                                                                                      |
| R Investigate                 | answers with `file:line` evidence; blind lead sees only the questions                                                                                                                        | –     | Sonnet 5.5 low + 5 Haiku 5.5     | done ([research](research/03-research-ssh-remote-host.md); check `critical` passed: `tunnel.ts:772-803`, `1348-1378`, `1275`)                                               |
| P0 Design and outline         | design D1–D11 and a 3-phase outline                                                                                                                                                          | –     | Driver                           | done, approved R10 ([design](04-design-discussion-windows-ssh-host.md), [outline](05-structure-outline-windows-ssh-host.md))                                                |
| P1 Connect, thread, safe stop | Windows host connects, installs the runtime, runs a thread, disconnect stops only our server; **first try (demo)**                                                                           | full  | Sonnet 5.5                       | built `67a5ecce75`, transport fix `604682ad63`; connect works live, then review r1 ([phase](phases/p1-connect-stop/phase.md), [implement](phases/p1-connect-stop/build.md)) |
| P2 Reconnect, upgrade, 2FA    | replace on runner change, log tail on failure, mux hold for 2FA hosts, stop after an app restart without a launch first (host kind unknown); **second try**                                  | full  | Sonnet 5.5                       | todo                                                                                                                                                                        |
| P3 Errors and docs            | Git Bash/MSYS/Cygwin hosts get a clear error; `remote-access.md` names Windows                                                                                                               | light | Sonnet 5.5                       | todo                                                                                                                                                                        |

## Agreements

**Roles and models**

| Role                                                          | Model                                                                                            | Edits                                | Max at once  |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------ | ------------ |
| Driver                                                        | Opus 5.5 (`claude-opus-5-5`, this thread, effort medium)                                         | `run.md`, `decisions.md`, `retro.md` | 1            |
| Implementer Lead                                              | Sonnet 5.5 (`claude-sonnet-5-5`, `effort: high`)                                                 | production code, commits             | 1            |
| Implementer Worker (user: use it for bounded pieces, from P1) | DeepSeek V4.1 Flash 1214 (`opencode` / `opencode-go/deepseek-v4.1-flash`, `variant: t3:default`) | only the files the lead names        | lead decides |
| Review Lead                                                   | Opus 5.5 (`claude-opus-5-5`, `effort: high`), after a Haiku explore swarm (R12)                  | nothing                              | 1            |
| Explore Lead (Q, R)                                           | Sonnet 5.5 (`claudeAgent` / `claude-sonnet-5-5`, `effort: low`)                                  | `NN-research-*` files only           | 1            |
| Cheap Worker (explore swarm, Q locate and R research)         | Haiku 5.5 (`claude-haiku-5-5`), read-only, one per angle, about 6 at most                        | nothing                              | lead decides |

- **Loop:** build → new reviewer → same lead fixes. Full review on P1 and P2, one light review on P3 (proposed).
- **Gates:** no gate after Q; research check `critical`; gate after P0 (you read the design and the outline, then approve); user try after P1 (P2 waits) and after P2.
- **Live runs:** only the user touches the devbox, or approves exact commands first.
- **Shipping:** commit per phase on this branch; push to `origin` (fork) on request; artifacts in their own commit, dropped before any upstream PR (R13). Each phase sliced to become one stacked upstream PR (≤ ~600 production lines; P1 may split 1.1/1.2). A `pr` step is added only after a maintainer requests the PR (R9).
- **Out of scope:** Linux/macOS changes, Git Bash/MSYS/Cygwin default shell, Windows service install, old Windows.
