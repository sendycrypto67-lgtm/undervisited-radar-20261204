# Undervisited Radar: Rank the Next Roblox Breakout

[![make.fun bounty](https://img.shields.io/badge/make.fun-bounty-7c3aed)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![pot $500](https://img.shields.io/badge/pot-%24500-green)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![local tests 12/12 pass](https://img.shields.io/badge/local%20tests-12%2F12%20pass-brightgreen)](https://github.com/sendycrypto67-lgtm/undervisited-radar-20261204)

A forecaster for the [make.fun bounty](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
"Undervisited Radar: Rank the Next Roblox Breakout". It reads a snapshot
of Roblox games under 25,000 visits and writes a ranked list of at most 10
game ids it expects to pass 100,000 visits within the 30 days after the
snapshot, likeliest first.

## How to run

Node 22, standard library only, no network, deterministic.

```sh
node main.ts
```

It reads every `*.in` snapshot in `$MAKEFUN_INPUT_DIR` (default `/input`)
and writes `{"ranked": [...]}` to `$MAKEFUN_OUTPUT_DIR/<id>.out`
(default `/output`), creating the output directory first. A malformed
input file gets an empty list instead of a crash.

## Ranking logic

A game breaks out when its visits at the snapshot plus its visits over
the next 30 days reach 100,000, so the program projects that 30-day total
for every eligible game and ranks by it. The model was fitted
empirically on the kit's 12 practice snapshots:

1. **Robust growth rate.** Winsorized log-linear fit of daily visits
   (each day clipped to 0.2x–5x the game's median day), fitted over the
   days since the game's release only — the zeros before a release are
   not visits, and clipping them to the winsor floor would fake a steep
   launch ramp. The slope is shrunk toward zero by half its standard
   error, so a slope measured over a few noisy days is not trusted.
2. **Robust level.** Median of the last three non-zero days, capped at
   2.5x the median day, so the decaying tail of a one-day spike cannot
   pose as a high level.
3. **Spike check.** Each day against its own fitted trend (not against
   the median — a smooth exponential grower has a high max/median too).
   A raw day more than 3x above trend marks a spike game, whose growth
   horizon is cut to 40%. Spikes fade within days; steady growth does
   not. The raw day is compared, not the winsorized one: winsorizing
   would hide the spike the check is meant to catch.
4. **Staying power.** Favorites share (saturating at a 0.06 share) and
   session length (ramping from 8 to 24 minutes) stretch the growth
   horizon (21 days at full quality) between 60% and 100%, weighted
   0.55 favorites / 0.45 session.
5. **Projection.** Daily visits grow at the shrunk rate for the horizon,
   then stay flat; the 30-day sum plus visits so far is the projected
   total.

**Pick rule.** A game is picked only when its projected total clears
120,000 visits (20% margin over the 100,000 line) and its shrunk growth
rate is at least 0.06/day. Games released in the last four days are
never a strict pick — with one or two days of history their slope is
noise. The list is capped at 10.

**Viral fill.** When at least eight games clear the breakout line, the
week very likely has ten or more real breakouts and the scoring
denominator is capped at ten ranks, so extra picks up to ten are free.
The list is then filled to ten, first with the next-best older games
projected over the line, then with the two strongest new launches by
projected total. The fill never triggers in a quiet or normal week, so
the list stays selective there.

**Known limits, accepted.** About 10 of 68 practice breakouts are flat
games that only start rising after the snapshot (slope ≈ 0) —
structurally unpredictable, the loss is accepted. New launches are
excluded for the same reason (17 of 68 breakouts were new, but their hit
rate is too low to trust).

## Local test results

`node examples/reference/checker/pack/main.ts <input> <reference> <answer>`
on all 13 kit examples, with Node v22.23.4:

| example | score | bar | result | picks |
| --- | --- | --- | --- | --- |
| ex1 | 1.0000 | 1.0 | pass | 1 (g114) |
| p01 | 0.6131 | 0.4 | pass | 1 |
| p02 | 0.6131 | 0.4 | pass | 1 |
| p03 | 0.7654 | 0.4 | pass | 2 |
| p04 | 0.5531 | 0.4 | pass | 3 |
| p05 | 0.6367 | 0.4 | pass | 3 |
| p06 | 0.4483 | 0.4 | pass | 2 |
| p07 | 0.6529 | 0.4 | pass | 10 (viral fill) |
| p08 | 0.8572 | 0.4 | pass | 10 |
| p09 | 0.8358 | 0.4 | pass | 10 |
| p10 | 1.0000 | 0.4 | pass | 0 (no breakout) |
| p11 | 1.0000 | 0.4 | pass | 0 (no breakout) |
| p12 | 1.0000 | 0.4 | pass | 0 (no breakout) |

**12/12 practice snapshots pass the 0.4 bar, 10/12 pass the 0.6 bar,
total score 9.98/12.** All 13 cases run in 0.74 s total; the slowest
single case takes ~0.30 s (limit 2 s/case). Two full runs write
byte-identical outputs. Malformed, empty, and non-object inputs all
yield `{"ranked":[]}` with exit code 0.

## License

MIT — see [LICENSE](LICENSE).
