# Preflight pin check for the five arm-B skill folders

Purpose: `run.sh` checks only that each arm-B `SKILL.md` exists (`harness/run.sh:510-511` and `:991-992`). A deleted or drifted skill folder fails late or silently changes arm B. The fix compares each of the five folders (measure, next-best-practices, vercel-react-best-practices, vercel-composition-patterns, build-graph) to a pinned per-skill sha256 before any run, with the tree hash over the five. It fails closed with a message that names the folder. Source: `tech-debt.md` entry 2026-09-22. No Go spend and no bench runs.

## Phase 1

- [x] 1.1 Red: meta tests that a drifted skill folder and a missing skill folder each stop the run before any agent or grade step, with a message that names the folder; a matching set passes the check. d8c153b
  - Result: 8 expected Red failures and 2 GUARD passes; log measure/runs/preflight_skill_pins_20261202/mid-red-d8c153b.log. RED_TEST_COMMAND: `cd harness && BENCH_META=1 npx vitest run tests/meta/skill-pins.test.ts --maxWorkers=1`.
- [x] 1.2 Green: the pin table and the preflight check in `run.sh` (or its preflight), using the same folder hash as the provenance (`run.sh` `hashTree`); pins equal the newest arm-B provenance; full meta suite passes. 6c047f2
  - Result: targeted Red command passed; gate logs measure/runs/preflight_skill_pins_20261202/green-part1.log, green-part2.log, and green-part3.log.
  - Result: pins match newest arm-B provenance `runs/b-longcat-2-5-2026w49-r3/artifacts/provenance.json`; `next-best-practices` remains equal to the 2026-09 tech-debt pin.
  - Result: live-folder differences: `measure` and `build-graph`; see Green role log for hashes.
- [x] 1.3 Review A: one review pass on the Green HEAD. df7a952
  - Result: Review A pass on 611e193 with F1-F6 (review-a-611e193.json); remediation round 1; Review A pass on df7a952 with 0 findings (review-a-df7a952.json). F5 and F6 moved to tech-debt.md.
  - Remediation round 1: Review A findings F1-F4 (review-a-611e193.json); Red 415d970; F5 and F6 go to tech-debt.md at close.
  - Green round 1: 45b20bf; F1 and F4 fixed; F2 not a defect (Red log mid-red-415d970.log); logs green-r2-part1..3.log.
- [x] 1.4 Close the tech-debt entry with the commit, and archive the card. 6c047f2 45b20bf
  - Result: tech-debt.md entry 2026-09-22 closed; follow-ups F5, F6, and the live-folder drift recorded in entry 2026-12-03; card archived 2026-12-03.
