# Ratings design note — Part C

Status: design only. Part C starts on 2026-12-20, and the `ratings` key stays empty until then.

## 1. The fit

The rating is a Bradley-Terry fit. One fit covers each role type: maker, review, and so on. A fit reads every counted duel result of its role type in the window.
The chance that model i beats model j is `1 / (1 + exp(-(r_i - r_j)))`.
A model with a different effort variant is a separate entry. The entry is the model plus the effort.
The fit is a maximum-likelihood fit with a weak prior. The prior is the start value in section 4.
The code is Python 3 with the standard library only (NFR-1).

## 2. Ties

A tie counts as half a win for each side.
A duel where both sides fail counts as a tie only when the card's result format says so. Otherwise the fit drops that duel.

## 3. Rolling window

The rolling window holds the last 90 days of duels. The window counts back from the date of the export.
A duel older than 90 days leaves the fit.

## 4. Start value

A new model starts at its batch score.
The batch score maps to the rating scale by one fixed linear map. The map is the batch score minus the mean batch score of the role type, divided by the standard deviation of that role type.
The start value is a prior worth 4 pseudo-duels against an average opponent.
Duels move the rating away from the start value.

## 5. Rating interval

The interval is a 95 percent interval. It comes from 200 bootstrap resamples of the window's duels.
The resampler uses a fixed seed taken from the export date. The same input gives the same file.

## 6. Blindness

The fit reads only the duel outcome and the batch score.
It never reads the subscription, the price, the token cost, or the share of the subscription used.
The routing decision reads cost separately.

## 7. Smallest duel count

Smallest duel count: 12

A model gets a published rating after 12 duels in the window and at least 3 different opponents.
Below that count the `ratings` entry is not published, and the row says `unrated`.

## 8. Part C date

Part C starts on 2026-12-20.
The Go month resets on 2026-12-18, and two routine days must publish first.

## Publishes

Part C publishes the `ratings` key of `evidence.json`. It is empty until then.

## What it does not do

- It does not use Elo.
- It does not use the rank as the routing input.
- It does not read subscription data.
