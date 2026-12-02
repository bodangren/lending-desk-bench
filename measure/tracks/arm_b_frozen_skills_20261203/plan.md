# Frozen arm-B skill folders in the harness

Purpose: the live `measure` and `build-graph` folders in `~/.agents/skills` change often and differ from the pins in `harness/skill-pins.json`. Every arm-B run then stops at the pin check. The fix vendors the five pinned folders into `harness/skills-arm-b/` and makes that folder the default `BENCH_SKILL_ROOT`. It also closes F5 (one list of the five ids) and F6 (check the mounted snapshot copy). Source: `tech-debt.md` entry 2026-12-03. No Go spend and no bench runs. Proof is a dry preflight, not a model run.

## Phase 1

- [~] 1.1 Red: meta tests for the default skill root, the vendored folders against the pins, one id list, and the snapshot check.
- [ ] 1.2 Green: vendor the five folders at their pinned content, default `BENCH_SKILL_ROOT` in `run.sh`, one exported id list (F5), the snapshot check (F6), a dry preflight that passes the pin check, and the full meta suite.

## Phase 2

- [ ] 2.1 Review A: one review pass on the Green HEAD, with one fix round at most.
- [ ] 2.2 Close the three 2026-12-03 tech-debt lines with the commits, archive the card, and push main.
