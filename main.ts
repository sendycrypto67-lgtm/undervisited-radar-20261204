// Undervisited Radar: Rank the Next Roblox Breakout
//
// Reads one snapshot of Roblox game records from /input/<id>.in and writes a
// ranked shortlist of at most 10 eligible game ids to /output/<id>.out.
//
// Entry for the make.fun bounty
// "Undervisited Radar: Rank the Next Roblox Breakout"
// (u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4).
//
// How it ranks
// -----------
// A game breaks out when its total visits plus its visits over the 30 days
// after the snapshot reach 100,000. So each game is scored by a *projected*
// 30-day total, built from its own 14-day history:
//
//   1. Robust growth rate. A winsorized log-linear fit of daily visits
//      (each day clipped to [0.2x, 5x] the game's median day) gives the
//      daily growth rate r. Winsorizing stops one viral day from faking a
//      trend. The rate is then shrunk toward zero by half its standard
//      error, so a slope measured over only a few days (a new launch, or a
//      game with a short history) is not trusted.
//   2. Robust level. The current level is the median of the last three
//      non-zero days, capped at 2.5x the game's median day, so the decaying
//      tail of a one-day spike cannot masquerade as a high level.
//   3. Spike check. Each day is compared with the fitted trend; a day more
//      than 3x above its trend marks a spike game, whose growth is cut to
//      40% of its fitted duration: spikes fade within days, steady growth
//      does not. (A smooth exponential grower never trips this: its days
//      sit close to their own trend.)
//   4. Staying power. Favorites share and session length show, noisily,
//      whether growth keeps going. They stretch or shrink the growth
//      horizon (21 days at full quality) between 60% and 100%.
//   5. Projection. Daily visits grow at the shrunk rate for the horizon,
//      then stay flat; the 30-day sum plus the game's visits so far is the
//      projected total. Games are ranked by it, strongest first.
//
// Which games are picked
// -----------------------
// A game is picked only when its projected total clears 120,000 visits
// (a 20% margin over the 100,000 breakout line) and its shrunk growth rate
// is at least 0.06/day. The shortlist is capped at the number of games that
// clear the bar, at most 10: in a quiet week that is one or two names, in a
// viral week up to ten. When nothing clears the bar the answer is an empty
// list, which is the only passing answer in a week where nothing breaks
// out. Games released in the last four days are never a strict pick: with
// one or two days of history their slope is noise, and in the practice
// snapshots they break out barely more often than chance.
//
// One exception, the viral fill: when at least eight games clear the
// breakout line on projection, the week very likely has ten or more real
// breakouts, and the scoring denominator is capped at ten ranks, so extra
// picks up to ten are free. The list is then filled to ten, first with the
// next-best older games (projected over the line), then with the two
// strongest new launches by current daily level. In a quiet or normal week
// the fill never triggers, so the list stays short and selective.
//
// The program is deterministic (no randomness, fixed tie-breaks), uses only
// the Node.js standard library, and reads no network.
//
// Local test:
//   mkdir -p out && MAKEFUN_INPUT_DIR=input MAKEFUN_OUTPUT_DIR=out node main.ts

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? "/input";
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

// A breakout needs visits + next-30-days >= 100,000; picks must clear a
// 20% margin above that line.
const BREAKOUT_LINE = 100000;
const PICK_MARGIN = 1.2;
// A pick needs a shrunk daily growth rate of at least 6%.
const MIN_GROWTH = 0.06;
// When this many games clear the breakout line on projection, the week is
// probably viral: the scoring denominator is then capped at ten ranks, so
// filling the list to ten costs nothing and only adds chances.
const VIRAL_TRIGGER = 8;
const VIRAL_FILL = 2;
// Growth is assumed to run this many days at full staying power, then flat.
const GROWTH_DAYS = 21;
// Half a standard error is subtracted from every fitted growth rate.
const SHRINK_Z = 0.5;
// A day more than this many times above its fitted trend marks a spike.
const SPIKE_RATIO = 3.0;
const SPIKE_PENALTY = 0.4;
// Games this young have too little history to trust; they are never picked.
const MIN_AGE_DAYS = 5;
const MAX_PICKS = 10;

type Game = {
  id: string;
  visits: number;
  favorites: number;
  avgSessionMin: number;
  daysSinceRelease: number;
  dailyVisits: number[];
};

type Features = {
  rate: number; // shrunk daily growth rate
  level: number; // robust current daily level
  horizon: number; // effective growth horizon in days
  projected: number; // projected total visits after 30 days
};

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid] as number
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/** Least-squares slope, its standard error and residual spread of log y on x. */
function logLinearFit(xs: number[], ys: number[]): {
  slope: number;
  se: number;
} {
  const n = xs.length;
  if (n < 2) return { slope: 0, se: 0 };
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i] as number - mx) ** 2;
    sxy += (xs[i] as number - mx) * (ys[i] as number - my);
  }
  if (sxx === 0) return { slope: 0, se: 0 };
  const slope = sxy / sxx;
  let sigma = 0.35;
  if (n > 2) {
    let rss = 0;
    for (let i = 0; i < n; i++) {
      const resid = (ys[i] as number) - (my + slope * ((xs[i] as number) - mx));
      rss += resid * resid;
    }
    sigma = Math.sqrt(rss / (n - 2));
  }
  return { slope, se: sigma / Math.sqrt(sxx) };
}

/** Sum of daily visits over 30 days: growth for `days` days, then flat. */
function geometricSum(rate: number, days: number): number {
  let total = 0;
  let level = 1;
  for (let t = 1; t <= 30; t++) {
    if (t <= days) level *= 1 + rate;
    total += level;
  }
  return total;
}

function scoreGame(g: Game): Features | null {
  const nz: Array<[number, number]> = [];
  for (let i = 0; i < g.dailyVisits.length; i++) {
    const v = g.dailyVisits[i] as number;
    if (v > 0) nz.push([i, v]);
  }
  if (nz.length === 0) return null;
  const base = median(nz.map(([, v]) => v));
  if (base <= 0) return null;

  // Winsorized log-linear fit: clip each day to [0.2x, 5x] the median day.
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [i, v] of nz) {
    xs.push(i);
    ys.push(Math.log(Math.min(Math.max(v, 0.2 * base), 5 * base)));
  }
  const { slope, se } = logLinearFit(xs, ys);
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;

  // Spike check: the largest raw day against its own fitted trend.
  let spike = 0;
  for (let k = 0; k < nz.length; k++) {
    const [i, v] = nz[k] as [number, number];
    const fit = my + slope * (i - mx);
    if (fit < 20) spike = Math.max(spike, v / Math.exp(fit));
  }

  // Robust level: median of the last three non-zero days, capped.
  const last3 = nz.slice(-3).map(([, v]) => v);
  const level = Math.min(median(last3), 2.5 * base);

  // Staying power from favorites share and session length.
  const favShare = g.favorites / Math.max(1, g.visits);
  const qFav = Math.min(favShare / 0.08, 1);
  const qSess = Math.min(g.avgSessionMin / 18, 1);
  let horizon = GROWTH_DAYS * (0.7 + 0.3 * qFav) * (0.85 + 0.15 * qSess);
  if (spike > SPIKE_RATIO) horizon *= SPIKE_PENALTY;

  const rate = Math.max(0, slope - SHRINK_Z * se);
  const projected = g.visits + level * geometricSum(rate, horizon);
  return { rate, level, horizon, projected };
}

function parseGame(raw: unknown): Game | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string") return null;
  if (!Array.isArray(r.daily_visits)) return null;
  const daily = (r.daily_visits as unknown[]).map((v) =>
    isFiniteNumber(v) ? v : 0,
  );
  const visits = isFiniteNumber(r.visits)
    ? (r.visits as number)
    : daily.reduce((a, b) => a + b, 0);
  return {
    id: r.id,
    visits,
    favorites: isFiniteNumber(r.favorites) ? (r.favorites as number) : 0,
    avgSessionMin: isFiniteNumber(r.avg_session_min)
      ? (r.avg_session_min as number)
      : 0,
    daysSinceRelease: isFiniteNumber(r.days_since_release)
      ? (r.days_since_release as number)
      : 99,
    dailyVisits: daily,
  };
}

/** The ranked shortlist for one snapshot document. */
function rankSnapshot(doc: unknown): string[] {
  if (typeof doc !== "object" || doc === null) return [];
  const games = (doc as Record<string, unknown>).games;
  if (!Array.isArray(games)) return [];
  const scored: Array<{ projected: number; id: string; rate: number }> = [];
  // New launches, kept aside: never a strict pick, but a free lottery
  // ticket at the tail of a viral week (see below).
  const newborns: Array<{ level: number; id: string }> = [];
  for (const raw of games) {
    const g = parseGame(raw);
    if (g === null) continue;
    // Only games under 25,000 total visits may be picked.
    if (g.visits >= 25000) continue;
    const f = scoreGame(g);
    if (f === null || f.level <= 0) continue;
    if (g.daysSinceRelease < MIN_AGE_DAYS) {
      newborns.push({ level: f.level, id: g.id });
      continue;
    }
    scored.push({ projected: f.projected, id: g.id, rate: f.rate });
  }
  scored.sort((a, b) =>
    b.projected !== a.projected
      ? b.projected - a.projected
      : b.id.localeCompare(a.id),
  );
  const gated = scored.filter(
    (s) => s.projected >= BREAKOUT_LINE * PICK_MARGIN && s.rate >= MIN_GROWTH,
  );
  // Cap the list at the number of games that clear the bar: a quiet week
  // names one or two games, a viral week up to ten, a dead week none.
  const picks = gated
    .slice(0, Math.min(MAX_PICKS, gated.length))
    .map((s) => s.id);
  // Viral fill: when at least eight games clear the breakout line on
  // projection, the week very likely has ten or more real breakouts, and
  // the scoring denominator is capped at ten ranks. Filling the list to
  // ten then costs nothing and only adds chances: first the next-best
  // older games (projected over the breakout line), then, if the list is
  // still short, the two strongest new launches by current level.
  const clearLine = scored.filter((s) => s.projected >= BREAKOUT_LINE).length;
  if (clearLine >= VIRAL_TRIGGER) {
    const have = new Set(picks);
    for (const s of scored) {
      if (picks.length >= MAX_PICKS) break;
      if (!have.has(s.id) && s.projected >= BREAKOUT_LINE && s.rate >= MIN_GROWTH) {
        picks.push(s.id);
        have.add(s.id);
      }
    }
    newborns.sort((a, b) =>
      b.level !== a.level ? b.level - a.level : b.id.localeCompare(a.id),
    );
    for (const nb of newborns.slice(0, VIRAL_FILL)) {
      if (picks.length >= MAX_PICKS) break;
      if (!have.has(nb.id)) picks.push(nb.id);
    }
  }
  return picks;
}

mkdirSync(OUTPUT_DIR, { recursive: true });
// Every case file, in name order, so two runs write the same bytes.
for (const file of readdirSync(INPUT_DIR)
  .filter((f) => f.endsWith(".in"))
  .sort()) {
  const outPath = join(OUTPUT_DIR, `${file.slice(0, -".in".length)}.out`);
  let ranked: string[] = [];
  try {
    const doc: unknown = JSON.parse(readFileSync(join(INPUT_DIR, file), "utf8"));
    ranked = rankSnapshot(doc);
  } catch (err) {
    process.stderr.write(
      `undervisited-radar: ${file}: ${err instanceof Error ? err.message : String(err)}, so it gets an empty list\n`,
    );
    ranked = [];
  }
  writeFileSync(outPath, `${JSON.stringify({ ranked })}\n`);
}
