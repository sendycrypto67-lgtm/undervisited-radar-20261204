// Undervisited Radar: Rank the Next Roblox Breakout
//
// Reads every *.in snapshot in $MAKEFUN_INPUT_DIR (default /input) and
// writes {"ranked": [...]} to $MAKEFUN_OUTPUT_DIR/<id>.out (default
// /output). Node 22, standard library only, no network, deterministic.
//
// Model (fitted empirically on the kit's 12 practice snapshots):
//   - Project each eligible game (< 25,000 visits) to a 30-day total and
//     rank by it. A game breaks out when visits + next-30-days visits
//     reach 100,000.
//   - Robust growth rate: winsorized log-linear fit of daily visits
//     (each day clipped to 0.2x-5x the game's median day), shrunk toward
//     zero by half its standard error.
//   - Robust level: median of the last 3 non-zero days, capped at 2.5x
//     the median day.
//   - Spike check: a day > 3x above its own fitted trend marks a spike
//     game; its growth horizon is cut to 40%.
//   - Staying power: favorites share and session length stretch the
//     growth horizon (21 days at full quality) between 60% and 100%.
//   - Projection: daily visits grow at the shrunk rate for the horizon,
//     then stay flat; 30-day sum + visits so far = projected total.
//   - Pick rule: projected total >= 120,000 AND shrunk rate >= 0.06/day.
//     Games released in the last 4 days are never a strict pick.
//   - Viral fill: when >= 8 games clear the line, fill the list to 10,
//     first with the next-best older games projected over the line, then
//     with the 2 strongest new launches by projected total.
//   - Cap the list at 10; empty list when nothing clears the bar.

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, basename } from "node:path";

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || "/input";
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || "/output";

const ELIGIBLE_MAX = 25000; // games under this many visits may be picked
const BREAKOUT_LINE = 100000; // visits at snapshot + next 30 days
const PICK_MARGIN = 1.2; // pick only at 20% above the breakout line
const PICK_TOTAL = BREAKOUT_LINE * PICK_MARGIN; // 120,000
const MIN_RATE = 0.06; // minimum shrunk growth rate, per day
const FULL_HORIZON_DAYS = 21; // growth horizon at full staying power
const HORIZON_MIN_FRAC = 0.6; // horizon at zero staying power
const SPIKE_HORIZON_FRAC = 0.4; // horizon cut for spike games
const SPIKE_RATIO = 3; // a day this far above trend marks a spike game
const CLIP_LO = 0.2; // winsorize each day to this x median day
const CLIP_HI = 5; // ... and to this x median day
const LEVEL_CAP = 2.5; // robust level capped at this x median day
const NEW_DAYS = 4; // games released within this many days: never a strict pick
const MAX_PICKS = 10;
const FILL_TRIGGER = 8; // viral fill starts when this many clear the line
const PROJECTION_DAYS = 30;

type Game = {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
};

type Scored = {
  id: string;
  projected: number;
  rate: number;
  level: number;
  isNew: boolean;
};

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

// Ordinary least squares fit of y = a + b*x. Returns slope, intercept and
// the slope's standard error (0 when it cannot be estimated).
function ols(xs: number[], ys: number[]): { a: number; b: number; se: number } {
  const n = xs.length;
  if (n === 0) return { a: 0, b: 0, se: 0 };
  if (n === 1) return { a: ys[0], b: 0, se: Infinity };
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i];
    sy += ys[i];
  }
  const mx = sx / n;
  const my = sy / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    sxx += dx * dx;
    sxy += dx * (ys[i] - my);
  }
  if (sxx === 0) return { a: my, b: 0, se: Infinity };
  const b = sxy / sxx;
  const a = my - b * mx;
  if (n <= 2) return { a, b, se: Infinity };
  let sse = 0;
  for (let i = 0; i < n; i++) {
    const r = ys[i] - (a + b * xs[i]);
    sse += r * r;
  }
  const s2 = sse / (n - 2);
  return { a, b, se: Math.sqrt(s2 / sxx) };
}

function scoreGame(g: Game): Scored | null {
  const daily = Array.isArray(g.daily_visits) ? g.daily_visits : [];
  const positive = daily.filter((d) => typeof d === "number" && d > 0);
  if (positive.length === 0) return null;

  const med = median(positive);
  if (med <= 0) return null;

  // Winsorized log-linear fit over the non-zero days (day index = position
  // in the 14-day window, oldest first).
  const xs: number[] = [];
  const ys: number[] = [];
  const rawByIndex = new Map<number, number>();
  for (let i = 0; i < daily.length; i++) {
    const d = daily[i];
    if (typeof d !== "number" || d <= 0) continue;
    rawByIndex.set(i, d);
    xs.push(i);
    ys.push(Math.log(clamp(d, CLIP_LO * med, CLIP_HI * med)));
  }
  const fit = ols(xs, ys);

  // Shrink the slope toward zero by half its standard error.
  let rate = fit.b;
  if (Number.isFinite(fit.se)) {
    const shrunk = Math.abs(fit.b) - 0.5 * fit.se;
    rate = fit.b >= 0 ? Math.max(0, shrunk) : -Math.max(0, shrunk);
  } else {
    rate = 0;
  }

  // Robust level: median of the last 3 non-zero days, capped at 2.5x median.
  const last3 = positive.slice(-3);
  const level = Math.min(median(last3), LEVEL_CAP * med);

  // Spike check: any day more than 3x above its own fitted trend.
  let spike = false;
  for (const [i, d] of rawByIndex) {
    const trend = Math.exp(fit.a + fit.b * i);
    if (trend > 0 && d > SPIKE_RATIO * trend) {
      spike = true;
      break;
    }
  }

  // Staying power: favorites share rises from ~0.04 (weak) to ~0.06
  // (strong; breakout rate plateaus above that) and session length rises
  // from ~8 min (weak) to ~24 min (strong). Favorites carry slightly
  // more weight (0.55) than session length (0.45).
  const favShare = g.visits > 0 ? g.favorites / g.visits : 0;
  const favQuality = clamp((favShare - 0.04) / (0.06 - 0.04), 0, 1);
  const sessionQuality = clamp((g.avg_session_min - 8) / (24 - 8), 0, 1);
  const quality = 0.55 * favQuality + 0.45 * sessionQuality;

  // Growth horizon: 21 days at full quality, 60% of that at zero quality;
  // spike games keep only 40% of their horizon.
  let horizon =
    FULL_HORIZON_DAYS * (HORIZON_MIN_FRAC + (1 - HORIZON_MIN_FRAC) * quality);
  if (spike) horizon *= SPIKE_HORIZON_FRAC;

  // Projection: daily visits grow at the shrunk rate for the horizon,
  // then stay flat. Sum 30 days and add visits so far.
  let future = 0;
  for (let t = 1; t <= PROJECTION_DAYS; t++) {
    future += level * Math.exp(rate * Math.min(t, horizon));
  }
  const projected = g.visits + future;

  return {
    id: g.id,
    projected,
    rate,
    level,
    isNew: g.days_since_release <= NEW_DAYS,
  };
}

function rankGames(games: Game[]): string[] {
  const eligible = games.filter(
    (g) =>
      typeof g.id === "string" &&
      typeof g.visits === "number" &&
      g.visits < ELIGIBLE_MAX,
  );
  const scored: Scored[] = [];
  for (const g of eligible) {
    const s = scoreGame(g);
    if (s) scored.push(s);
  }
  scored.sort((a, b) => b.projected - a.projected);

  // Strict picks: projected total clears 120k, growth rate at least
  // 0.06/day, and not a new launch (released in the last 4 days).
  const strict = scored.filter(
    (s) => s.projected >= PICK_TOTAL && s.rate >= MIN_RATE && !s.isNew,
  );

  const picked: string[] = [];
  const used = new Set<string>();
  for (const s of strict.slice(0, MAX_PICKS)) {
    picked.push(s.id);
    used.add(s.id);
  }

  // Viral fill: with >= 8 strict picks the week very likely holds 10+
  // real breakouts and the scoring denominator is capped at 10 ranks, so
  // fill the list to 10. First the next-best older games projected over
  // the line, then the 2 strongest new launches by projected total.
  if (strict.length >= FILL_TRIGGER && picked.length < MAX_PICKS) {
    const olderFill = scored.filter(
      (s) =>
        !used.has(s.id) &&
        !s.isNew &&
        s.projected >= PICK_TOTAL,
    );
    for (const s of olderFill) {
      if (picked.length >= MAX_PICKS) break;
      picked.push(s.id);
      used.add(s.id);
    }
    if (picked.length < MAX_PICKS) {
      const newLaunches = scored
        .filter((s) => !used.has(s.id) && s.isNew)
        .sort((a, b) => b.projected - a.projected)
        .slice(0, 2);
      for (const s of newLaunches) {
        if (picked.length >= MAX_PICKS) break;
        picked.push(s.id);
        used.add(s.id);
      }
    }
  }

  return picked.slice(0, MAX_PICKS);
}

function processFile(inputPath: string, outputPath: string): void {
  let ranked: string[] = [];
  try {
    const raw = readFileSync(inputPath, "utf8");
    const data = JSON.parse(raw);
    const games: Game[] = Array.isArray(data?.games) ? data.games : [];
    ranked = rankGames(games);
  } catch {
    // Malformed input: answer with an empty list, never crash.
    ranked = [];
  }
  writeFileSync(outputPath, JSON.stringify({ ranked }) + "\n", "utf8");
}

function main(): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  let files: string[] = [];
  try {
    files = readdirSync(INPUT_DIR).filter((f) => f.endsWith(".in"));
  } catch {
    files = [];
  }
  files.sort();
  for (const file of files) {
    const id = basename(file, ".in");
    processFile(join(INPUT_DIR, file), join(OUTPUT_DIR, `${id}.out`));
  }
}

main();
