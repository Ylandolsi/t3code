# Handoff: resume at P1 review round 1, after the devbox try

> **Next driver:** read this page, then `run.md`, then `C:/Users/USER/.claude/skills/work-mode/references/orchestration.md`. Start with `work-mode <worktree>/.agents/artifacts/windows-ssh-host`.

## Where the run stands

```text
 Q ✓ ─► R ✓ ─► P0 ✓ ─► P1 built ✓ ─► YOU TRY ◄ now ─► P1 review r1 ─► fix ─► verify ─► P2 ─► try ─► P3
```

- **Branch:** `t3/review-discussion-63380-closed-issue`, pushed to `origin` (fork `Ylandolsi/t3code`).
- **Commits on top of upstream:**
  - `67a5ecce75` P1 code: `packages/ssh` only, about 533 production lines.
  - `714e2cc78d` merge of upstream `pingdotgg/t3code` main `35317d5ce5`, with no conflicts and no `packages/ssh` changes upstream.
  - one commit with this task folder (R13). Drop it before any upstream PR.
- **Tests on the merged tree (this PC):**
  - `windowsRemote*.test.ts`: 62 passed.
  - `tunnel.test.ts`: 28 passed, 16 failed, 14 skipped. The 16 failures are existing "SSH launch during desktop update" tests that fail with `spawnSync /bin/sh ENOENT` on Windows. They fail the same way before the merge.
- **Review scope for round 1:** `85a41121fd..67a5ecce75`, which is the P1 commit alone. The merge brings no SSH changes. When the review starts, re-check this with `git diff 67a5ecce75 HEAD -- packages/ssh`, which should be empty apart from later fixes.

## What the user does first

- **The devbox try:** follow [How to try](phases/p1-connect-stop/phase.md#how-to-try) and report what happened at each step. The next driver records the result in `phases/p1-connect-stop/phase.md`, Result column, live rows.
- **If the try fails:** classify it first.
  - **O2:** CIM is blocked (`Win32_Process.Create returned N`).
  - **O1:** a version or runtime download failure. The dev build may not report 0.1.18.
  - **Something else.**

  Then send the findings to a P1 fix lead together with the review findings.

## Next actions for the driver

1. Record the try's result, and say what was learned and whether the phase order still holds.
2. Launch review round 1 (R12):
   - target `claudeAgent` / `claude-opus-5-5`, `effort: high`, `isolation: shared`;
   - request line: `Read <SKILLBASE>/steps/review.md and follow it. Follow Shared rules and section "review" only. Scope: 85a41121fd..67a5ecce75.`, plus `Sub-agents are allowed.`;
   - the Haiku swarm explores first (lead-rules Helpers).

   The report goes to `phases/p1-connect-stop/review-1.md`.

3. Loop per `orchestration.md`. P0/P1 findings go to a fresh P1 Implementer Lead, since the old one cannot be resumed after a restart. It starts from the commits and `phases/p1-connect-stop/`. Runtime fixes get a narrow round 2. P2 findings go to one DeepSeek batch.
4. Run the Checker (`closing-check.md`), then fill in `phase.md` Checked, then start P2. It's outlined in one line under the outline's "After the Try", plus the gap "stop after an app restart without a launch first".

## Carry-overs

- **Models:**
  - Driver: Opus 5.5.
  - Implementer Lead: Sonnet 5.5 high.
  - Review Lead: Opus 5.5 high, with a Haiku swarm first.
  - Cheap Worker: Haiku 5.5.
  - Implementer Worker: DeepSeek V4.1 Flash (`opencode-go/deepseek-v4.1-flash`).
  - Opus 5.6 is not in this host's catalog.
- **Upstream:** `CONTRIBUTING.md` auto-closes platform-support PRs unless a maintainer requests them (R9). No PR until then. The user may ask for a draft comment for discussion #63380, which is an authority action: show the exact text first.
- **Live runs:** only the user touches the devbox.
- **Open retro entries:** 2, 3, 4 and 5 in [retro.md](retro.md).
