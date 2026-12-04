// Undervisited Radar: Rank the Next Roblox Breakout
//
// Reads every *.in snapshot in $MAKEFUN_INPUT_DIR (default /input) and
// writes {"ranked": [...]} to $MAKEFUN_OUTPUT_DIR/<id>.out (default
// /output). Node 22, standard library only, no network, deterministic.
//
// Ranking model (fitted empirically on the kit's 12 practice snapshots):
// every game under 25,000 visits is projected to a 30-day total and the
// list is ranked by that projection. A game breaks out when its visits at
// the snapshot plus its visits over the next 30 days reach 100,000, so a
// pick needs a projected total of at least 120,000 (a 20% margin) and a
// shrunk growth rate of at least 0.06/day. See README.md for the full
// reasoning behind each step.

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, basename } from "node:path";

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? "/input";
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

// ---- model constants (fitted on the practice snapshots) -----------------
const ELIGIBLE_MAX_VISITS = 25000; // a game is eligible below this
const BREAKOUT_LINE = 100000; // visits that define a breakout
const PICK_MARGIN = 1.2; // pick only at 120% of the breakout line
const PICK_TOTAL = BREAKOUT_LINE * PICK_MARGIN; // 120,000
const MIN_GROWTH = 0.06; // minimum shrunk growth rate, per day
const FULL_HORIZON_DAYS = 21; // growth horizon at full staying power
const HORIZON_MIN_FRAC = 0.6; // horizon range: 60% .. 100% of full
const SPIKE_HORIZON_FRAC = 0.4; // spike games keep 40% of their horizon
const SPIKE_RATIO = 3; // a day >3x above its fitted trend is a spike
const LEVEL_CAP_MULT = 2.5; // robust level capped at 2.5x the median day
const CLIP_LO = 0.2; // winsorize each day to 0.2x .. 5x the median day
const CLIP_HI = 5;
const SHRINK_Z = 0.5; // shrink the slope toward zero by 0.5 standard errors
const NEW_LAUNCH_DAYS = 4; // games released in the last 4 days: never a strict pick
const FAV_SATURATION = 0.06; // favorites share saturates quality at 0.06
const FAV_WEIGHT = 0.55; // quality weights: 0.55 favorites / 0.45 session
const SESSION_WEIGHT = 0.45;
const SESSION_FLOOR = 8; // session quality ramps from 8 minutes ...
const SESSION_SPAN = 16; // ... to 24 minutes (the top of the 13-24 min band)
const MAX_PICKS = 10;
const VIRAL_FILL_TRIGGER = 8; // fill to 10 once this many games clear the line
const VIRAL_FILL_NEW_MAX = 2; // at most 2 new launches in the viral fill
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

// Winsorized log-linear fit of daily visits, over the days since the
// game's release only: the zeros before a game's release are not visits,
// and clipping them to the winsor floor would fake a steep launch ramp.
// Each day is clipped to [0.2x, 5x] the game's median day so one viral
// day cannot fake a trend, then log visits are regressed on the day
// index. Returns the slope and its standard error (0 when degenerate).
function logLinearFit(daily: number[]): { slope: number; se: number; intercept: number } {
  const first = daily.findIndex((v) => v > 0);
  if (first < 0) return { slope: 0, se: 0, intercept: 0 };
  const days = daily.slice(first);
  const n = days.length;
  const med = median(days);
  if (n < 2 || med <= 0) return { slope: 0, se: 0, intercept: 0 };
  const lo = CLIP_LO * med;
  const hi = CLIP_HI * med;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < n; i++) {
    const clipped = Math.min(hi, Math.max(lo, days[i]));
    xs.push(i);
    ys.push(Math.log(clipped));
  }
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i];
    sy += ys[i];
    sxx += xs[i] * xs[i];
    sxy += xs[i] * ys[i];
  }
  const denom = n * sxx - sx * sx;
  if (denom === 0) return { slope: 0, se: 0, intercept: sy / n };
  const slope = (n * sxy - sx * sy) / denom;
  const intercept = (sy - slope * sx) / n;
  // Standard error of the slope from the residuals.
  let rss = 0;
  for (let i = 0; i < n; i++) {
    const resid = ys[i] - (intercept + slope * xs[i]);
    rss += resid * resid;
  }
  const dof = n - 2;
  if (dof <= 0) return { slope, se: 0, intercept };
  const s2 = rss / dof;
  const meanX = sx / n;
  let sxxCentered = 0;
  for (let i = 0; i < n; i++) sxxCentered += (xs[i] - meanX) * (xs[i] - meanX);
  if (sxxCentered === 0) return { slope, se: 0, intercept };
  return { slope, se: Math.sqrt(s2 / sxxCentered), intercept };
}

// A day more than 3x above its own fitted trend marks a spike game.
// The trend, not the median, is the reference: a smooth exponential
// grower also has a high max/median, but it is not a spike. The raw day
// is compared, not the winsorized one: winsorizing would hide the spike
// the check is meant to catch.
function isSpikeGame(daily: number[], fit: { slope: number; intercept: number }): boolean {
  const first = daily.findIndex((v) => v > 0);
  if (first < 0) return false;
  const days = daily.slice(first);
  for (let i = 0; i < days.length; i++) {
    const trend = Math.exp(fit.intercept + fit.slope * i);
    if (trend > 0 && days[i] > SPIKE_RATIO * trend) return true;
  }
  return false;
}

// Staying power: favorites share (saturating at a 0.06 share) and session
// length (ramping from 8 to 16 minutes) stretch the growth horizon
// between 60% and 100% of 21 days.
function qualityScore(game: Game): number {
  const favShare = game.visits > 0 ? game.favorites / game.visits : 0;
  const favQ = Math.min(1, Math.max(0, favShare / FAV_SATURATION));
  const sessQ = Math.min(
    1,
    Math.max(0, (game.avg_session_min - SESSION_FLOOR) / SESSION_SPAN),
  );
  return FAV_WEIGHT * favQ + SESSION_WEIGHT * sessQ;
}

function scoreGame(game: Game): Scored {
  const daily = game.daily_visits;
  const med = median(daily);
  const fit = logLinearFit(daily);

  // Shrink the slope toward zero by half its standard error: a slope
  // measured over a few noisy days is not trusted at face value.
  const shrunk =
    fit.slope === 0
      ? 0
      : Math.sign(fit.slope) * Math.max(0, Math.abs(fit.slope) - SHRINK_Z * fit.se);

  // Robust level: median of the last three non-zero days, capped at
  // 2.5x the median day, so a decaying spike tail cannot pose as level.
  const nonZeroTail = daily.filter((v) => v > 0).slice(-3);
  const level = Math.min(median(nonZeroTail), LEVEL_CAP_MULT * med);

  // Growth horizon from staying power, cut to 40% for spike games.
  let horizon = FULL_HORIZON_DAYS * (HORIZON_MIN_FRAC + (1 - HORIZON_MIN_FRAC) * qualityScore(game));
  if (isSpikeGame(daily, fit)) horizon *= SPIKE_HORIZON_FRAC;

  // Project: daily visits grow at the shrunk rate for the horizon, then
  // stay flat; sum 30 days and add the visits so far.
  let future = 0;
  for (let t = 1; t <= PROJECTION_DAYS; t++) {
    const grown = Math.min(t, horizon);
    future += level * Math.exp(shrunk * grown);
  }
  const projected = game.visits + future;

  return {
    id: game.id,
    projected,
    rate: shrunk,
    isNew: game.days_since_release <= NEW_LAUNCH_DAYS,
  };
}

function rankGames(games: Game[]): string[] {
  const eligible = games.filter((g) => g.visits < ELIGIBLE_MAX_VISITS);
  const scored = eligible.map(scoreGame);
  // Rank by projected 30-day total, likeliest first.
  scored.sort((a, b) => b.projected - a.projected);

  // Strict picks: projected total clears the line, growth is real, and
  // the game is not a brand-new launch (a day or two of history is noise).
  const strict = scored.filter(
    (s) => !s.isNew && s.projected >= PICK_TOTAL && s.rate >= MIN_GROWTH,
  );
  const ranked: string[] = strict.slice(0, MAX_PICKS).map((s) => s.id);

  // Viral fill: when at least eight games clear the line the week very
  // likely holds ten or more real breakouts and the scoring denominator
  // is capped at ten ranks, so extra picks up to ten are free. Fill
  // first with the next-best older games projected over the line, then
  // with the two strongest new launches by projected total.
  if (strict.length >= VIRAL_FILL_TRIGGER && ranked.length < MAX_PICKS) {
    const picked = new Set(ranked);
    const olderFill = scored.filter(
      (s) =>
        !s.isNew &&
        !picked.has(s.id) &&
        s.projected >= PICK_TOTAL,
    );
    for (const s of olderFill) {
      if (ranked.length >= MAX_PICKS) break;
      ranked.push(s.id);
      picked.add(s.id);
    }
    if (ranked.length < MAX_PICKS) {
      const newFill = scored
        .filter((s) => s.isNew && !picked.has(s.id))
        .slice(0, VIRAL_FILL_NEW_MAX);
      for (const s of newFill) {
        if (ranked.length >= MAX_PICKS) break;
        ranked.push(s.id);
        picked.add(s.id);
      }
    }
  }

  return ranked;
}

function processFile(inPath: string, outPath: string): void {
  let ranked: string[] = [];
  try {
    const raw = readFileSync(inPath, "utf8");
    const snap = JSON.parse(raw) as { games?: unknown };
    if (snap && Array.isArray(snap.games)) {
      const games: Game[] = [];
      for (const g of snap.games as Record<string, unknown>[]) {
        if (
          typeof g?.id === "string" &&
          typeof g?.visits === "number" &&
          typeof g?.favorites === "number" &&
          typeof g?.avg_session_min === "number" &&
          typeof g?.days_since_release === "number" &&
          Array.isArray(g?.daily_visits)
        ) {
          games.push({
            id: g.id,
            visits: g.visits,
            favorites: g.favorites,
            avg_session_min: g.avg_session_min,
            days_since_release: g.days_since_release,
            daily_visits: (g.daily_visits as unknown[]).map((v) =>
              typeof v === "number" ? v : 0,
            ),
          });
        }
      }
      ranked = rankGames(games);
    }
  } catch {
    // A malformed input file gets an empty list, never a crash.
    ranked = [];
  }
  writeFileSync(outPath, JSON.stringify({ ranked }) + "\n", "utf8");
}

function main(): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  let files: string[] = [];
  try {
    files = readdirSync(INPUT_DIR).filter((f) => f.endsWith(".in")).sort();
  } catch {
    files = [];
  }
  for (const file of files) {
    const id = basename(file, ".in");
    processFile(join(INPUT_DIR, file), join(OUTPUT_DIR, `${id}.out`));
  }
}

main();
