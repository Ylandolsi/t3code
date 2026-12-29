# Retro notes: Windows SSH hosts

(No earlier work-mode run found for this project; no open entries carried over.)

## 1. The flow, models and phases were shown in chat for four turns with no `run.md` (2026-12-29, user question)

- **What happened:** The driver showed the draft flow, Agreements and phases in chat. The user asked "i think we need to have run.md and our artifact isn't?". Only then were the task directory, request, run, decisions, lead-rules and retro written.
- **What led to it:**
  1. **The driver's own order.** SKILL.md "Draft the flow" says to write the flow into `run.md` labelled draft, and Start says to announce the `run.md` path. The driver printed the gate in chat first and wrote nothing.
  2. **Nothing makes it visible.** The start gate text lists what to print, but not "link the written `run.md`", so skipping the write looks the same as doing it.
- **Seen:** first time
- **Fix level:** visible. A gate message that must link a file fails visibly when there is none. Nothing stronger works, because the driver chooses when to write.
- **Proposed fix (applied upstream 2026-12-29, commit 193d263 in `rpi-flow`):** none needed. The start gate now says "The draft is already written to `run.md` and the message names its absolute path." It is a rule, not a visible check; if it comes back, move up a level.
- **Status:** held for one run

## 2. Preset steps were dropped without a record, and the driver did the research itself (2026-12-29, user correction)

- **What happened:** The preset for this task was `design` (questions → investigate → design → outline → phases). The driver proposed a trimmed flow and read the issue, the PR, its inline review comments and `packages/ssh` itself. The user then asked for an investigate phase "led by Sonnet 5.5 low and a bunch of haikus".
- **What led to it:**
  1. **A skipped step with no record.** SKILL.md says every step of the preset is in the Flow, or the reason it is skipped goes in `decisions.md`. The driver skipped `questions` and `investigate` with no entry.
  2. **The user's first request read like a research task** ("check this ... and the reviews"), so the driver read everything inline. This is the work the investigate step assigns to a blind lead and a cheap swarm, so the driver's context filled with raw research.
- **Seen:** first time
- **Fix level:** visible. A skipped preset step is checkable when the draft is built.
- **Proposed fix (applied 2026-12-29 as four research tiers in `steps/investigate.md` plus a pointer in `SKILL.md`):** `work-mode/SKILL.md`, Draft the flow:
  ```diff
  -Start from the nearest preset, then compose this task's flow. Every step of that preset is in the Flow, or you record why it is skipped in `decisions.md`.
  +Start from the nearest preset, then compose this task's flow. Every step of that preset is in the Flow, or you record why it is skipped in `decisions.md`, before the start gate. A user's first request that asks to "check" sources is research: put it in `questions` and `investigate`, and read the sources only for the one-line facts a gate needs.
  ```
- **Status:** open

## 3. Provisional phases were presented as the plan before any outline existed (2026-12-29, user question)

- **What happened:** The draft showed P1 Launch and pair, P2 Lifecycle and P3 Errors and docs, with lanes (full or light), models and live-test points. The user asked "did you split phases already?". They had not been decided: the split was a guess from PR 44019.
- **What led to it:**
  1. **The template has no "provisional" marker.** SKILL.md says only an `NN-structure-outline-*.md` is an outline, but the `Flow` table in `templates/run/run.md` takes phases and lanes as if settled.
  2. **The driver's own wording** called them "the phases" and set lanes before the evidence existed. This is a guess; the driver did not check how the template reads.
- **Seen:** first time
- **Fix level:** visible: a marker in the table.
- **Proposed fix (applied 2026-12-29, comment placed above the Flow table):** `work-mode/templates/run/run.md`:
  ```diff
  -| Phase | What it gives | Lane | Lead | State |
  +| Phase | What it gives | Lane | Lead | State |
  +<!-- Before an outline exists, mark every phase after the design step "provisional" and leave Lane as "–". -->
  ```
- **Status:** open

## 4. Models were first asked after the flow was drafted (2026-12-29, user correction)

- **What happened:** The start gate listed the flow and phases but not models. The user said "dont start yet, we need to align on models, phases". The user then added a DeepSeek implement worker, a Haiku swarm for Q, a no-gate-after-Q preference and an investigate lead. These are the user's stated preferences and are recorded in Agreements and as R5–R8. They are not mistakes.
- **What led to it:**
  1. **The driver's start gate** did not ask for models and helpers, though SKILL.md says to propose the last run's Agreements and ask only what should change. There was no previous run in this project, so there was nothing to propose from.
- **Seen:** first time
- **Fix level:** none yet. This is a preference the user stated. If it comes back, add "models and helpers" to the five points of the start gate.
- **Proposed fix:** none.
- **Status:** open

## 5. The outline was written without reading `slicing.md` (2026-12-29, user question)

- **What happened:** The driver wrote the P0 outline without reading `references/slicing.md`, though `steps/outline.md` §4 says to read it. The user asked "what about the slicing/shippings? did we take into consideration or not yet?". Shipping was covered by R3 (no `pr` step, so `shipping.md` was not required), but slicing was not checked.
- **What led to it:**
  1. **Two read lists disagree.** SKILL.md "Draft the flow" requires `slicing.md` only when the flow has a `pr` step, and this flow has none (R3). `steps/outline.md` requires it for every outline. The driver followed the SKILL.md table and missed the step file.
  2. **The driver ran P0 itself**, so no brief carried the step's request line, and the step file was skimmed for its template, not its reads.
- **Seen:** first time
- **Fix level:** visible. The read table in SKILL.md can name it.
- **Proposed fix:** `work-mode/SKILL.md`, Draft the flow, required reads:
  ```diff
  -| The flow has a `pr` step | `{SKILLBASE}/references/slicing.md` and `{SKILLBASE}/references/shipping.md` |
  +| The flow has an `outline` step | `{SKILLBASE}/references/slicing.md` |
  +| The flow has a `pr` step | `{SKILLBASE}/references/shipping.md` |
  ```
- **Status:** open

## 6. The agreed Review Lead model was missing from the host, and that was found only at review time (2026-12-29, found by the driver)

- **What happened:** The start gate agreed Opus 5.6 as Review Lead. When P1 finished, the host catalog had no Opus 5.6, so the review could not launch, and the run stopped to ask the user. `run.md` had also listed the driver as Sonnet 5.5 while the thread ran Opus 5.5; the driver fixed that row on resume.
- **What led to it:**
  1. **The lookup comes at first launch.** `references/harnesses/t3-code.md`, Launch: "Before the first launch on a model, search its exact id". For a Review Lead that is after the build, hours later.
  2. **The fact check covers only briefs and handoffs.** `SKILL.md` Start: "Every run that starts from a brief or a handoff: check its facts … (model ids …)". A run started from a task description skips it.
- **Seen:** first time (related to entry 4: there the models were asked late; here they were never checked)
- **Fix level:** visible. A Roles row without a confirmed exact id is checkable at the start gate. A script check in `check-run.py` would be stronger; it goes to the Backlog.
- **Proposed fix (not applied):** `work-mode/SKILL.md`, Start (step 0), after step 5:
  ```diff
   5. Write `NN-request-<desc>.md` from `{SKILLBASE}/templates/plan/request.md`: task, desired result and exact source pointers. Add verdicts there when a step has no document of its own.
  +6. Look up every model in **Roles and models**, the driver's own included, in the host catalog (one capabilities call each) and write its exact id and options in the row. A model not found is named at the start gate with a recommended replacement.
  ```
- **Status:** open

## 7. Upstream's contribution rules were read only after the design gate (2026-12-29, user question)

- **What happened:** R3 assumed "local branch, no PR". After the design gate the user said they plan to send it upstream. Only then did the driver read `CONTRIBUTING.md`, which auto-closes platform-support PRs unless a maintainer asks. Shipping was rewritten (R9). The request had said "even if the maintainers do not approve", so the conflict was visible from the start.
- **What led to it:**
  1. **Align does not ask where the work ships.** `SKILL.md` Align lists five points; the destination and its rules are not one of them.
  2. **The Shipping field has no slot for it.** `templates/run/run.md`, Agreements, Shipping lists stack base, draft, merge method and more, but not the destination repository or whether it accepts this kind of change.
- **Seen:** first time
- **Fix level:** visible. A required field in Shipping fails visibly when empty. Nothing stronger works, because reading a contribution policy needs judgement.
- **Proposed fix (not applied):** `work-mode/templates/run/run.md`, Agreements:
  ```diff
  -- **Shipping:** <stack base; draft, user approves | ready and merge on done; merge method; ready slots; title format; parent issue; polish; flag cleanup>
  +- **Shipping:** <destination repository, and whether its contribution rules accept this kind of change (quote the line); stack base; draft, user approves | ready and merge on done; merge method; ready slots; title format; parent issue; polish; flag cleanup>
  ```
- **Status:** open
