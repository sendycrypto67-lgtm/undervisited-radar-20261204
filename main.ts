// Undervisited Radar: rank the next Roblox breakout.
//
// Every eligible game (visits < 25,000) gets a projected 30-day total:
// a winsorized log-linear fit of its daily visits since release, shrunk
// toward zero, grown from a robust level for a quality-scaled horizon,
// then flat. Picks clear 120,000 projected visits with a growth rate of
// at least 0.06/day. How many we name depends on the week: the platform
// drift (median growth of established games) tells a viral week from a
// quiet one and a dead one, and quiet weeks name few, viral weeks ten,
// dead weeks none.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

const IN = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR || '/output';

// Proper median; drift below uses the upper median instead.
const med = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y), n = s.length;
  return n % 2 ? s[n >> 1] : (s[(n >> 1) - 1] + s[n >> 1]) / 2;
};

// Projected 30-day total for one game, or null when it cannot be scored.
function project(g: any): { id: string; proj: number; r: number; d: number } | null {
  const dv: number[] = Array.isArray(g.daily_visits) ? g.daily_visits : [];
  const n = Math.min(+g.days_since_release || 0, dv.length);
  const post = dv.slice(dv.length - n);
  const nz = post.filter((v) => v > 0);
  if (!nz.length) return null;
  // Winsorized log-linear fit over the days since release only.
  let m = med(post);
  if (m <= 0) m = med(nz);
  const lo = 0.2 * m, hi = 5 * m;
  const ys = post.map((v) => Math.log(Math.max(Math.min(Math.max(v, lo), hi), 1)));
  const nn = ys.length, mx = (nn - 1) / 2;
  const my = ys.reduce((a, b) => a + b, 0) / nn;
  let sxx = 0, sxy = 0;
  ys.forEach((y, i) => { sxx += (i - mx) ** 2; sxy += (i - mx) * (y - my); });
  const r = sxx ? sxy / sxx : 0, a = my - r * mx;
  let se = 0;
  if (nn >= 3 && sxx > 0) {
    let sse = 0;
    ys.forEach((y, i) => { const e = y - (a + r * i); sse += e * e; });
    se = Math.sqrt(Math.max(sse, 0) / (nn - 2) / sxx);
  }
  // Shrink the slope toward zero by half its standard error.
  let rs = r - Math.sign(r) * 0.5 * se;
  if ((r > 0) !== (rs > 0)) rs = 0;
  // Robust level: median of the last three non-zero days, capped at 3x
  // the median day, so a spike's tail cannot pose as a high level.
  const lvl = Math.min(med(nz.slice(-3)), 3 * m);
  // A day over 3x its fitted trend is a spike: growth fades fast.
  let spike = false;
  for (let i = 0; i < nn; i++) {
    const f = Math.exp(a + r * i);
    if (f > 0 && post[i] > 3 * f) { spike = true; break; }
  }
  // Staying power: favorites share (saturates at 0.06) and session
  // length (ramps 8 to 24 minutes) stretch the growth horizon.
  const fs = g.visits > 0 ? g.favorites / g.visits : 0;
  const qf = Math.min(fs / 0.06, 1);
  const qs = Math.min(Math.max((g.avg_session_min - 8) / 16, 0), 1);
  let h = 21 * (0.5 + 0.5 * (0.55 * qf + 0.45 * qs));
  if (spike) h *= 0.4;
  // Grow at the shrunk rate for the horizon, then flat, for 30 days.
  let tot = +g.visits || 0;
  for (let t = 1; t <= 30; t++) tot += lvl * Math.exp(rs * Math.min(t, h));
  return { id: String(g.id), proj: tot, r: rs, d: +g.days_since_release || 0 };
}

// Median log growth of established games: the week's platform drift.
function drift(games: any[]): number {
  const vals: number[] = [];
  for (const g of games) {
    if (!(g.visits >= 25000) || !(g.days_since_release >= 14)) continue;
    const dv: number[] = Array.isArray(g.daily_visits) ? g.daily_visits : [];
    if (dv.length < 3) continue;
    const a = (dv[0] + dv[1] + dv[2]) / 3;
    const b = (dv[dv.length - 3] + dv[dv.length - 2] + dv[dv.length - 1]) / 3;
    if (a > 0) vals.push(Math.log(b / a));
  }
  if (!vals.length) return 0;
  vals.sort((x, y) => x - y);
  return vals[vals.length >> 1];
}

function rank(games: any[]): string[] {
  const scored = games
    .filter((g) => g && typeof g.id === 'string' && +g.visits < 25000)
    .map(project)
    .filter((x): x is NonNullable<typeof x> => x !== null);
  const dr = drift(games);
  if (dr < -0.175) return []; // dead week: nothing breaks out
  const byProj = (x: { proj: number }) => -x.proj;
  const old = scored.filter((x) => x.d >= 5);
  const strict = old
    .filter((x) => x.proj >= 120000 && x.r >= 0.06)
    .sort((a, b) => byProj(a) - byProj(b));
  if (dr > 0.1) {
    // Viral week: ten or more real breakouts, fill the list to ten.
    const picks = strict.slice(0, 10).map((x) => x.id);
    if (strict.length >= 8 && picks.length < 10) {
      const rest = old
        .filter((x) => !picks.includes(x.id) && x.proj >= 100000)
        .sort((a, b) => byProj(a) - byProj(b));
      for (const x of rest) {
        if (picks.length >= 10) break;
        picks.push(x.id);
      }
      const young = scored
        .filter((x) => x.d < 5 && !picks.includes(x.id) && x.proj >= 100000 && x.r >= 0.06)
        .sort((a, b) => byProj(a) - byProj(b));
      for (const x of young.slice(0, 2)) {
        if (picks.length >= 10) break;
        picks.push(x.id);
      }
    }
    return picks;
  }
  // Quiet week: name up to 3, normal week up to 6; below the strict bar,
  // take the best games projected over 90,000. Extra picks up to the
  // week's breakout count cost nothing in the score's denominator, so
  // the marginal pick is worth its chance of being right.
  const k = dr < -0.03 ? 3 : 6;
  const picks = strict.slice(0, k).map((x) => x.id);
  const tier = old
    .filter((x) => !picks.includes(x.id) && x.proj >= 90000 && x.r >= 0.06)
    .sort((a, b) => byProj(a) - byProj(b));
  for (const x of tier) {
    if (picks.length >= k) break;
    picks.push(x.id);
  }
  return picks;
}

mkdirSync(OUT, { recursive: true });
for (const file of readdirSync(IN).filter((f) => f.endsWith('.in')).sort()) {
  const id = file.slice(0, -3);
  let ranked: string[] = [];
  try {
    const snap = JSON.parse(readFileSync(`${IN}/${file}`, 'utf8'));
    if (snap && Array.isArray(snap.games)) ranked = rank(snap.games);
  } catch { ranked = []; }
  writeFileSync(`${OUT}/${id}.out`, JSON.stringify({ ranked }));
}
