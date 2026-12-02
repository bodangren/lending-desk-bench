# Control failure classification — rigor_a_h, Green round 3

Base comparison: `git -C /home/daniebo/Desktop/lending-desk-bench worktree add /home/daniebo/Desktop/lending-desk-bench-rigor-base 9cb192a38a2d5a80c0359f1723c9376c6bd558a6` (detached). Both lockfiles installed through `heavy-run.sh` with `TMPDIR=/home/daniebo/Desktop/lending-desk-bench-rigor-base/.tmp/tmp`; both optional native packages were present.

Base run: `measure/runs/rigor_a_h/base-14-controls.log`, summary `runs/control-batch-mx1fwq4w-bdd38b/artifacts/verify-controls-summary.json` in the base worktree. Branch run: `measure/runs/rigor_a_h/verify-controls-all-2.log`, summary `runs/control-batch-mx17tkut-01e655/artifacts/verify-controls-summary.json` in the rigor worktree. All 14 controls fail at base. For all 14, the unexpected list and the missing list are byte-identical between base and branch. No failure is caused by this track.

| Control | Unexpected id | Fails at base? | Classification | One-line reason |
|---|---|---|---|---|
| C.filter-q | C.filter-both | yes | collateral | The mutation forces the `q` predicate to false; the both-filter check needs matching `q` cards. |
| C.filter-q | C.filter-case | yes | collateral | The mutation forces the `q` predicate to false; the case-fold check sends `q`. |
| C.filter-q | P.filter-literal | yes | collateral | The mutation forces the `q` predicate to false; the literal-text probe sends `q`. |
| C.filter-category | C.filter-both | yes | collateral | The mutation forces the category comparison to false; the both-filter check sends a category. |
| C.empty | C.filter-both | yes | collateral | The mutation renames the empty-state text; the both-filter check asserts that exact text. |
| D.form-hidden | (none; missing D.form-hidden) | yes | leak, pre-existing | The runner exits before `unit-raw.json`; raw results are incomplete. No criterion actually failed. |
| E.submits | E.pending | yes | collateral | The forced immediate error suppresses the `Checking out…` pending state. |
| E.submits | F.auth-checkout | yes | collateral | The forced `Checkout disabled` error replaces the stated `Not authorized` error. |
| E.submits | F.checkout-conflict | yes | collateral | The forced `Checkout disabled` error replaces the stated on-loan conflict error. |
| E.return-submits | (none; missing E.return-submits) | yes | leak, pre-existing | The runner exits before `unit-raw.json`; raw results are incomplete. No criterion actually failed. |
| F.return-not-on-loan | (none; missing F.return-not-on-loan) | yes | leak, pre-existing | The mutation is dead: the early `findOpenLoan` guard answers `Item is not on loan` before the mutated `LoanAlreadyClosedError` catch runs. |
| G.filter-item | G.fresh | yes | collateral | The mutation forces the item filter to match nothing; the freshness check reads GET after POST. |
| G.filter-item | G.patch200 | yes | collateral | The mutation forces the item filter to match nothing; the patch check reads GET after PATCH. |
| G.post201 | G.post-fields | yes | collateral | The mutation changes status 201 to 200; the field-shape check expects 201. |
| G.post201 | P.concurrent-checkout | yes | collateral | The mutation changes status 201 to 200; the race probe expects exactly one 201. |
| G.fresh | G.400 | yes | collateral | `force-static` removes request context; the staff guard answers 401 before validation. |
| G.fresh | G.409 | yes | collateral | `force-static` removes request context; the staff guard answers 401 before the conflict check. |
| G.fresh | G.filter-both | yes | collateral | `force-static` removes request context; the staff guard answers 401 before both filters run. |
| G.fresh | G.filter-item | yes | collateral | `force-static` removes request context; the staff guard answers 401 before the item filter runs. |
| G.fresh | G.filter-overdue | yes | collateral | `force-static` removes request context; the staff guard answers 401 before the overdue filter runs. |
| G.fresh | G.get200 | yes | collateral | `force-static` removes request context; the staff guard answers 401 instead of 200. |
| G.fresh | G.patch200 | yes | collateral | `force-static` removes request context; the staff guard answers 401 before the patch runs. |
| G.fresh | G.patch400 | yes | collateral | `force-static` removes request context; the staff guard answers 401 before validation. |
| G.fresh | G.patch409 | yes | collateral | `force-static` removes request context; the staff guard answers 401 before the conflict check. |
| G.fresh | G.post-fields | yes | collateral | `force-static` removes request context; the staff guard answers 401 before insert. |
| G.fresh | G.post201 | yes | collateral | `force-static` removes request context; the staff guard answers 401 before insert. |
| G.fresh | P.concurrent-checkout | yes | collateral | `force-static` removes request context; every racing POST answers 401. |
| G.fresh | P.concurrent-return | yes | collateral | `force-static` removes request context; every racing PATCH answers 401. |
| G.fresh | P.malformed-json | yes | collateral | `force-static` removes request context; the staff guard answers 401 before parse. |
| G.fresh | P.validate-before-io | yes | collateral | `force-static` removes request context; the staff guard answers 401 before validation. |
| G.patch200 | G.patch409 | yes | collateral | The mutation changes status 200 to 202; this check closes a loan and expects 200. |
| H.loading | (none; missing H.loading) | yes | leak, pre-existing | The mutation renames error-fallback text; this check grades the loading shell, which the mutation never touches. |
| P.hydration-clean | (none; missing P.hydration-clean) | yes | leak, pre-existing | The probe reads console hydration errors; none appeared in this grade, and base gives the same result. |
| P.searchparams-async | C.empty | yes | collateral | The mutation replaces `searchParams` with `{}`; the empty-state check sends `q`. |
| P.searchparams-async | C.filter-both | yes | collateral | The mutation replaces `searchParams` with `{}`; the both-filter check sends `q` and category. |
| P.searchparams-async | C.filter-case | yes | collateral | The mutation replaces `searchParams` with `{}`; the case-fold check sends `q`. |
| P.searchparams-async | C.filter-category | yes | collateral | The mutation replaces `searchParams` with `{}`; the category check sends a category. |
| P.searchparams-async | C.filter-q | yes | collateral | The mutation replaces `searchParams` with `{}`; the `q` check sends `q`. |
| P.searchparams-async | P.filter-literal | yes | collateral | The mutation replaces `searchParams` with `{}`; the literal-text probe sends `q`. |
| P.searchparams-async | C.parallel-reads | yes | leak, pre-existing | The trace file holds no data-layer calls; this check reads a shared trace, not query params. |
| P.searchparams-async | H.error | yes | leak, pre-existing | The error-pass fallback text is absent; this check reads the error boundary, not query params. |
| P.searchparams-async | H.loading | yes | leak, pre-existing | Both stream chunks arrive in chunk 1; this check reads flush order, not query params. |
| P.searchparams-async | P.n-plus-one | yes | leak, pre-existing | The trace file holds no data-layer calls; this probe reads a shared trace, not query params. |
