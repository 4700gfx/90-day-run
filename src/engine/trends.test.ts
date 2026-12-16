import { describe, expect, it } from "vitest";
import { buildRunConfig, type HabitId } from "../config/run.config";
import { dateForDay } from "./dates";
import { evaluateRun } from "./evaluate";
import { dailyMetric, dailySpend, dayProgress, dayScores, habitWeekMatrix, hysaPath, monthEndPace, projectWins, rolling, weekdayRates } from "./trends";
import type { DayLog, HysaDeposit, RunInputs, SpendEntry } from "./types";

// Fixed Nov 2 calendar with no days off, so results don't move with the live run.
const cfg = { ...buildRunConfig(undefined, { dailyAllowance: 20, paydayDeposit: 500, paydays: [] }), prepDate: "2026-11-01", startDate: "2026-11-02", daysOff: [] as string[] };
const T = "2026-01-01T00:00:00.000Z";

function day(date: string, o: Partial<Record<HabitId, boolean>> = {}, extra: Partial<DayLog> = {}): DayLog {
  const habits: Partial<Record<HabitId, boolean>> = { workout: true, meals: true, commit: true, read: true, ...o };
  const appliesCount = o.apply === false ? 0 : 5;
  delete habits.apply;
  return { date, habits, floorDay: false, appliesCount, updatedAt: T, ...extra };
}
function inputs(n: number, overrides: Record<number, Partial<Record<HabitId, boolean>>> = {}, extras: Record<number, Partial<DayLog>> = {}): RunInputs {
  const days: Record<string, DayLog> = {};
  for (let i = 1; i <= n; i++) {
    const d = dateForDay(i, cfg);
    days[d] = day(d, overrides[i], extras[i]);
  }
  return { days, spend: [], hysa: [] };
}
const sp = (date: string, amount: number): SpendEntry => ({ id: `${date}-${amount}`, date, amount, category: "misc", updatedAt: T });

describe("day scores", () => {
  it("scores a perfect day 1 and counts a grace miss as a miss", () => {
    const ev = evaluateRun(inputs(7, { 3: { read: false } }), cfg, dateForDay(8, cfg));
    const s = dayScores(ev);
    expect(s[0]!.score).toBe(1);
    expect(s[0]!.total).toBe(6); // workout, spend, meals, commit, apply, read (no payday)
    expect(s[2]!.hits).toBe(5);
    expect(s[2]!.status).toBe("WON"); // grace covers it
  });
  it("stops at today and leaves an unlogged today unscored", () => {
    const ev = evaluateRun(inputs(3), cfg, dateForDay(4, cfg));
    const s = dayScores(ev);
    expect(s).toHaveLength(4);
    expect(s[3]!.score).toBe(1 / 1); // only spend (zero-spend) is decided today
  });
});

describe("rolling average", () => {
  it("averages the trailing window and skips nulls", () => {
    expect(rolling([1, null, 0, 1], 3)).toEqual([1, 1, 0.5, 0.5]);
    expect(rolling([null, null], 7)).toEqual([null, null]);
  });
});

describe("habit × week matrix", () => {
  it("counts hits per habit per run week", () => {
    const ev = evaluateRun(inputs(14, { 2: { workout: false }, 9: { meals: false } }), cfg, dateForDay(15, cfg));
    const m = habitWeekMatrix(ev, cfg);
    expect(m.workout[0]).toEqual({ hit: 6, total: 7, rate: 6 / 7 });
    expect(m.meals[1]).toEqual({ hit: 6, total: 7, rate: 6 / 7 });
    expect(m.workout[2]!.rate).toBeNull(); // future week
    expect(m.hysa[0]!.total).toBe(0); // no paydays
  });
});

describe("weekday rates", () => {
  it("groups decided days Monday-first", () => {
    // Nov 2 2026 is a Monday; lose Day 1 and Day 8 (both Mondays).
    const ev = evaluateRun(inputs(14, { 1: { workout: false }, 8: { workout: false } }), cfg, dateForDay(15, cfg));
    const r = weekdayRates(ev);
    expect(r[0]!.label).toBe("Mon");
    expect(r[0]).toMatchObject({ won: 0, decided: 2, rate: 0 });
    expect(r[1]).toMatchObject({ won: 2, decided: 2, rate: 1 });
  });
});

describe("projection", () => {
  it("projects won days at the current rate and the rate needed for the target", () => {
    const ev = evaluateRun(inputs(10, { 1: { workout: false }, 2: { workout: false } }), cfg, dateForDay(11, cfg));
    const p = projectWins(ev, cfg, 80);
    expect(p.won).toBe(8);
    expect(p.decided).toBe(10);
    expect(p.remaining).toBe(80); // today (pending) + 79 future
    expect(p.projected).toBe(Math.round(8 + 0.8 * 80));
    expect(p.needRate).toBeCloseTo(72 / 80);
    expect(p.reachable).toBe(true);
  });
  it("flags an unreachable target", () => {
    const ev = evaluateRun(inputs(30, Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, { workout: false }]))), cfg, dateForDay(31, cfg));
    expect(projectWins(ev, cfg, 80).reachable).toBe(false);
  });
});

describe("spend series", () => {
  it("lists each day's spend and projects the month-end pace", () => {
    const e = [sp("2026-11-02", 12), sp("2026-11-02", 3), sp("2026-11-04", 10)];
    const d = dailySpend(e, "2026-11-01", "2026-11-04");
    expect(d.map((x) => x.amount)).toEqual([0, 15, 0, 10]);
    expect(monthEndPace(25, "2026-11-05")).toBe(150); // $5/day × 30
  });
});

describe("HYSA path", () => {
  const dep = (date: string, amount: number, kind: HysaDeposit["kind"] = "payday"): HysaDeposit => ({ id: date, date, amount, kind, updatedAt: T });
  it("steps the balance by deposit date and projects future paydays", () => {
    const c = { ...cfg, paydays: ["2026-11-30", "2026-12-31"], paydayDeposit: 500 };
    const { actual, projected } = hysaPath([dep("2026-11-01", 125, "opening"), dep("2026-11-30", 500)], c, "2026-12-10", "2027-01-30");
    expect(actual).toEqual([
      { date: "2026-11-01", balance: 125 },
      { date: "2026-11-30", balance: 625 },
      { date: "2026-12-10", balance: 625 },
    ]);
    expect(projected.map((p) => [p.date, p.balance])).toEqual([
      ["2026-12-10", 625],
      ["2026-12-31", 1125],
      ["2027-01-30", 1125],
    ]);
  });
});

describe("daily metric + progress", () => {
  it("returns only days with a value", () => {
    const i = inputs(3, {}, { 1: { energy: 4 }, 3: { energy: 2 } });
    expect(dailyMetric(i, "energy", dateForDay(3, cfg), 7).map((x) => x.value)).toEqual([4, 2]);
  });
  it("counts today's settled habits", () => {
    const i = inputs(2);
    const today = dateForDay(3, cfg);
    i.days[today] = { date: today, habits: { workout: true, meals: false }, floorDay: false, appliesCount: 2, updatedAt: T, zeroSpend: true };
    const ev = evaluateRun(i, cfg, today);
    expect(dayProgress(ev, i, cfg, today)).toEqual({ done: 3, hit: 2, total: 6 });
  });
});
