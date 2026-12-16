import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { HabitId } from "../config/run.config";
import type { BalancePoint, DayScore, HeatCell } from "../engine/trends";
import { diffDays } from "../engine/dates";
import { fmtDate, money, shortHabit } from "./common";

// ---------------------------------------------------------------- shared frame

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(320);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const niceMax = (v: number) => {
  if (v <= 0) return 100;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => n <= s) ?? 10;
  return step * p;
};
const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);
const short = (d: string) => fmtDate(d, { month: "short", day: "numeric" });
const linePath = (pts: [number, number][]) => pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");

/** Tooltip box clamped inside the chart width. */
function Tip({ x, W, children }: { x: number; W: number; children: ReactNode }) {
  return (
    <div className="tip" style={{ left: Math.min(W - 160, Math.max(0, x - 80)) }} role="status">
      {children}
    </div>
  );
}

function TableView({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="tableview">
      <summary>Show as table</summary>
      <div className="tablescroll">
        <table className="ttable">
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} className={j ? "mono" : undefined}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** Vertical fade from the accent to transparent, for area fills. */
function AreaGrad({ id, tone = "accent" }: { id: string; tone?: "accent" | "warn" }) {
  return (
    <defs>
      <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0%" className={`grad-${tone}`} stopOpacity={0.32} />
        <stop offset="100%" className={`grad-${tone}`} stopOpacity={0} />
      </linearGradient>
    </defs>
  );
}

// ---------------------------------------------------------------- month-to-date spend

export interface MtdPoint {
  date: string;
  day: number;
  spent: number;
  allowance: number;
}

/**
 * Month-to-date spend (solid area) against the allowance line ($/day × day, dashed), with a
 * dotted pace line from today to month end. One y-axis, direct labels, crosshair tooltip.
 */
export function MtdChart({ points, monthDays, daily }: { points: MtdPoint[]; monthDays: number; daily: number }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const gid = useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const H = 200;
  const pad = { l: 44, r: 78, t: 16, b: 24 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const last = points[points.length - 1];
  const pace = last && last.day < monthDays ? (last.spent / last.day) * monthDays : null;
  const yMax = niceMax(Math.max(daily * monthDays, pace ?? 0, ...points.map((p) => p.spent)));
  const x = (day: number) => pad.l + ((day - 1) / Math.max(1, monthDays - 1)) * iw;
  const y = (v: number) => pad.t + ih - (v / yMax) * ih;
  const ticks = [0, yMax / 2, yMax];
  const pts = points.map((p) => [x(p.day), y(p.spent)] as [number, number]);
  const area = pts.length ? `${linePath(pts)}L${pts[pts.length - 1]![0].toFixed(1)},${y(0)}L${pts[0]![0].toFixed(1)},${y(0)}Z` : "";
  const hp = hover != null ? points[hover] : null;
  const over = last ? last.spent > last.allowance : false;
  // Keep the end labels from colliding with each other.
  const allowY = y(daily * monthDays) + 4;
  const paceY = pace != null ? Math.abs(y(pace) + 4 - allowY) < 14 ? (y(pace) + 4 < allowY ? allowY - 14 : allowY + 14) : y(pace) + 4 : 0;

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    if (!points.length) return;
    const r = e.currentTarget.getBoundingClientRect();
    const day = 1 + ((e.clientX - r.left) / r.width) * (monthDays - 1);
    setHover(Math.max(0, Math.min(points.length - 1, Math.round(day) - 1)));
  };

  return (
    <div className="chart" ref={ref}>
      <svg width={W} height={H} role="img" aria-label={last ? `Month-to-date spend ${money(last.spent)} against an allowance of ${money(last.allowance)} through ${fmtDate(last.date)}` : "No spend this month yet"}>
        <AreaGrad id={gid} tone={over ? "warn" : "accent"} />
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={pad.l + iw} y1={y(t)} y2={y(t)} className="grid" />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="axis">
              {money(t)}
            </text>
          </g>
        ))}
        {[1, 8, 15, 22, 29].filter((d) => d <= monthDays).map((d) => (
          <text key={d} x={x(d)} y={H - 6} textAnchor="middle" className="axis">
            {d}
          </text>
        ))}
        <line x1={x(1)} y1={y(daily)} x2={x(monthDays)} y2={y(daily * monthDays)} className="ref" />
        <text x={x(monthDays) + 6} y={allowY} className="dlabel muted">
          Allowed
        </text>
        {points.length > 0 && (
          <>
            <path d={area} fill={`url(#${gid})`} />
            <path d={linePath(pts)} className={`line ${over ? "warn" : ""}`} />
            {pace != null && (
              <>
                <line x1={x(last!.day)} y1={y(last!.spent)} x2={x(monthDays)} y2={y(pace)} className="pace" />
                <text x={x(monthDays) + 6} y={paceY} className="dlabel muted">
                  Pace {money(Math.round(pace))}
                </text>
              </>
            )}
            <circle cx={x(last!.day)} cy={y(last!.spent)} r={4.5} className={`dot ${over ? "warn" : ""}`} />
            <text x={x(last!.day)} y={y(last!.spent) - 10} textAnchor="middle" className="dlabel">
              {money(last!.spent)}
            </text>
          </>
        )}
        {hp && (
          <g pointerEvents="none">
            <line x1={x(hp.day)} x2={x(hp.day)} y1={pad.t} y2={pad.t + ih} className="cross" />
            <circle cx={x(hp.day)} cy={y(hp.allowance)} r={3.5} className="dot ghost" />
            <circle cx={x(hp.day)} cy={y(hp.spent)} r={4.5} className="dot" />
          </g>
        )}
        <rect x={pad.l} y={pad.t} width={iw} height={ih} fill="transparent" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} />
      </svg>
      {hp && (
        <Tip x={x(hp.day)} W={W}>
          <b>{fmtDate(hp.date)}</b>
          <span>That day {money(Math.round((hp.spent - (points[hover! - 1]?.spent ?? 0)) * 100) / 100)}</span>
          <span>Month to date {money(hp.spent)}</span>
          <span>Allowed {money(hp.allowance)}</span>
          <span className={hp.spent > hp.allowance ? "bad-text" : "good-text"}>
            {hp.spent > hp.allowance ? `✗ Over by ${money(hp.spent - hp.allowance)}` : `✓ ${money(hp.allowance - hp.spent)} under`}
          </span>
        </Tip>
      )}
      <div className="legend-row" aria-hidden="true">
        <span><i className="sw line" />Spent</span>
        <span><i className="sw dash" />Allowed ({money(daily)}/day)</span>
        {pace != null && <span><i className="sw dot3" />Pace to month end</span>}
      </div>
      <TableView head={["Date", "Spent to date", "Allowed to date"]} rows={points.map((p) => [short(p.date), money(p.spent), money(p.allowance)])} />
    </div>
  );
}

// ---------------------------------------------------------------- daily spend bars

/** Each day's spend as a bar, with the daily allowance as a dashed reference. */
export function DailySpendBars({ days, monthDays, daily }: { days: { date: string; day: number; amount: number }[]; monthDays: number; daily: number }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = 110;
  const pad = { l: 44, r: 10, t: 10, b: 20 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const yMax = niceMax(Math.max(daily * 2, ...days.map((d) => d.amount)));
  const slot = iw / monthDays;
  const bw = Math.max(2, slot - 2);
  const x = (day: number) => pad.l + (day - 1) * slot + (slot - bw) / 2;
  const y = (v: number) => pad.t + ih - (v / yMax) * ih;
  const zero = days.filter((d) => d.amount === 0).length;
  const hd = hover != null ? days[hover] : null;
  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.floor(((e.clientX - r.left) / r.width) * monthDays);
    setHover(i >= 0 && i < days.length ? i : null);
  };
  return (
    <div className="chart" ref={ref}>
      <svg width={W} height={H} role="img" aria-label={`Daily spend: ${zero} zero-spend days of ${days.length} so far`}>
        {[0, yMax].map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={pad.l + iw} y1={y(t)} y2={y(t)} className="grid" />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="axis">
              {money(t)}
            </text>
          </g>
        ))}
        {days.map((d, i) =>
          d.amount > 0 ? (
            <rect key={d.date} x={x(d.day)} y={y(d.amount)} width={bw} height={Math.max(2, y(0) - y(d.amount))} rx={Math.min(3, bw / 2)} className={`bar ${d.amount > daily ? "hi" : ""} ${hover === i ? "on" : ""}`} />
          ) : (
            <circle key={d.date} cx={x(d.day) + bw / 2} cy={y(0) - 3} r={1.6} className="zero" />
          ),
        )}
        <line x1={pad.l} x2={pad.l + iw} y1={y(daily)} y2={y(daily)} className="ref" />
        {[1, 15, monthDays].map((d) => (
          <text key={d} x={x(d) + bw / 2} y={H - 4} textAnchor="middle" className="axis">
            {d}
          </text>
        ))}
        <rect x={pad.l} y={pad.t} width={iw} height={ih} fill="transparent" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} />
      </svg>
      {hd && (
        <Tip x={x(hd.day)} W={W}>
          <b>{fmtDate(hd.date)}</b>
          <span>{hd.amount === 0 ? "Zero-spend day" : `Spent ${money(hd.amount)}`}</span>
        </Tip>
      )}
      <div className="legend-row" aria-hidden="true">
        <span><i className="sw bar" />Under {money(daily)}</span>
        <span><i className="sw bar hi" />Over {money(daily)}</span>
        <span><i className="sw zero" />Zero-spend</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- weekly / daily trend

export interface TrendPoint {
  date: string;
  value: number;
  note?: string;
}

/**
 * One series over time: area fill, optional shaded band, target line and trailing average,
 * first/last date ticks, crosshair tooltip with change from the previous point, table view.
 */
export function TrendChart({
  points,
  unit,
  band,
  target,
  label,
  avgWindow,
  domain,
  height = 150,
  decimals = 1,
}: {
  points: TrendPoint[];
  unit: string;
  band?: [number, number];
  target?: number;
  label: string;
  /** Draw a trailing average over this many points. */
  avgWindow?: number;
  /** Fixed y-range (e.g. energy 1–5). */
  domain?: [number, number];
  height?: number;
  decimals?: number;
}) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const gid = useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  if (points.length === 0) return <p className="small empty">No {label.toLowerCase()} entries yet.</p>;
  const H = height;
  const pad = { l: 44, r: 30, t: 18, b: 22 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  let lo: number;
  let hi: number;
  if (domain) [lo, hi] = domain;
  else {
    const vals = [...points.map((p) => p.value), ...(band ?? []), ...(target != null ? [target] : [])];
    lo = Math.min(...vals);
    hi = Math.max(...vals);
    const spanPad = Math.max(0.5, (hi - lo) * 0.15);
    lo = Math.floor((lo - spanPad) * 2) / 2;
    hi = Math.ceil((hi + spanPad) * 2) / 2;
  }
  // x by date so uneven gaps (a missed weigh-in) show as gaps.
  const d0 = points[0]!.date;
  const span = Math.max(1, diffDays(points[points.length - 1]!.date, d0));
  const x = (i: number) => (points.length === 1 ? pad.l + iw / 2 : pad.l + (diffDays(points[i]!.date, d0) / span) * iw);
  const y = (v: number) => pad.t + ih - ((v - lo) / (hi - lo)) * ih;
  const pts = points.map((p, i) => [x(i), y(p.value)] as [number, number]);
  const area = `${linePath(pts)}L${pts[pts.length - 1]![0].toFixed(1)},${y(lo)}L${pts[0]![0].toFixed(1)},${y(lo)}Z`;
  const avg = avgWindow
    ? points.map((_, i) => {
        const xs = points.slice(Math.max(0, i - avgWindow + 1), i + 1).map((p) => p.value);
        return [x(i), y(xs.reduce((a, b) => a + b, 0) / xs.length)] as [number, number];
      })
    : null;
  const last = points[points.length - 1]!;
  const hp = hover != null ? points[hover] : null;
  const fmtV = (v: number) => `${Number.isInteger(v) ? v : v.toFixed(decimals)}${unit}`;
  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left + (pad.l - 8);
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    setHover(best);
  };
  const prev = hover != null && hover > 0 ? points[hover - 1] : null;
  const ticks = domain && hi - lo <= 4 ? Array.from({ length: hi - lo + 1 }, (_, i) => lo + i) : [lo, (lo + hi) / 2, hi];
  return (
    <div className="chart" ref={ref}>
      <svg width={W} height={H} role="img" aria-label={`${label}: latest ${fmtV(last.value)} on ${fmtDate(last.date)}, ${points.length} entries`}>
        <AreaGrad id={gid} />
        {band && <rect x={pad.l} width={iw} y={y(band[1])} height={y(band[0]) - y(band[1])} className="band" />}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={pad.l + iw} y1={y(t)} y2={y(t)} className="grid" />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="axis">
              {fmtV(Math.round(t * 10) / 10)}
            </text>
          </g>
        ))}
        {target != null && (
          <>
            <line x1={pad.l} x2={pad.l + iw} y1={y(target)} y2={y(target)} className="ref" />
            <text x={pad.l + iw} y={y(target) - 5} textAnchor="end" className="dlabel muted small-label">
              Target {fmtV(target)}
            </text>
          </>
        )}
        {band && (
          <text x={pad.l + 6} y={y(band[0]) - 5} className="dlabel muted small-label">
            Hold {band[0]}–{band[1]}
          </text>
        )}
        {points.length > 1 && <path d={area} fill={`url(#${gid})`} />}
        {avg && points.length > 2 && <path d={linePath(avg)} className="avgline" />}
        <path d={linePath(pts)} className={`line ${avg ? "thin" : ""}`} />
        {points.map((p, i) => (
          <circle key={p.date} cx={x(i)} cy={y(p.value)} r={i === points.length - 1 || hover === i ? 4.5 : points.length > 20 ? 0 : 3} className="dot" />
        ))}
        <text x={x(points.length - 1)} y={y(last.value) - 10} textAnchor="middle" className="dlabel">
          {fmtV(last.value)}
        </text>
        {points.length > 1 && (
          <>
            <text x={pad.l} y={H - 4} className="axis">
              {short(points[0]!.date)}
            </text>
            <text x={pad.l + iw} y={H - 4} textAnchor="end" className="axis">
              {short(last.date)}
            </text>
          </>
        )}
        {hp && <line x1={x(hover!)} x2={x(hover!)} y1={pad.t} y2={pad.t + ih} className="cross" pointerEvents="none" />}
        <rect x={pad.l - 8} y={pad.t} width={iw + 16} height={ih} fill="transparent" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} />
      </svg>
      {hp && (
        <Tip x={x(hover!)} W={W}>
          <b>{fmtDate(hp.date)}</b>
          <span>{fmtV(hp.value)}</span>
          {prev && (
            <span className={hp.value === prev.value ? "small" : "small"}>
              {hp.value === prev.value ? "No change" : `${hp.value > prev.value ? "+" : "−"}${fmtV(Math.abs(Math.round((hp.value - prev.value) * 10) / 10))} vs ${short(prev.date)}`}
            </span>
          )}
          {hp.note && <span className="small">{hp.note}</span>}
        </Tip>
      )}
      {avg && points.length > 2 && (
        <div className="legend-row" aria-hidden="true">
          <span><i className="sw line" />{label}</span>
          <span><i className="sw avg" />{avgWindow}-day average</span>
        </div>
      )}
      <TableView head={["Date", label]} rows={points.map((p) => [short(p.date), `${fmtV(p.value)}${p.note ? ` (${p.note})` : ""}`])} />
    </div>
  );
}

// ---------------------------------------------------------------- daily score

/**
 * Every day of the run as a slot: bar height = share of habits hit, colored by the day's result,
 * with a 7-day average line. Future days are empty slots so the run's length stays visible.
 */
export function ScoreChart({ scores, avg, lengthDays, onOpen }: { scores: DayScore[]; avg: (number | null)[]; lengthDays: number; onOpen?: (date: string) => void }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = 170;
  const pad = { l: 38, r: 8, t: 12, b: 22 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const slot = iw / lengthDays;
  const gap = slot > 6 ? 2 : 1;
  const bw = Math.max(1.5, slot - gap);
  const x = (n: number) => pad.l + (n - 1) * slot + (slot - bw) / 2;
  const y = (v: number) => pad.t + ih - v * ih;
  const avgPts: [number, number][] = [];
  scores.forEach((s, i) => {
    const a = avg[i];
    if (a != null && s.status !== "OFF") avgPts.push([x(s.dayNum) + bw / 2, y(a)]);
  });
  const hs = hover != null ? scores.find((s) => s.dayNum === hover) : null;
  const ha = hs ? avg[scores.indexOf(hs)] : null;
  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const n = Math.floor(((e.clientX - r.left) / r.width) * lengthDays) + 1;
    setHover(n >= 1 && n <= scores.length ? n : null);
  };
  const cls = (s: DayScore) => (s.status === "WON" ? (s.floor ? "won floor" : "won") : s.status === "LOST" ? "lost" : s.status === "OFF" ? "off" : "pending");
  const latest = [...avg].reverse().find((a) => a != null) ?? null;
  return (
    <div className="chart" ref={ref}>
      <svg width={W} height={H} role="img" aria-label={`Daily habit score for ${scores.length} days. 7-day average ${pct(latest)}.`}>
        {[0, 0.5, 1].map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={pad.l + iw} y1={y(t)} y2={y(t)} className="grid" />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="axis">
              {pct(t)}
            </text>
          </g>
        ))}
        {Array.from({ length: Math.ceil(lengthDays / 7) - 1 }, (_, w) => (
          <line key={w} x1={pad.l + (w + 1) * 7 * slot} x2={pad.l + (w + 1) * 7 * slot} y1={pad.t} y2={pad.t + ih} className="grid faint" />
        ))}
        {scores.length < lengthDays && <rect x={pad.l + scores.length * slot} y={pad.t} width={(lengthDays - scores.length) * slot} height={ih} rx={4} className="slot" />}
        {scores.map((s) =>
          s.status === "PENDING" ? (
            <rect key={s.date} x={x(s.dayNum) + 0.5} y={y(1) + 0.5} width={Math.max(1, bw - 1)} height={ih - 1} rx={Math.min(2, bw / 2)} className="sbar pending" />
          ) : s.score == null ? (
            <rect key={s.date} x={x(s.dayNum)} y={y(0) - 2} width={bw} height={2} className={`sbar ${cls(s)}`} />
          ) : (
            <rect key={s.date} x={x(s.dayNum)} y={y(s.score)} width={bw} height={Math.max(2, y(0) - y(s.score))} rx={Math.min(2, bw / 2)} className={`sbar ${cls(s)} ${hover === s.dayNum ? "on" : ""}`} />
          ),
        )}
        {avgPts.length > 1 && <path d={linePath(avgPts)} className="avgline" />}
        {[1, 30, 60, 90].filter((n) => n <= lengthDays).map((n) => (
          <text key={n} x={x(n) + bw / 2} y={H - 5} textAnchor="middle" className="axis">
            D{n}
          </text>
        ))}
        <rect
          x={pad.l}
          y={pad.t}
          width={iw}
          height={ih}
          fill="transparent"
          style={{ cursor: onOpen ? "pointer" : undefined }}
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
          onClick={() => hs && onOpen?.(hs.date)}
        />
      </svg>
      {hs && (
        <Tip x={x(hs.dayNum)} W={W}>
          <b>
            Day {hs.dayNum} · {short(hs.date)}
          </b>
          <span>
            {hs.status === "WON" ? (hs.floor ? "✓ Won (Floor Day)" : "✓ Won") : hs.status === "LOST" ? "✗ Lost" : hs.status === "OFF" ? "☆ Day off" : "… In progress"}
          </span>
          {hs.total > 0 && (
            <span>
              {hs.hits} of {hs.total} habits hit
            </span>
          )}
          {ha != null && <span className="small">7-day avg {pct(ha)}</span>}
          {onOpen && <span className="small">Tap to open</span>}
        </Tip>
      )}
      <div className="legend-row" aria-hidden="true">
        <span><i className="sw won" />Won</span>
        <span><i className="sw floor" />Floor Day</span>
        <span><i className="sw lost" />Lost</span>
        <span><i className="sw avg" />7-day average</span>
      </div>
      <TableView
        head={["Day", "Date", "Result", "Habits hit"]}
        rows={scores.map((s) => [s.dayNum, short(s.date), s.status === "WON" ? (s.floor ? "Won (floor)" : "Won") : s.status === "LOST" ? "Lost" : s.status === "OFF" ? "Day off" : "In progress", s.total ? `${s.hits}/${s.total}` : "—"])}
      />
    </div>
  );
}

// ---------------------------------------------------------------- habit × week heatmap

/** Completion rate per habit per run week, one sequential hue (darker = more consistent). */
export function HabitHeatmap({ matrix, order, currentWeek }: { matrix: Record<HabitId, HeatCell[]>; order: HabitId[]; currentWeek: number }) {
  const [tip, setTip] = useState<{ h: HabitId; w: number } | null>(null);
  const weeks = matrix[order[0]!]?.length ?? 0;
  const cell = tip ? matrix[tip.h][tip.w] : null;
  return (
    <div className="heat">
      <div className="heat-grid" style={{ gridTemplateColumns: `64px repeat(${weeks}, minmax(0, 1fr))` }} role="table" aria-label="Habit completion by week">
        <div role="row" className="heat-row">
          <span role="columnheader" />
          {Array.from({ length: weeks }, (_, w) => (
            <span key={w} role="columnheader" className={`heat-wk ${w + 1 === currentWeek ? "now" : ""}`}>
              {w + 1}
            </span>
          ))}
        </div>
        {order.map((h) => (
          <div role="row" className="heat-row" key={h}>
            <span role="rowheader" className="heat-lbl">
              {shortHabit[h]}
            </span>
            {matrix[h].map((c, w) => (
              <button
                key={w}
                role="cell"
                className={`heat-cell ${c.rate == null ? "empty" : ""} ${w + 1 === currentWeek ? "now" : ""}`}
                style={c.rate == null ? undefined : { ["--r" as string]: `${Math.round(18 + c.rate * 82)}%` }}
                aria-label={`${shortHabit[h]}, week ${w + 1}: ${c.rate == null ? "no data" : `${c.hit} of ${c.total} days (${pct(c.rate)})`}`}
                onPointerEnter={() => setTip({ h, w })}
                onFocus={() => setTip({ h, w })}
                onPointerLeave={() => setTip(null)}
                onBlur={() => setTip(null)}
                onClick={() => setTip({ h, w })}
              >
                {c.rate === 1 ? <span aria-hidden="true">✓</span> : null}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="heat-foot">
        <span className="small" role="status">
          {tip && cell ? (cell.rate == null ? `${shortHabit[tip.h]} · Week ${tip.w + 1}: no data yet` : `${shortHabit[tip.h]} · Week ${tip.w + 1}: ${cell.hit} of ${cell.total} days (${pct(cell.rate)})`) : "Tap a cell for details. ✓ = every day hit."}
        </span>
        <span className="heat-scale" aria-hidden="true">
          0%
          <i />
          100%
        </span>
      </div>
      <TableView
        head={["Habit", ...Array.from({ length: weeks }, (_, w) => `W${w + 1}`)]}
        rows={order.map((h) => [shortHabit[h], ...matrix[h].map((c) => pct(c.rate))])}
      />
    </div>
  );
}

// ---------------------------------------------------------------- HYSA balance

/** HYSA balance as a step line, the scheduled deposits as a dashed projection, and the target. */
export function BalanceChart({ actual, projected, start, end, target, stretch, milestone }: { actual: BalancePoint[]; projected: BalancePoint[]; start: string; end: string; target: number; stretch?: number; milestone?: { label: string; amount: number } }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const gid = useId().replace(/:/g, "");
  const [hover, setHover] = useState<BalancePoint | null>(null);
  const H = 170;
  const pad = { l: 50, r: 70, t: 14, b: 22 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const all = [...actual, ...projected];
  const yMax = niceMax(Math.max(target, ...all.map((p) => p.balance)) * 1.05);
  const span = Math.max(1, diffDays(end, start));
  const x = (d: string) => pad.l + (Math.min(span, Math.max(0, diffDays(d, start))) / span) * iw;
  const y = (v: number) => pad.t + ih - (v / yMax) * ih;
  // Step paths: hold the previous balance until the next deposit date.
  const step = (ps: BalancePoint[], from = 0): [number, number][] => {
    const out: [number, number][] = [];
    let prev = from;
    ps.forEach((p, i) => {
      if (i) out.push([x(p.date), y(prev)]);
      out.push([x(p.date), y(p.balance)]);
      prev = p.balance;
    });
    return out;
  };
  const a = actual.length ? [{ date: start, balance: 0 }, ...actual] : [];
  const aPts = step(a);
  const pPts = step(projected);
  const area = aPts.length ? `${linePath(aPts)}L${aPts[aPts.length - 1]![0]},${y(0)}L${aPts[0]![0]},${y(0)}Z` : "";
  const endBal = projected[projected.length - 1]?.balance ?? actual[actual.length - 1]?.balance ?? 0;
  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left + pad.l;
    let best: BalancePoint | null = null;
    for (const p of all) if (!best || Math.abs(x(p.date) - px) < Math.abs(x(best.date) - px)) best = p;
    setHover(best);
  };
  return (
    <div className="chart" ref={ref}>
      <svg width={W} height={H} role="img" aria-label={`HYSA balance ${money(actual[actual.length - 1]?.balance ?? 0)}; on schedule it reaches ${money(endBal)} by ${fmtDate(end)} against a ${money(target)} target`}>
        <AreaGrad id={gid} />
        {[0, yMax / 2, yMax].map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={pad.l + iw} y1={y(t)} y2={y(t)} className="grid" />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="axis">
              {money(t)}
            </text>
          </g>
        ))}
        <line x1={pad.l} x2={pad.l + iw} y1={y(target)} y2={y(target)} className="ref" />
        <text x={pad.l + iw + 6} y={y(target) + 4} className="dlabel muted">
          Target
        </text>
        {milestone && milestone.amount < yMax && (
          <>
            <line x1={pad.l} x2={pad.l + iw} y1={y(milestone.amount)} y2={y(milestone.amount)} className="grid milestone" />
            {Math.abs(y(milestone.amount) - y(target)) > 14 && (
              <text x={pad.l + iw + 6} y={y(milestone.amount) + 4} className="dlabel muted">
                ◆ {money(milestone.amount)}
              </text>
            )}
          </>
        )}
        {stretch && stretch <= yMax && Math.abs(y(stretch) - y(target)) > 14 && (
          <text x={pad.l + iw + 6} y={y(stretch) + 4} className="dlabel muted">
            Stretch
          </text>
        )}
        {area && <path d={area} fill={`url(#${gid})`} />}
        {aPts.length > 1 && <path d={linePath(aPts)} className="line" />}
        {pPts.length > 1 && <path d={linePath(pPts)} className="proj" />}
        {actual.length > 0 && <circle cx={x(actual[actual.length - 1]!.date)} cy={y(actual[actual.length - 1]!.balance)} r={4.5} className="dot" />}
        {projected.length > 1 && (
          <>
            <circle cx={x(projected[projected.length - 1]!.date)} cy={y(endBal)} r={3.5} className="dot ghost" />
            <text x={x(projected[projected.length - 1]!.date) - 8} y={Math.abs(y(endBal) - y(target)) < 16 && endBal < target ? y(endBal) + 16 : y(endBal) - 9} textAnchor="end" className="dlabel">
              {money(endBal)}
            </text>
          </>
        )}
        <text x={pad.l} y={H - 4} className="axis">
          {short(start)}
        </text>
        <text x={pad.l + iw} y={H - 4} textAnchor="end" className="axis">
          {short(end)}
        </text>
        {hover && <line x1={x(hover.date)} x2={x(hover.date)} y1={pad.t} y2={pad.t + ih} className="cross" pointerEvents="none" />}
        <rect x={pad.l} y={pad.t} width={iw} height={ih} fill="transparent" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} />
      </svg>
      {hover && (
        <Tip x={x(hover.date)} W={W}>
          <b>{fmtDate(hover.date)}</b>
          <span>
            {hover.projected ? "Scheduled: " : ""}
            {money(hover.balance)}
          </span>
          <span className="small">{hover.balance >= target ? "✓ At or above target" : `${money(target - hover.balance)} to target`}</span>
        </Tip>
      )}
      <div className="legend-row" aria-hidden="true">
        <span><i className="sw line" />Saved</span>
        <span><i className="sw dot3" />On schedule</span>
        <span><i className="sw dash" />Day 90 target</span>
      </div>
      <TableView head={["Date", "Balance"]} rows={all.map((p) => [`${short(p.date)}${p.projected ? " (scheduled)" : ""}`, money(p.balance)])} />
    </div>
  );
}

// ---------------------------------------------------------------- progress ring

/** Small ring: `done` of `total` settled, with `hit` shown as the filled part. */
export function Ring({ hit, done, total, size = 58 }: { hit: number; done: number; total: number; size?: number }) {
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  const f = total ? hit / total : 0;
  const m = total ? (done - hit) / total : 0;
  return (
    <svg className="ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${done} of ${total} habits logged, ${hit} hit`}>
      <circle cx={size / 2} cy={size / 2} r={r} className="ring-track" />
      {m > 0 && <circle cx={size / 2} cy={size / 2} r={r} className="ring-miss" strokeDasharray={`${c * m} ${c}`} strokeDashoffset={-c * f} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
      {f > 0 && <circle cx={size / 2} cy={size / 2} r={r} className="ring-hit" strokeDasharray={`${c * f} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
      <text x="50%" y="50%" dy="0.35em" textAnchor="middle" className="ring-text">
        {done}/{total}
      </text>
    </svg>
  );
}
