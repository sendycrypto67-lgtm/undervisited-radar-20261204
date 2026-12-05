# Undervisited Radar

[![bounty](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![rank](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/sendycrypto67-lgtm/undervisited-radar-20261204/rank.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![reward](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/sendycrypto67-lgtm/undervisited-radar-20261204/reward.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)

Ranks the Roblox games under 25,000 visits most likely to pass 100,000 visits in the next 30 days. Each game gets a projected 30-day total from a winsorized log-linear fit of its daily visits since release, shrunk toward zero, grown from a robust level for a quality-scaled horizon (favorites share and session length), then flat. The week's platform drift (median growth of established games) sets how many names we give: quiet weeks up to 3, normal weeks up to 6, viral weeks 10, dead weeks none.

Run: `node main.ts` — reads `$MAKEFUN_INPUT_DIR/*.in`, writes `{"ranked": [...]}` to `$MAKEFUN_OUTPUT_DIR/<id>.out`. Node 22, standard library only, deterministic, no network.

## Local tests

Kit checker (`node examples/reference/checker/pack/main.ts`), Node v22.23.4:

| case | score | bar | result | picks |
| --- | --- | --- | --- | --- |
| ex1 | 1.0000 | 1.0 | pass | 1 |
| p01 | 0.6131 | 0.4 | pass | 1 |
| p02 | 0.6131 | 0.4 | pass | 1 |
| p03 | 0.7654 | 0.4 | pass | 2 |
| p04 | 0.6844 | 0.4 | pass | 5 |
| p05 | 0.5531 | 0.4 | pass | 5 |
| p06 | 0.6837 | 0.4 | pass | 6 |
| p07 | 0.6579 | 0.4 | pass | 10 |
| p08 | 0.8604 | 0.4 | pass | 10 |
| p09 | 0.9052 | 0.4 | pass | 10 |
| p10 | 1.0000 | 0.4 | pass | 0 |
| p11 | 1.0000 | 0.4 | pass | 0 |
| p12 | 1.0000 | 0.4 | pass | 0 |

12/12 practice snapshots pass the 0.4 bar, 11/12 pass the 0.6 bar, total 9.34/12. Two full runs write byte-identical outputs; all 13 cases run in about 1 second total. Malformed, empty, or non-object inputs yield `{"ranked":[]}` with exit 0.
