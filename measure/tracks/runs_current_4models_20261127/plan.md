# Implementation plan — runs_current_4models_20261127

PM decision 2026-11-27: light lane.

PM decision 2026-12-18: the track is parked on Kimi capacity and the Go month limit. The PM runs the reset check and releases the runs.
PM decision 2026-12-18 15:35: released from the Kimi capacity wait; funding rank 4; the Go monthly stop remains (resume r-20261218-33).

## Phase 1: Current Lending, Bugfix, and Change runs

Evidence check 2026-12-18 (orchestrator): checked at 2026-12-18 15:4x ICT; no inference, spend or credential change ran.
- Release: the PM released the track from the Kimi capacity wait at 15:35. Funding rank 4. The Go monthly stop remains. Resume r-20261218-33 covers the Go wait.
- Work list (`harness/plan-work.ts --all`, read-only, at HEAD f2a00e4): for each of deepseek-v4.1-flash, gpt-6-luna, minimax-m3.1-flash and claude-haiku-5-5, arms a and b: build is "failing" with 1 trusted run of 3 (needs 2 more per arm); bugfix is "failing" with 0 trusted of 1 (needs 1 per arm); change is "new" with 0 runs (needs 1 per arm). So all four tasks still need current runs on all three suites.
- Published evidence (`docs/assets/data/evidence.json`): each of the four models has one counted build row (2026-10-24, opencode-go route) and no bugfix or change row.
- 1.1 and 1.2: `opencode-go/deepseek-v4.1-flash` and `opencode-go/gpt-6-luna` are in `harness/go-pricing.json` with batch true, in the model API list (`harness/model-api-refs.py`), and in `reports/go-served-2026w51.txt`. No code change is needed. ra-quota at 14:43 showed opencode-go monthly 100 %, reset `2026-12-18T20:16:59+07:00`.
- 1.3: the plan route `minimax-cn-coding-plan/MiniMax-M3.1-Flash` is in the model API list and its quota showed GO. The harness refuses it: `harness/run.sh:30-35` accepts only `opencode-go`, `local` and the Ark `glm-5.3-flash` route ("unsupported agent provider: minimax-cn-coding-plan (only opencode-go runs agents)"); `run.sh:943-957` stages a credential only for Ark, else the Console credential; `run.sh:349-352` records only the `opencode` and `volcengine-agent-plan` integrations; `harness/batch.sh:167-189` accepts a pinned model only as an Ark ref or a `go-pricing.json` key. The plan reference `run.sh:903-922` is stale; the current lines are 943-957. No provider substitution (PM 2026-12-18).
- 1.4: `run.sh:30-35` refuses `claude-agent`. The model API and `go-served-2026w51.txt` list `opencode/claude-haiku-5-5` but not `opencode-go/claude-haiku-5-5`. The model API lists `claude-agent/haiku`. Stale plan references: `run.sh:392` is now 349-352; `run.sh:1176-1183` (Go preflight) is now 1270-1276; `run.sh:993-994` now holds the Arm B skill pin check, so the Claude Code path location must be found again.
- No inference, spend or credential change ran in this check.

Next eligible task: 1.1. Prerequisite: ra-quota status shows GO for opencode-go after 2026-12-18T20:16:59+07:00 (resume r-20261218-33). Run build x2, bugfix x1 and change x1 on arms a and b.

- [ ] 1.1 Add a current run for `deepseek-v4.1-flash` on Lending, Bugfix, and Change.
  Runs when `ra-quota` shows GO for `opencode-go`: `2026-12-18T20:16:59+07:00`.

- [ ] 1.2 Add a current run for `gpt-6-luna` on Lending, Bugfix, and Change.
  Runs when `ra-quota` shows GO for `opencode-go`: `2026-12-18T20:16:59+07:00`.
  Prerequisite: the same opencode-go GO; no code change.

- [ ] 1.3 Add a current run for `minimax-m3.1-flash` on Lending, Bugfix, and Change.
  Runs when `ra-quota` shows GO for `opencode-go`: `2026-12-18T20:16:59+07:00`.
  Plan route `minimax-cn-coding-plan/MiniMax-M3.1-Flash` requires provider support in `harness/run.sh` and `minimax-cn-coding-plan` credential staging. The agent-provider guard accepts `opencode-go` and `local`; the credential stage exports the OpenCode Console connection. Evidence: `harness/run.sh:28-30,903-922` and `harness/model-guide/provider-credential.sh`.
  Prerequisite: a code change for the minimax-cn-coding-plan route in run.sh (guard, credential stage, integration record) and batch.sh (pin path), with Red and Green; then minimax-cn-coding-plan quota GO.

- [ ] 1.4 Add a current run for `claude-haiku-5-5` on Lending, Bugfix, and Change after backlog delivers.
  PM decision 2026-11-27: the Claude plan has no spend gate.
  Exact provider refusal: `unsupported agent provider: claude-agent (only opencode-go runs agents)`.
  Exact OpenCode Go preflight refusal: `executor preflight failed: the model API does not list opencode-go/claude-haiku-5-5`.
  The live API lists `opencode/claude-haiku-5-5` with nonzero rates. The Claude plan quota is GO.
  The week-43 runs used `opencode-go/claude-haiku-5-5` with the `opencode` OAuth integration.
  Required change: add a `claude-agent` provider branch in `harness/run.sh`.
  - Allow `claude-agent` at `harness/run.sh:28-30`.
  - Seed and scan with `harness/model-guide/provider-credential.sh` at `harness/run.sh:905-924`.
  - Record the `claude-agent` credential integration at `harness/run.sh:392`.
  - Permit the Claude Code provider path at `harness/run.sh:993-994`.
  - Skip the Console window check for `claude-agent` at `harness/run.sh:1176-1183`.
  - Enforce the Claude plan quota in the batch preflight.
  - Add the pinned route and provider-specific preflight at `harness/batch.sh:157-170,353-392`.
  Prerequisite: the claude-agent branch (backlog); the line references above are refreshed.
