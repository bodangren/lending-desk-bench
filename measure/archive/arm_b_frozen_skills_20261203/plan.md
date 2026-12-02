# Frozen arm-B skill folders in the harness

Purpose: the live `measure` and `build-graph` folders in `~/.agents/skills` change often and differ from the pins in `harness/skill-pins.json`. Every arm-B run then stops at the pin check. The fix vendors the five pinned folders into `harness/skills-arm-b/` and makes that folder the default `BENCH_SKILL_ROOT`. It also closes F5 (one list of the five ids) and F6 (check the mounted snapshot copy). Source: `tech-debt.md` entry 2026-12-03. No Go spend and no bench runs. Proof is a dry preflight, not a model run.

## Phase 1

- [x] 1.1 Red: meta tests for the default skill root, the vendored folders against the pins, one id list, and the snapshot check. 6948db1
  - Result: the new cases fail for the expected reasons and the GUARD case passes. Log: `measure/runs/arm_b_frozen_skills_20261203/mid-red-6948db1.log`. Command: `cd harness && BENCH_META=1 npx vitest run tests/meta/arm-b-frozen-skills.test.ts --maxWorkers=1`.
- [x] 1.2 Green: vendor the five folders at their pinned content, default `BENCH_SKILL_ROOT` in `run.sh`, one exported id list (F5), the snapshot check (F6), a dry preflight that passes the pin check, and the full meta suite. 2c5e4ac
  - Result: implementation commit `2c5e4ac`; the five skill folders match `harness/skill-pins.json`.
  - Result: `green-part1.log` — targeted Red command passed, 1 file and 10 tests; `green-part1b.log` — pin tests passed, 1 file and 24 tests.
  - Result: `green-part2.log` and `green-part3.log` — both gates passed, 44 files and 527 tests each.
  - Result: `dry-preflight.log` records `exit=0` with `HOME` unset.
  - Result: `next-best-practices` remains ignored and uncommitted because its source has no licence. Restore it from a run snapshot or the restored folder noted in `tech-debt.md` (2026-09-22).

## Phase 2

- [x] 2.1 Review A: one review pass on the Green HEAD, with one fix round at most. 2cfda04
  - Fix round 1: Review A F1-F4 (review-a-a60c085.json); Red 96b527b.
  - Green fix round 1: f789713; F1 `.env.local` skill-root line removed (local file, not in git); F3 `dry-preflight-r2.log`; F4 fixed; logs `green-r2-part1.log`, `green-r2-part1b.log`, `green-r2-part2.log`, and `green-r2-part3.log`.
  - Result: Review A fail on a60c085 (F1 Blocker: .env.local set the live skill root), fix round 1, Review A pass on 2cfda04 (review-a-a60c085.json, review-a-2cfda04.json). Dry preflight through env.sh: dry-preflight-r2.log.
- [x] 2.2 Close the three 2026-12-03 tech-debt lines with the commits, archive the card, and push main. 2c5e4ac f789713
  - Result: tech-debt.md entry 2026-12-03 closed; card archived 2026-12-03.
