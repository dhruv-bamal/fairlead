import { compare, ENOUGH, ROLE_FAMILIES, ROUND_KINDS, STEPS, WAIT_DAYS, type Analytics, type Group, type performance, type Rate, type Week } from "@fairlead/core";
import clsx from "clsx";
import Link from "next/link";
import type { ReactNode } from "react";
import { dayLabel } from "@/lib/format";
import { Page } from "./ui";

const percent = (n: number) => `${Math.round(n * 100)}%`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function AnalyticsView({ a, rounds }: { a: Analytics; rounds: ReturnType<typeof performance> }) {
  const { totals: t } = a;
  const tiles = [
    ["Found", t.found, t.withdrawn ? `${t.withdrawn} withdrawn` : null], ["Applied", t.applied, `${a.week.applied} in the last 7 days`], ["Answers", t.answers, t.rejections ? plural(t.rejections, "rejection") : null],
    ["Interviews", t.interviews, null], ["Offers", t.offers, null],
  ] as const;
  const roles = a.roles.map((g) => ({ ...g, name: ROLE_FAMILIES[g.key as keyof typeof ROLE_FAMILIES] ?? "Other roles" }));
  return (
    <Page title="Analytics">
      <div className="mx-auto max-w-5xl space-y-9 p-6">
        <section aria-label="Totals" className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-5">
          {tiles.map(([label, value, note]) => <div key={label} className="bg-panel p-4"><p className="text-muted">{label}</p><p className="mt-1 text-2xl font-semibold">{value}</p>{note && <p className="mt-1 text-xs text-muted">{note}</p>}</div>)}
        </section>

        <Block title="What stands out">
          {a.insights.length > 0
            ? <ul className="divide-y divide-line rounded-lg border border-line bg-panel">{a.insights.map((i) => <li key={i.text} className="flex items-baseline justify-between gap-6 px-4 py-3"><span className="max-w-[75ch] leading-relaxed">{i.text}</span>{i.href && <Link href={i.href} className="shrink-0 text-accent underline underline-offset-2">Open</Link>}</li>)}</ul>
            : <p className="text-muted">Nothing yet. A conclusion appears here only when enough has happened to support it.</p>}
        </Block>

        <div className="grid gap-9 lg:grid-cols-2">
          <Block title="How far jobs get"><Funnel steps={a.funnel} /></Block>
          <Block title="Last eight weeks"><Trend weeks={a.trend} /></Block>
        </div>

        {t.applied === 0 && <Block title="Rates and comparisons"><p className="text-muted">These start with your first application. Move a job to Applied on the board, or confirm an application email in your inbox.</p></Block>}
        {t.applied > 0 && <><Block title="Rates" note={`From the ${plural(a.mature, "application")} sent at least ${WAIT_DAYS} days ago, so new ones do not pull the numbers down. Percentages need ${ENOUGH}.`}>
          <dl className="grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2">
            <Share label="Got any answer" rate={a.rates.answered} /><Share label="Got a positive reply or a test" rate={a.rates.positive} />
            <Share label="Led to an interview" rate={a.rates.interview} /><Share label="Interviews that led to an offer" rate={a.rates.offer} />
          </dl>
        </Block>

        <Block title="By kind of role"><Groups groups={roles} first="Role" /></Block>
        <Block title="What you did differently" note="This shows what happened together, not what caused it.">
          <div className="space-y-6">
            <Groups groups={a.strategies.contact} first="Writing to someone" /><Groups groups={a.strategies.resume} first="Resume used" />
            <Groups groups={a.strategies.score} first="Match score" /><Groups groups={a.strategies.plan} first="Application plan" />
          </div>
        </Block></>}

        <Block title="Skills you are asked for and do not show" note={a.skills.scored ? `Counted in ${plural(a.skills.scored, "scored job")}. Close wordings are counted together, and gaps in a single job are left out.` : undefined}>
          {a.skills.gaps.length > 0 ? (
            <ul className="space-y-3">{a.skills.gaps.map((g) => (
              <li key={g.topic}><Bar wide label={g.topic} value={g.jobs} max={a.skills.scored} text={`${g.jobs} of ${a.skills.scored}`} />
                <details className="mt-1 text-xs text-muted"><summary>As the postings say it</summary><p className="mt-1 max-w-[80ch] leading-relaxed">{g.words.join("; ")}</p></details></li>
            ))}</ul>
          ) : <p className="text-muted">{a.skills.scored ? "No gap appears in more than one job." : "Score some jobs first."}</p>}
        </Block>

        <div className="grid gap-9 lg:grid-cols-2">
          <Block title="Rejections">
            {a.rejections.total + a.rejections.silent === 0 ? <p className="text-muted">None recorded.</p> : <>
              <Facts rows={[["Before any conversation", a.rejections.before], ["After a reply or a test", a.rejections.reply], ["After an interview", a.rejections.interview], ["No answer for 30 days", a.rejections.silent], ...(a.rejections.days != null ? [["Typical days until a rejection", a.rejections.days] as [string, number]] : [])]} />
              {!a.rejections.enough && <p className="mt-2 text-xs text-muted">Fewer than {ENOUGH / 2} rejections. That is too few to show a pattern.</p>}
            </>}
          </Block>
          <Block title="Interview rounds">
            {rounds.done === 0 ? <p className="text-muted">No finished rounds yet.</p> : <>
              <Facts rows={rounds.kinds.map((k) => [ROUND_KINDS[k.kind], k.decided ? `${k.passed} of ${k.decided} passed` : "Waiting for the result"])} />
              {rounds.enough && rounds.topics.length > 0 && <p className="mt-2.5 leading-relaxed">Hard for you: {rounds.topics.slice(0, 5).map(([topic, n]) => `${topic} (${n})`).join(", ")}.</p>}
              {!rounds.enough && <p className="mt-2 text-xs text-muted">Weak topics appear after three finished rounds.</p>}
            </>}
          </Block>
        </div>

        <details className="text-muted"><summary>How this is counted</summary>
          <ul className="mt-2 max-w-[80ch] list-disc space-y-1 pl-4 leading-relaxed">
            <li>Everything comes from the saved history of your jobs. Applications you never added here are missing.</li>
            <li>A job counts as applied from the Applied stage on, including jobs where you only wrote to someone.</li>
            <li>A job that reached a later step also counts for the steps before it. A job you moved back does not count for the later step.</li>
            <li>Answers include rejections. Positive replies do not.</li>
            <li>The range after a percentage is where the true rate probably lies (95% Wilson interval). One group is called better only when the ranges do not overlap.</li>
          </ul>
        </details>
      </div>
    </Page>
  );
}

const Block = ({ title, note, children }: { title: string; note?: string; children: ReactNode }) => (
  <section><h2 className="font-semibold">{title}</h2>{note && <p className="mt-1 max-w-[80ch] text-xs text-muted">{note}</p>}<div className="mt-3">{children}</div></section>
);
const Facts = ({ rows }: { rows: [string, ReactNode][] }) => <dl className="divide-y divide-line">{rows.map(([label, value]) => <div key={label} className="flex justify-between gap-4 py-2"><dt className="text-muted">{label}</dt><dd className="tabular-nums">{value}</dd></div>)}</dl>;

/** One hue for amounts. The number is always written, so colour is never the only sign. */
const Bar = ({ label, value, max, text, wide }: { label: string; value: number; max: number; text: string; wide?: boolean }) => (
  <div className={clsx("grid items-center gap-3", wide ? "grid-cols-[minmax(0,19rem)_minmax(0,1fr)_4.5rem]" : "grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)_auto]")}>
    <span className="truncate" title={label}>{label}</span>
    <span aria-hidden className="h-3.5"><span className={clsx("block h-full rounded-r bg-accent", value > 0 && "min-w-0.5")} style={{ width: `${max ? (value / max) * 100 : 0}%` }} /></span>
    <span className="min-w-8 text-right whitespace-nowrap tabular-nums">{text}</span>
  </div>
);

function Funnel({ steps }: { steps: Analytics["funnel"] }) {
  const max = steps[0]!.count;
  return (
    <ol className="space-y-2.5">
      {steps.map(({ step, count }, n) => {
        const before = n ? steps[n - 1]!.count : 0;
        return <li key={step}><Bar label={STEPS[step]} value={count} max={max} text={String(count)} />{n > 0 && before >= ENOUGH && <p className="mt-0.5 text-xs text-muted">{percent(count / before)} of the step before</p>}</li>;
      })}
    </ol>
  );
}

const SERIES = [["found", "Found"], ["applied", "Applied"], ["answers", "Answers"], ["interviews", "Interviews"]] as const;
/** Small charts with their own scale, because far more jobs are found than answered. */
function Trend({ weeks }: { weeks: Week[] }) {
  return (
    <div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-5">
        {SERIES.map(([key, label]) => {
          const max = Math.max(...weeks.map((w) => w[key]));
          const peak = weeks.findLastIndex((w) => w[key] === max);
          return (
            <figure key={key} aria-label={`${label} each week`}>
              <figcaption className="text-xs text-muted">{label}, {weeks.reduce((n, w) => n + w[key], 0)} in total</figcaption>
              <div className="mt-1.5 flex h-20 items-end gap-0.5 border-b border-line">
                {weeks.map((w, n) => (
                  <div key={w.week} className="group relative flex h-full flex-1 flex-col items-center justify-end hover:bg-raised">
                    {max > 0 && n === peak && <span aria-hidden className="mb-0.5 text-xs tabular-nums">{max}</span>}
                    <span aria-hidden className={clsx("block w-full max-w-6 rounded-t bg-accent", w[key] > 0 && "min-h-0.5")} style={{ height: `${max ? (w[key] / max) * 78 : 0}%` }} />
                    <span role="tooltip" className="pointer-events-none absolute bottom-full z-10 mb-1 hidden rounded border border-line bg-panel px-2 py-1 text-xs whitespace-nowrap group-hover:block">Week of {dayLabel(w.week)}: {w[key]}</span>
                  </div>
                ))}
              </div>
              <div aria-hidden className="mt-1 flex justify-between text-xs text-muted"><span>{dayLabel(weeks[0]!.week)}</span><span>{dayLabel(weeks.at(-1)!.week)}</span></div>
            </figure>
          );
        })}
      </div>
      <details className="mt-3 text-xs text-muted"><summary>Show as a table</summary>
        <table className="mt-2 w-full text-right tabular-nums"><thead><tr><th scope="col" className="py-1 text-left font-medium">Week of</th>{SERIES.map(([, l]) => <th key={l} scope="col" className="py-1 font-medium">{l}</th>)}</tr></thead>
          <tbody>{weeks.map((w) => <tr key={w.week} className="border-t border-line"><th scope="row" className="py-1 text-left font-normal">{dayLabel(w.week)}</th>{SERIES.map(([k]) => <td key={k} className="py-1">{w[k]}</td>)}</tr>)}</tbody></table>
      </details>
    </div>
  );
}

const range = (r: Rate) => `likely ${percent(r.low)} to ${percent(r.high)}`;
const Share = ({ label, rate: r }: { label: string; rate: Rate }) => (
  <div className="bg-panel p-4"><dt className="text-muted">{label}</dt>
    <dd className="mt-1"><span className="text-xl font-semibold">{r.enough ? percent(r.share) : `${r.hits} of ${r.of}`}</span><span className="ml-2 text-xs text-muted">{r.enough ? `${r.hits} of ${r.of}, ${range(r)}` : "too few for a percentage"}</span></dd></div>
);

function Groups({ groups, first }: { groups: Group[]; first: string }) {
  if (!groups.length) return <p className="text-muted">{first}: no applications yet.</p>;
  const c = compare(groups);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-right tabular-nums">
        <thead className="text-xs text-muted"><tr><th scope="col" className="w-2/5 py-1.5 text-left font-medium">{first}</th><th scope="col" className="py-1.5 font-medium">Applied</th><th scope="col" className="py-1.5 font-medium">Positive replies</th><th scope="col" className="py-1.5 font-medium">Interviews</th><th scope="col" className="py-1.5 font-medium">Rejected</th></tr></thead>
        <tbody>{groups.map((g) => (
          <tr key={g.key} className="border-t border-line"><th scope="row" className="py-2 text-left font-normal">{g.name}</th><td>{g.applied}</td>
            <td>{g.replies.of ? `${g.replies.hits} of ${g.replies.of}` : "Too new"}{g.replies.enough && <span className="ml-2 text-xs text-muted">{percent(g.replies.share)}, {range(g.replies)}</span>}</td><td>{g.interviews}</td><td>{g.rejected}</td></tr>
        ))}</tbody>
      </table>
      <p className="mt-2 text-xs text-muted">{c.state === "differs" ? `“${c.best!.name}” did better than “${c.worst!.name}”.` : c.state === "same" ? "No clear difference so far." : `Too early to compare. Two rows need ${ENOUGH} applications each that are ${WAIT_DAYS} days old.`}</p>
    </div>
  );
}
