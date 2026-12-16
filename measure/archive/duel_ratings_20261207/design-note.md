# Ratings design note — Part C

Status: design only. C2 waits for counted duel results.
Part C date: 2026-12-20. The Go month resets on 2026-12-18, and two routine days must publish first.

## 1. The source

The fit reads `~/Desktop/advantage-pr/measure/reports/duel-results.json`, read only. The schema is `duel-results/1`.
The fit uses only results with `counted: true`. The duel tool sets `counted` true only for outcome `a`, `b` or `tie` with both sides bound and pure. A side that is not bound, not pure, open or void gives `counted: false` with a reason. The fit ignores every other result.

Fact for today: the file holds 0 results. `generated_at` is `2026-12-07T18:27:39.611182+07:00`, and `revision` is 0. So C2 has no data yet. C2 runs when counted results exist. The PM duel tooling produces them.

## 2. The fit

The rating is a Bradley-Terry fit. The chance that entry i beats entry j is `1 / (1 + exp(-(r_i - r_j)))`.
One entry is one model at one effort in one role type. The entry key is `model.key`, `effort` and `role_type`. The duel tool writes `role_type` as `build` for a coder role and `review` for a review role.
The fit is a maximum-likelihood fit with a weak prior. The prior is the start value of section 5.

## 3. The tie rule

A duel with equal verdicts is a tie. Two passes are a tie, and two fails are a tie. A tie adds half a win to each side.

## 4. The rolling window

The window holds the last 90 days of duels, counted back from the export date.
Why 90 days: the duel tool keeps the handoff file at 90 days, so the fit reads the same window.
`window.from` is the export date minus 90 days. `window.to` is the export date. An older duel leaves the fit.

## 5. The start value

A new model starts at its batch score. One fixed map turns the batch score into the rating scale: the score minus the role mean, divided by the role spread.
The start value is a prior worth 4 pseudo-duels against an average opponent. Duels move the rating away from the start value.

Amendment, decision of the orchestrator 2026-12-16: the prior is centred on each entry's own start value. It is worth 4 pseudo-duels: 2 wins and 2 losses against an opponent at the start value.

## 6. The interval

The interval is 95 percent, from 200 bootstrap resamples of the window's duels. A fixed seed from the export date makes the same input give the same file.
`low` is the 2.5 percent bound and `high` is the 97.5 percent bound.

Amendment, decision of the orchestrator 2026-12-16: the entry point is `python3 harness/duel_ratings.py publish`. It writes the keys `ratings` and `ratings_window`. Each entry holds a cost block (`accepted`, `tokens_in`, `tokens_out`). The block is the input for the cost order of ra-quota pick. The weekly table for Daniel is dropped (PM 2026-12-16 21:00).

## 7. A free offer

A duel with a free offer on side b has `b.free` true. The fit tags that duel with the class `free`.
The fit holds the free class apart from the paid class of the same route. Free duels never add to the paid entry of the route. The free class is fitted but not published. `ratings` holds the paid entries only. A later paid offer of the same route starts its paid entry from zero.

## 8. The smallest count

Smallest duel count: 12

A model gets a published rating after 12 counted duels in the window and 3 different opponents. Below that count the entry is not published, and the row stays unrated.

## 9. The output

The output is the `ratings` key of `docs/assets/data/evidence.json`. The key is empty today. One entry holds `model.key`, `effort`, `role_type`, `rating`, `low`, `high`, `duels`, and `window` with `from` and `to`.
`rating` is the fitted value on the Bradley-Terry scale. `duels` is the number of counted duels in the entry.

## 10. What the rating means

The rating rates output quality only. It uses no cost, no subscription and no token spend. The cost block of an entry carries the token counts for the cost order of ra-quota pick.

## 11. The company-facing rule

A rating is published only above the minimum count. Nothing in this note or a later output volunteers a weakness. A count, a limit or a "not yet" appears only in answer to a direct question. No text adds a caveat that weakens the sale.
