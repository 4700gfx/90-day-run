import { describe, expect, it } from "vitest";
// @ts-expect-error: plain CommonJS module shared with the Vercel function
import serverMerge from "../../api/_lib/merge.js";
import { K, derive, mergeRemote, recordsFromLegacy, resetRunWrites, type Records } from "./records";

const { mergeChanges } = serverMerge as {
  mergeChanges: (e: Records, c: Records) => { merged: Records; writes: Records; rejected: string[] };
};

const legacy = {
  days: { "2026-10-10": { workout: true, closed: true }, "2026-11-02": { workout: true, read: true, apps: 3, spend: 8 } },
  hysa: [{ date: "2026-11-01", amt: 125 }],
  body: [],
  milestones: {},
  chapters: 4,
};

describe("records", () => {
  it("round-trips legacy data into runs, profile and settings", () => {
    const d = derive(recordsFromLegacy(legacy, 1000));
    expect(d.activeRunId).toBe("run-3");
    expect(d.runs["run-2"]!.archived).toBe(true);
    expect(Object.keys(d.runs["run-3"]!.days)).toHaveLength(0);
    expect(Object.keys(d.runs["run-1"]!.days)).toHaveLength(2);
    expect(d.runs["run-1"]!.archived).toBe(true);
    const r2 = d.runs["run-2"]!;
    expect(r2.days["2026-11-02"]!.habits.read).toBe(true);
    expect(r2.days["2026-11-02"]!.appliesCount).toBe(3);
    expect(r2.spend.map((e) => e.amount)).toEqual([8]);
    expect(r2.hysa[0]).toMatchObject({ amount: 125, kind: "opening" });
    expect(d.profileImported).toBe(false);
    expect(d.settings.theme).toBe("dark");
  });

  it("always has an active run, even with no data", () => {
    const d = derive(recordsFromLegacy(null, 1));
    expect(d.runs["run-3"]).toBeDefined();
    expect(Object.keys(d.runs["run-3"]!.days)).toHaveLength(0);
  });

  it("Nov 30 restart: Run 2 is archived, OSSU progress and collections carry over until Run 3 saves its own", () => {
    const base = recordsFromLegacy(legacy, 1000);
    const ossu = [{ id: "proj:midterm", kind: "project", track: "MIDTERM", title: "Midterm", done: true, week: 3, dueDay: 20 }];
    const recs: Records = {
      ...base,
      [K.ossu("run-2")]: { v: ossu, u: 2000 },
      [K.collection("run-2", "acct")]: { v: { id: "acct", status: "paid", updatedAt: "" }, u: 2000 },
    };
    const d = derive(recs);
    expect(d.activeRunId).toBe("run-3");
    expect(d.runs["run-2"]!.archived).toBe(true);
    expect(d.runs["run-2"]!.name).toBe("90-Day Run — Restart (Nov 2)");
    const r3 = d.runs["run-3"]!;
    expect(r3.ossu![0]!.done).toBe(true);
    // syllabus Week 3 Saturday is Sat Nov 21, which is Day -8 of a run whose Day 1 is Nov 30
    expect(r3.ossu![0]!.dueDay).toBe(-8);
    expect(r3.collections.acct!.status).toBe("paid");
    const own = derive({ ...recs, [K.ossu("run-3")]: { v: [{ ...ossu[0], done: false }], u: 3000 } });
    expect(own.runs["run-3"]!.ossu![0]!.done).toBe(false);
    // HYSA: Run 2's $125 opening carries into Run 3 as one unscored opening entry
    const carry = r3.hysa.find((h) => h.id === "carried-run-2")!;
    expect(carry).toMatchObject({ amount: 125, kind: "opening", date: "2026-11-29" });
    // editing it stores Run 3's own copy, which replaces the computed one
    const edited = derive({ ...recs, [K.hysa("run-3", "carried-run-2")]: { v: { ...carry, amount: 625 }, u: 4000 } });
    expect(edited.runs["run-3"]!.hysa.filter((h) => h.id === "carried-run-2").map((h) => h.amount)).toEqual([625]);
  });

  it("client merge: newer record wins per key, both directions", () => {
    const local: Records = { a: { v: "phone", u: 5 }, b: { v: "phone", u: 1 }, c: { v: "only-phone", u: 3 } };
    const remote: Records = { a: { v: "desk", u: 2 }, b: { v: "desk", u: 9 }, d: { v: "only-desk", u: 4 } };
    const { merged, localNewer } = mergeRemote(local, remote);
    expect(merged).toEqual({ a: { v: "phone", u: 5 }, b: { v: "desk", u: 9 }, c: { v: "only-phone", u: 3 }, d: { v: "only-desk", u: 4 } });
    expect(localNewer.sort()).toEqual(["a", "c"]);
  });

  it("edits to different days on two devices both survive (no whole-blob overwrite)", () => {
    const base = recordsFromLegacy(legacy, 1000);
    const phone = { ...base, [K.day("run-2", "2026-11-03")]: { v: { date: "2026-11-03", habits: { workout: true }, floorDay: false, appliesCount: 0, updatedAt: "" }, u: 2000 } };
    const desk = { ...base, [K.day("run-2", "2026-11-04")]: { v: { date: "2026-11-04", habits: { read: true }, floorDay: false, appliesCount: 0, updatedAt: "" }, u: 3000 } };
    const server1 = mergeChanges({}, phone).merged;
    const server2 = mergeChanges(server1, desk).merged;
    const phoneAfter = mergeRemote(phone, server2).merged;
    const days = Object.keys(derive(phoneAfter).runs["run-2"]!.days).sort();
    expect(days).toEqual(["2026-11-02", "2026-11-03", "2026-11-04"]);
  });
});

describe("server merge", () => {
  it("only writes records that are newer, and rejects malformed ones", () => {
    const existing: Records = { a: { v: 1, u: 10 } };
    const { merged, writes, rejected } = mergeChanges(existing, {
      a: { v: 2, u: 5 }, // older → ignored
      b: { v: 3, u: 1 }, // new → written
      "bad key!": { v: 4, u: 1 },
      c: { v: 5 } as unknown as Records[string], // no timestamp
    });
    expect(merged.a).toEqual({ v: 1, u: 10 });
    expect(Object.keys(writes)).toEqual(["b"]);
    expect(rejected.sort()).toEqual(["bad key!", "c"]);
  });
  it("a tie keeps the server copy", () => {
    expect(mergeChanges({ a: { v: "s", u: 7 } }, { a: { v: "c", u: 7 } }).writes).toEqual({});
  });
});

describe("reset run", () => {
  it("archives a full copy and blanks the active run, keeping OSSU and Run 1", () => {
    let recs = recordsFromLegacy(legacy, 1000);
    recs = {
      ...recs,
      [K.job("run-2", "j1")]: { v: { id: "j1", date: "2026-11-02", company: "Stripe", role: "SWE", source: "LinkedIn", status: "Applied", updatedAt: "" }, u: 2 },
      [K.ossu("run-2")]: { v: [{ id: "x", kind: "course", track: "JS", title: "X", done: true }], u: 2 },
      [K.milestones("run-2")]: { v: { a: true }, u: 2 },
    };
    const before = derive(recs);
    const writes = resetRunWrites(recs, before.runs["run-2"]!, "2026-11-20", "now", "t");
    const after = derive({ ...recs, ...Object.fromEntries(writes.map(([k, v]) => [k, { v, u: 99 }])) });
    const r2 = after.runs["run-2"]!;
    expect(Object.values(r2.days).every((d) => d.habits.read === undefined && d.appliesCount === 0)).toBe(true);
    expect(r2.spend.every((e) => e.deleted)).toBe(true);
    expect(r2.jobs.every((j) => j.deleted)).toBe(true);
    expect(r2.milestones).toEqual({});
    expect(r2.ossu?.[0]?.done).toBe(true); // kept
    const arch = after.runs["run-2-reset-20261120-t"]!;
    expect(arch.archived).toBe(true);
    expect(arch.days["2026-11-02"]!.habits.read).toBe(true);
    expect(arch.jobs.map((j) => j.company)).toEqual(["Stripe"]);
    expect(arch.milestones).toEqual({ a: true });
    expect(Object.keys(after.runs["run-1"]!.days)).toHaveLength(2); // Run 1 untouched
  });
});
