import { CHECKINS, type HabitId } from "../config/run.config";
import { milestoneTimeline, scorecards, type Scorecard } from "../engine/checkins";
import { clearedBy } from "../engine/collections";
import { diffDays, weekOf } from "../engine/dates";
import { tokenSummary } from "../engine/evaluate";
import { K } from "../store/records";
import { put } from "../store/store";
import { Card, fmtDate, money, shortHabit } from "./common";
import { StreakMap } from "./StreakMap";
import { HabitHeatmap, ScoreChart } from "./charts";
import { dayScores, habitWeekMatrix, projectWins, rolling, weekdayRates } from "../engine/trends";
import type { RunCtx } from "./useRun";

const ORDER: HabitId[] = ["workout", "spend", "hysa", "meals", "commit", "apply", "read"];
const KIND_LABEL = { money: "Money", book: "Book", checkin: "Check-in", school: "School", holiday: "Holiday", ossu: "OSSU project" } as const;

export function Run({ ctx, openDay }: { ctx: RunCtx; openDay: (d: string) => void }) {
  const { ev, cfg, stats, run, profile, settings, activeRunId } = ctx;
  const dayNow = Math.min(Math.max(ev.todayNum, 0), cfg.lengthDays);
  const tokens = tokenSummary(ev, cfg);
  const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);
  const cards = scorecards(ev, { ...ctx.inputs, collectionsClearedBy: (d) => clearedBy(run.collections, d) }, cfg, profile);
  const timeline = milestoneTimeline(cfg, profile, settings.book3, run.ossu);
  const nextId = timeline.find((m) => m.date >= ev.today && !run.milestones[m.id])?.id;
  const toggle = (id: string) => put(K.milestones(activeRunId), { ...run.milestones, [id]: !run.milestones[id] });
  const scores = dayScores(ev);
  const avg7 = rolling(scores.map((s) => (s.status === "OFF" || s.status === "PENDING" ? null : s.score)), 7);
  const matrix = habitWeekMatrix(ev, cfg);
  const dows = weekdayRates(ev);
  const target = CHECKINS[CHECKINS.length - 1]!.targets.wonDays;
  const proj = projectWins(ev, cfg, target);
  const nextCard = cards.find((c) => !c.unlocked);

  return (
    <div className="screen">
      <header className="dayhead">
        <div>
          <div className="eyebrow">The run so far</div>
          <h1 className="daynum">
            Day {dayNow} <span className="of">/ {cfg.lengthDays}</span>
          </h1>
        </div>
      </header>
      <section className="card hero" aria-label="Run summary">
        <div className="hero-main">
          <div className="hero-stat">
            <b className="mono">{stats.wonDays}</b>
            <span>days won</span>
          </div>
          <div className="hero-stat">
            <b className="mono">{stats.decidedDays ? pct(stats.winRate) : "—"}</b>
            <span>win rate</span>
          </div>
          <div className="hero-stat">
            <b className="mono">{stats.currentStreak}</b>
            <span>current streak</span>
          </div>
          <div className="hero-stat">
            <b className="mono">{stats.longestStreak}</b>
            <span>best streak</span>
          </div>
        </div>
        <div className="hero-proj">
          <div className="proj-track" aria-hidden="true">
            <span className="proj-won" style={{ width: `${(proj.won / cfg.lengthDays) * 100}%` }} />
            <span className="proj-ahead" style={{ left: `${(proj.won / cfg.lengthDays) * 100}%`, width: `${(Math.max(0, proj.projected - proj.won) / cfg.lengthDays) * 100}%` }} />
            <span className="proj-target" style={{ left: `${(target / cfg.lengthDays) * 100}%` }} />
          </div>
          <p className="proj-text">
            {proj.decided === 0 ? (
              <>Day 90 target: {target} won days. The projection starts after your first scored day.</>
            ) : (
              <>
                At your current pace you finish with <b>~{proj.projected} won days</b> ({target} is the Day 90 target).{" "}
                {proj.won >= target ? (
                  <span className="good-text">✓ Target already reached.</span>
                ) : proj.reachable ? (
                  <>
                    To hit it, win <b>{Math.ceil(target - proj.won)} of the {proj.remaining}</b> days left ({pct(proj.needRate)}).
                  </>
                ) : (
                  <span className="warn-text">The {target} target is out of reach; every won day from here still counts toward your best run.</span>
                )}
              </>
            )}
          </p>
          {nextCard && <p className="small">Next check-in: Day {nextCard.day} on {fmtDate(nextCard.date)}, in {diffDays(nextCard.date, ev.today)} days.</p>}
        </div>
      </section>

      <Card title="Daily score" right={<span className="small">Share of habits hit each day</span>}>
        <ScoreChart scores={scores} avg={avg7} lengthDays={cfg.lengthDays} onOpen={openDay} />
      </Card>

      <div className="scorecards">
        {cards.map((c) => (
          <ScorecardView key={c.day} card={c} today={ev.today} />
        ))}
      </div>

      <div className="cols">
        <div className="col">
          <Card title="Streak map" right={<span className="small">{stats.lostDays} lost</span>}>
            <StreakMap ctx={ctx} onOpen={openDay} />
          </Card>
          <Card title="Habit completion">
            <ul className="bars">
              {ORDER.map((h) => {
                const v = stats.habitPct[h];
                return (
                  <li key={h}>
                    <span className="lbl">{shortHabit[h]}</span>
                    <span className="track" aria-hidden="true">
                      <span style={{ width: `${(v ?? 0) * 100}%` }} />
                    </span>
                    <span className="mono val">{pct(v)}</span>
                  </li>
                );
              })}
            </ul>
            <p className="small">
              Share of decided days each habit was hit. Grace misses count as misses here; HYSA counts paydays only. Extended Grace: {tokens.remaining} of {tokens.total} tokens left.
            </p>
          </Card>
          <Card title="Habits by week">
            <HabitHeatmap matrix={matrix} order={ORDER.filter((h) => h !== "hysa")} currentWeek={weekOf(ev.todayNum)} />
          </Card>
          <Card title="Best and worst weekdays" right={<span className="small">won / decided</span>}>
            <ul className="bars dow">
              {dows.map((d) => {
                const worst = d.rate != null && d.decided >= 2 && d.rate === Math.min(...dows.filter((x) => x.rate != null && x.decided >= 2).map((x) => x.rate!));
                return (
                  <li key={d.dow} className={worst && d.rate! < 1 ? "weak" : ""}>
                    <span className="lbl">{d.label}</span>
                    <span className="track" aria-hidden="true">
                      <span style={{ width: `${(d.rate ?? 0) * 100}%` }} />
                    </span>
                    <span className="mono val">{d.decided ? `${d.won}/${d.decided}` : "—"}</span>
                  </li>
                );
              })}
            </ul>
            <p className="small">The weekday you lose most is where a Floor Day plan pays off. It's marked in amber once it has 2+ decided days.</p>
          </Card>
        </div>
        <Card title="Milestones" right={<span className="small">{timeline.filter((m) => m.checkable && run.milestones[m.id]).length} of {timeline.filter((m) => m.checkable).length} done</span>}>
          <ol className="timeline">
            {timeline.map((m) => {
              const done = !!run.milestones[m.id] || !!m.done;
              const past = m.date < ev.today;
              return (
                <li key={m.id} className={`tl-${m.kind}${done ? " done" : ""}${past && !done ? " past" : ""}${m.id === nextId ? " next" : ""}`}>
                  <span className="tl-date mono">{fmtDate(m.date, { month: "short", day: "numeric" })}</span>
                  <span className="tl-body">
                    <span className="tl-label">{m.label}</span>
                    <span className="tl-meta">
                      {KIND_LABEL[m.kind]}
                      {m.id === nextId && <b> · Next{diffDays(m.date, ev.today) > 0 ? ` in ${diffDays(m.date, ev.today)}d` : " · today"}</b>}
                    </span>
                  </span>
                  {m.checkable ? (
                    <button className={`tl-check ${done ? "on" : ""}`} aria-pressed={done} aria-label={`${done ? "Mark not done" : "Mark done"}: ${m.label}`} onClick={() => toggle(m.id)}>
                      {done ? "✓" : ""}
                    </button>
                  ) : (
                    <span className="tl-check static" aria-hidden="true" />
                  )}
                </li>
              );
            })}
          </ol>
          {profile.moneyMilestones.length === 0 && <p className="small">Import your profile in Settings to add your money milestones.</p>}
          {!timeline.some((m) => m.kind === "ossu") && <p className="small">OSSU projects appear here once they are assigned to a week in Learn.</p>}
        </Card>
      </div>
    </div>
  );
}

function ScorecardView({ card, today }: { card: Scorecard; today: string }) {
  const days = diffDays(card.date, today);
  return (
    <section className={`card scorecard ${card.unlocked ? "open" : "locked"}`} aria-label={`Day ${card.day} check-in`}>
      <div className="card-head">
        <h2>
          Day {card.day} <span className="small">{fmtDate(card.date, { month: "short", day: "numeric" })}</span>
        </h2>
        {card.unlocked ? (
          <span className={`tag ${card.metCount === card.metrics.length ? "t-good" : "t-warn"}`}>
            {card.metCount}/{card.metrics.length} met
          </span>
        ) : (
          <span className="tag t-muted">Unlocks in {days}d</span>
        )}
      </div>
      <ul className="metrics">
        {card.metrics.map((m) => {
          const fmt = (v: number) => (m.money ? money(v) : String(v));
          const ratio = m.actual == null ? 0 : Math.min(1, m.actual / Math.max(1, m.target));
          return (
            <li key={m.id}>
              <span className="m-label">
                {m.met === true && <span className="good-text" aria-label="met">✓ </span>}
                {m.met === false && <span className="bad-text" aria-label="missed">✗ </span>}
                {m.label}
              </span>
              <span className="mono m-val">
                {m.actual == null ? "—" : fmt(m.actual)} <span className="small">/ {fmt(m.target)}</span>
              </span>
              <span className={`m-bar ${m.met === false ? "miss" : ""}`} aria-hidden="true">
                <span style={{ width: `${ratio * 100}%` }} />
              </span>
            </li>
          );
        })}
      </ul>
      {!card.unlocked && <p className="small">Showing progress so far. Final score locks in on {fmtDate(card.date)}.</p>}
    </section>
  );
}
