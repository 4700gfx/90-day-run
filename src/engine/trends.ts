// Trend analytics for the charts. Pure functions over the rules engine's output.
import { GRACE_HABITS, type HabitId, type RunConfig } from "../config/run.config";
import { addDays, dayOfMonth, daysInMonth, monthKey, weekCount, weekRange, weekday } from "./dates";
import { appliesOn, type RunEvaluation } from "./evaluate";
import { hysaBalance, spendOn } from "./money";
import type { DayResult, DayStatus, HysaDeposit, ISODate, RunInputs, SpendEntry } from "./types";

export const SCORE_HABITS: HabitId[] = ["workout", "spend", "hysa", "meals", "commit", "apply", "read"];

/** Outcome of one habit on one day: true = hit, false = miss (grace counts as a miss), null = not scored. */
export function habitHit(d: DayResult, h: HabitId): boolean | null {
  if (h === "workout" || h === "spend") {
    const o = d.strict[h];
    return o === "unknown" ? null : o === "hit";
  }
  if (h === "hysa") return d.strict.hysa === "hit" ? true : d.strict.hysa === "miss" ? false : null;
  const g = d.grace[h];
  if (!g || g.kind === "unknown") return null;
  return g.kind === "hit";
}

export interface DayScore {
  dayNum: number;
  date: ISODate;
  status: DayStatus;
  floor: boolean;
  hits: number;
  total: number;
  /** hits / total, or null when nothing was scored that day. */
  score: number | null;
}

/** Share of scored habits hit each day, Day 1 through today. */
export function dayScores(ev: RunEvaluation): DayScore[] {
  const out: DayScore[] = [];
  for (const d of ev.days) {
    if (d.dayNum > ev.todayNum) break;
    let hits = 0;
    let total = 0;
    if (d.status !== "OFF")
      for (const h of SCORE_HABITS) {
        const v = habitHit(d, h);
        if (v === null) continue;
        total++;
        if (v) hits++;
      }
    out.push({ dayNum: d.dayNum, date: d.date, status: d.status, floor: d.floorDay, hits, total, score: total ? hits / total : null });
  }
  return out;
}

/** Trailing average over `window` values, skipping nulls. Null until at least one value is in the window. */
export function rolling(values: (number | null)[], window: number): (number | null)[] {
  return values.map((_, i) => {
    const xs = values.slice(Math.max(0, i - window + 1), i + 1).filter((v): v is number => v != null);
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  });
}

export interface HeatCell {
  hit: number;
  total: number;
  rate: number | null;
}

/** Habit × run-week completion matrix. Grace misses count as misses. */
export function habitWeekMatrix(ev: RunEvaluation, cfg: RunConfig): Record<HabitId, HeatCell[]> {
  const weeks = weekCount(cfg);
  const out = {} as Record<HabitId, HeatCell[]>;
  for (const h of SCORE_HABITS) {
    out[h] = Array.from({ length: weeks }, (_, w) => {
      const { first, last } = weekRange(w + 1, cfg);
      let hit = 0;
      let total = 0;
      for (const d of ev.days.slice(first - 1, last)) {
        if (d.dayNum > ev.todayNum || (d.status !== "WON" && d.status !== "LOST" && d.status !== "PENDING")) continue;
        const v = habitHit(d, h);
        if (v === null) continue;
        total++;
        if (v) hit++;
      }
      return { hit, total, rate: total ? hit / total : null };
    });
  }
  return out;
}

/** Won / decided days by weekday, Monday first. */
export function weekdayRates(ev: RunEvaluation): { dow: number; label: string; won: number; decided: number; rate: number | null }[] {
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const acc = new Map<number, { won: number; decided: number }>();
  for (const d of ev.days) {
    if (d.status !== "WON" && d.status !== "LOST") continue;
    const k = weekday(d.date);
    const a = acc.get(k) ?? { won: 0, decided: 0 };
    a.decided++;
    if (d.status === "WON") a.won++;
    acc.set(k, a);
  }
  return [1, 2, 3, 4, 5, 6, 0].map((dow) => {
    const a = acc.get(dow) ?? { won: 0, decided: 0 };
    return { dow, label: names[dow]!, ...a, rate: a.decided ? a.won / a.decided : null };
  });
}

export interface Projection {
  won: number;
  decided: number;
  /** Scored days still to come (excludes days off). */
  remaining: number;
  /** Won days by Day 90 if the current win rate holds. */
  projected: number;
  target: number;
  /** Win rate needed over the remaining days to hit the target (can exceed 1 = out of reach). */
  needRate: number;
  reachable: boolean;
}

/** Where the run lands at the current win rate, and what it takes to reach `target` won days. */
export function projectWins(ev: RunEvaluation, cfg: RunConfig, target: number): Projection {
  const decided = ev.days.filter((d) => d.status === "WON" || d.status === "LOST");
  const won = decided.filter((d) => d.status === "WON").length;
  const remaining = ev.days.filter((d) => (d.status === "FUTURE" || d.status === "PENDING") && !cfg.daysOff.includes(d.date)).length;
  const rate = decided.length ? won / decided.length : 0;
  const projected = Math.round(won + rate * remaining);
  const need = Math.max(0, target - won);
  const needRate = remaining ? need / remaining : need > 0 ? Infinity : 0;
  return { won, decided: decided.length, remaining, projected, target, needRate, reachable: needRate <= 1 };
}

/** Each day's spend for the month containing `monthDate`, from the 1st through `through`. */
export function dailySpend(entries: SpendEntry[], monthDate: ISODate, through: ISODate): { date: ISODate; day: number; amount: number }[] {
  const out: { date: ISODate; day: number; amount: number }[] = [];
  for (let d = `${monthKey(monthDate)}-01`; monthKey(d) === monthKey(monthDate) && d <= through; d = addDays(d, 1)) {
    out.push({ date: d, day: dayOfMonth(d), amount: spendOn(entries, d) });
  }
  return out;
}

/** Month-end spend if the average daily pace so far holds. */
export function monthEndPace(mtd: number, through: ISODate): number {
  return Math.round((mtd / dayOfMonth(through)) * daysInMonth(through) * 100) / 100;
}

export interface BalancePoint {
  date: ISODate;
  balance: number;
  projected?: boolean;
}

/**
 * HYSA balance as a step series: today's balance at each deposit date, plus a projected path
 * that adds the payday deposit on every payday after today through `end`.
 */
export function hysaPath(deposits: HysaDeposit[], cfg: RunConfig, today: ISODate, end: ISODate): { actual: BalancePoint[]; projected: BalancePoint[] } {
  const live = deposits.filter((d) => !d.deleted && d.date <= today).sort((a, b) => (a.date < b.date ? -1 : 1));
  const actual: BalancePoint[] = [];
  for (const d of live) {
    const bal = hysaBalance(live, d.date);
    const prev = actual[actual.length - 1];
    if (prev && prev.date === d.date) prev.balance = bal;
    else actual.push({ date: d.date, balance: bal });
  }
  const now = hysaBalance(live, today);
  if (!actual.length || actual[actual.length - 1]!.date < today) actual.push({ date: today, balance: now });
  const projected: BalancePoint[] = [{ date: today, balance: now, projected: true }];
  let bal = now;
  for (const p of cfg.paydays) {
    if (p <= today || p > end) continue;
    bal += cfg.paydayDeposit;
    projected.push({ date: p, balance: bal, projected: true });
  }
  if (projected[projected.length - 1]!.date < end) projected.push({ date: end, balance: bal, projected: true });
  return { actual, projected };
}

export interface DailyMetric {
  date: ISODate;
  value: number;
}

/** A daily check-in field over the last `n` days through `through` (days with no value are skipped). */
export function dailyMetric(inputs: RunInputs, field: "energy" | "sleepHours" | "proteinG", through: ISODate, n: number): DailyMetric[] {
  const out: DailyMetric[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = addDays(through, -i);
    const v = inputs.days[d]?.[field];
    if (typeof v === "number") out.push({ date: d, value: v });
  }
  return out;
}

/** Today's progress: how many of the day's habits are settled (hit or explicitly missed). */
export function dayProgress(ev: RunEvaluation, inputs: RunInputs, cfg: RunConfig, date: ISODate): { done: number; hit: number; total: number } {
  const d = ev.byDate[date];
  if (!d || d.dayNum < 1) return { done: 0, hit: 0, total: 0 };
  const log = inputs.days[date];
  const habits: HabitId[] = ["workout", "spend", ...(cfg.paydays.includes(date) ? (["hysa"] as HabitId[]) : []), ...GRACE_HABITS];
  let done = 0;
  let hit = 0;
  for (const h of habits) {
    if (h === "spend") {
      // Spend is decided by the numbers; it counts as done once anything is logged that day.
      const settled = d.strict.spend === "hit" && (!!log?.zeroSpend || d.spend.today > 0 || date < ev.today);
      if (d.strict.spend === "miss" || settled) done++;
      if (d.strict.spend === "hit" && settled) hit++;
      continue;
    }
    if (h === "apply") {
      const a = appliesOn(inputs, date);
      if (a >= cfg.applyTarget) {
        done++;
        hit++;
      } else if (d.grace.apply && d.grace.apply.kind !== "unknown") done++;
      continue;
    }
    if (h === "hysa") {
      if (d.strict.hysa === "hit") hit++;
      if (d.strict.hysa === "hit" || d.strict.hysa === "miss") done++;
      continue;
    }
    const v = log?.habits[h];
    if (v === true || v === false) done++;
    if (v === true) hit++;
  }
  return { done, hit, total: habits.length };
}

