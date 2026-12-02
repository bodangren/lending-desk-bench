# Daily publish allow-list for bugfix data and model pages

Purpose: the daily publish allow-list (`PUBLISH_ALLOW` in `harness/cron-daily.sh`) omits `docs/assets/data/bugfix.json` and the model pages `docs/models/<id>.html`. The daily job already builds both (`cron-daily.sh` runs `export-site-data.py` and `generate-model-pages.py`). A new board model then has a live 404 model page and stale bugfix data until a hand commit. The fix adds both paths to the allow-list and to the `INGEST_ALLOW` handling, with a test. Source: `tech-debt.md` entry 2026-12-02 go_cost_selfcheck. No Go spend and no bench model runs. Proof is a dry publish with no push.

## Phase 1

- [~] 1.1 Red: meta tests that a new board model gets its model page and the bugfix data in the publish set, and that other paths stay outside the allow-list.
- [ ] 1.2 Green: the allow-list and the publish path set in `cron-daily.sh`, a dry publish with no push, and the full meta suite.

## Phase 2

- [ ] 2.1 Review A: one review pass on the Green HEAD, with one fix round at most.
- [ ] 2.2 Close the 2026-12-02 tech-debt line with the commits, archive the card, and push main.
