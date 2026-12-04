# Undervisited Radar

[![make.fun · u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![rank](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/sendycrypto67-lgtm/undervisited-radar-20261204/rank.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![reward](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/sendycrypto67-lgtm/undervisited-radar-20261204/reward.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)

**Undervisited Radar** — an offline program that reads a snapshot of Roblox
game records and ranks the undervisited games most likely to break out. A
make.fun entry for [Undervisited Radar: Rank the Next Roblox Breakout](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4).

## What it does

A game breaks out when its total visits plus its visits over the 30 days
after the snapshot reach 100,000. For every game under 25,000 visits the
program projects that 30-day total from its own 14-day history:

- **Robust growth rate.** A winsorized log-linear fit of daily visits
  (each day clipped to 0.2x–5x the game's median day), shrunk toward zero
  by half its standard error, so a slope measured over a few days is never
  trusted at face value.
- **Robust level.** The median of the last three non-zero days, capped at
  2.5x the median day, so the decaying tail of a one-day spike cannot pose
  as a high level.
- **Spike check.** Each day is compared with its own fitted trend; a day
  more than 3x above trend marks a spike game, whose growth horizon is cut
  to 40%. Spikes fade within days; steady growth does not.
- **Staying power.** Favorites share (saturating at a 0.06 share) and
  session length stretch the growth horizon (21 days at full quality)
  between 60% and 100%; favorites carry slightly more weight (0.55)
  than session length (0.45).
- **Projection.** Daily visits grow at the shrunk rate for the horizon,
  then stay flat; the 30-day sum plus visits so far is the projected total.

A game is picked only when its projected total clears 120,000 visits and
its shrunk growth rate is at least 0.06/day. The list is capped at the
number of games that clear the bar, at most 10: a quiet week names one or
two games, a viral week up to ten, and a dead week names none (an empty
list is the only passing answer when nothing breaks out). Games released in
the last four days are never a strict pick — with one or two days of
history their slope is noise.

One exception, the viral fill: when at least eight games clear the
breakout line on projection, the week very likely has ten or more real
breakouts and the scoring denominator is capped at ten ranks, so extra
picks up to ten are free. The list is then filled to ten, first with the
next-best older games, then with the two strongest new launches by
projected total.

## How it works

`main.ts` (Node 22, standard library only) reads every `*.in` file in
`$MAKEFUN_INPUT_DIR` (default `/input`) and writes `{"ranked": [...]}` to
`$MAKEFUN_OUTPUT_DIR/<id>.out` (default `/output`), creating the output
directory first. It needs no network and writes identical bytes on every
run. A malformed input file gets an empty list instead of a crash.

Run it locally:

```
mkdir -p out && MAKEFUN_INPUT_DIR=input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Local test results

Checked against the kit's 13 example snapshots with the kit's own checker
(`node examples/reference/checker/pack/main.ts`):

| example | score | bar | result |
| --- | --- | --- | --- |
| ex1 | 1.0000 | 1.0 | pass |
| p01 | 0.6131 | 0.4 | pass |
| p02 | 0.6131 | 0.4 | pass |
| p03 | 0.7654 | 0.4 | pass |
| p04 | 0.5531 | 0.4 | pass |
| p05 | 0.6367 | 0.4 | pass |
| p06 | 0.5857 | 0.4 | pass |
| p07 | 0.7215 | 0.4 | pass |
| p08 | 0.7936 | 0.4 | pass |
| p09 | 0.8454 | 0.4 | pass |
| p10 | 1.0000 | 0.4 | pass |
| p11 | 1.0000 | 0.4 | pass |
| p12 | 1.0000 | 0.4 | pass |

12/12 practice snapshots pass the 0.4 bar, 10/12 pass the 0.6 bar, total
score 9.13/12. All 13 cases run in under 1 second total (limit: 2 seconds
per case), and two runs write byte-identical outputs.
