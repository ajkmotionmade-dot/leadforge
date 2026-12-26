import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { TooltipContentProps } from 'recharts';
import type { NameType, ValueType } from 'recharts/types/component/DefaultTooltipContent';
import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, ArrowDown, ArrowRight, ArrowUp, CheckCircle2, Info, Settings2 } from 'lucide-react';
import type { ScorecardCallout, ScorecardData, ScorecardGoal, ScorecardKpi, ScorecardPeriod, ScorecardTrend } from '@shared/types';
import { addDays } from '@shared/dates';
import { get } from '../lib/api';
import { formatDay } from '../lib/format';
import { ErrorBox, Skeleton } from './ui';

// Each measure keeps the same colour on its own chart and in the big chart, in this fixed order.
// Checked for colour-blind separation and contrast against the dark cards (ink-900).
export const SERIES: { key: string; color: string }[] = [
  { key: 'found', color: '#338ced' },
  { key: 'hermes', color: '#e76624' },
  { key: 'noSite', color: '#00a888' },
  { key: 'contacts', color: '#d28e05' },
  { key: 'reached', color: '#e24d8b' },
  { key: 'won', color: '#0aac23' },
  { key: 'lost', color: '#9887ef' },
];
const SCORE_COLOR = '#f59e0b'; // forge-500: average score is on a 0-100 scale, so it never joins the big chart
const colorFor = (key: string) => SERIES.find((x) => x.key === key)?.color ?? SCORE_COLOR;
const PRIOR = '#8a93a6'; // ink-400
const GRID = '#272d3a'; // ink-700
const TICK = { fill: '#8a93a6', fontSize: 11 };

const PERIODS: { value: ScorecardPeriod; label: string; words: string }[] = [
  { value: 'week', label: '7 days', words: '7 days' },
  { value: 'month', label: '30 days', words: '30 days' },
  { value: 'quarter', label: '12 weeks', words: '12 weeks' },
];

/** Good / so-so / bad. Always shown with an arrow or a word too, never colour alone. */
type Rag = 'good' | 'warn' | 'bad' | 'flat';
const RAG_TEXT: Record<Rag, string> = { good: 'text-emerald-400', warn: 'text-amber-400', bad: 'text-red-400', flat: 'text-ink-400' };
const RAG_BAR: Record<Rag, string> = { good: 'bg-emerald-500', warn: 'bg-amber-400', bad: 'bg-red-400', flat: 'bg-ink-600' };

function ragForChange(diff: number, higherIsBetter: boolean): Rag {
  if (diff === 0) return 'flat';
  const better = higherIsBetter ? diff > 0 : diff < 0;
  if (better) return 'good';
  return Math.abs(diff) >= 3 ? 'bad' : 'warn';
}

export function Scorecard({ breakdown }: { breakdown?: ReactNode }) {
  const [period, setPeriod] = useState<ScorecardPeriod>('week');
  const q = useQuery({
    queryKey: ['dashboard', 'scorecard', period],
    queryFn: () => get<ScorecardData>(`/dashboard/scorecard?period=${period}`),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const d = q.data;
  const words = PERIODS.find((p) => p.value === period)!.words;

  return (
    <section className="space-y-6 lg:col-span-3" aria-labelledby="scorecard-title">
      <div className="flex flex-wrap items-end justify-between gap-3 border-t border-ink-700/70 pt-6">
        <div>
          <h2 id="scorecard-title" className="text-lg font-semibold">Scorecard</h2>
          <p className="text-sm text-ink-400">
            Last {words} compared with the {words} before
            {d && ` · ${formatDay(d.range.from, true)} – ${formatDay(d.range.to, true)}`}
          </p>
        </div>
        <div role="radiogroup" aria-label="Compare over" className="inline-flex rounded-lg border border-ink-700 bg-ink-900 p-0.5">
          {PERIODS.map((p) => (
            <button
              key={p.value}
              role="radio"
              aria-checked={period === p.value}
              onClick={() => setPeriod(p.value)}
              className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
                period === p.value ? 'bg-ink-700 font-medium text-ink-100' : 'text-ink-400 hover:text-ink-100'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {q.error ? (
        <ErrorBox error={q.error} />
      ) : (
        <>
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px] [&>*]:min-w-0">
            <div className="space-y-8">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {d
                  ? d.kpis.map((k) => <KpiTile key={k.key} kpi={k} words={words} />)
                  : Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-[118px] rounded-xl" />)}
              </div>
              <Goals goals={d?.goals} />
            </div>

            {/* On narrow screens the summary comes first, like a headline. */}
            <aside className="order-first xl:order-none" aria-labelledby="changed-title">
              <div className="mb-3 flex items-baseline justify-between gap-2">
                <h3 id="changed-title" className="font-semibold">What changed &amp; why</h3>
                <span className="text-xs text-ink-400">From your data</span>
              </div>
              {d ? (
                <ul className="space-y-2">
                  {d.callouts.map((c) => <CalloutCard key={c.title} callout={c} />)}
                </ul>
              ) : (
                <div className="space-y-2">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-24 rounded-xl" />)}</div>
              )}
            </aside>
          </div>

          {breakdown}

          <div>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-semibold">Trends</h3>
              <span className="text-xs text-ink-400">
                {period === 'quarter' ? 'By week' : 'By day'} · this period (solid) vs the one before (dashed)
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0">
              {d
                ? d.trends.map((t) => <TrendCard key={t.key} trend={t} days={d.days} weekly={period === 'quarter'} />)
                : Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-[260px] rounded-xl" />)}
            </div>
          </div>

          {d ? <CombinedChart data={d} weekly={period === 'quarter'} /> : <Skeleton className="h-[460px] rounded-xl" />}
        </>
      )}
    </section>
  );
}

// ---------- Scorecard tile ----------

function Delta({ diff, higherIsBetter, suffix = '' }: { diff: number; higherIsBetter: boolean; suffix?: string }) {
  const rag = ragForChange(diff, higherIsBetter);
  const Arrow = diff > 0 ? ArrowUp : diff < 0 ? ArrowDown : ArrowRight;
  const meaning = rag === 'good' ? 'better' : rag === 'flat' ? 'no change' : 'worse';
  return (
    <span className="inline-flex items-center gap-1 text-sm text-ink-300 tabular-nums">
      {diff > 0 ? '+' : ''}
      {diff}
      {suffix}
      <Arrow className={`h-4 w-4 ${RAG_TEXT[rag]}`} strokeWidth={2.5} aria-hidden />
      <span className="sr-only">({meaning})</span>
    </span>
  );
}

function KpiTile({ kpi, words }: { kpi: ScorecardKpi; words: string }) {
  return (
    <div className="card p-5" title={kpi.hint}>
      <div className="text-sm text-ink-400">{kpi.label}</div>
      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-3xl font-semibold tabular-nums">{kpi.display ?? kpi.value}</span>
        <Delta diff={kpi.value - kpi.prior} higherIsBetter={kpi.higherIsBetter} />
      </div>
      <div className="mt-1.5 text-xs text-ink-400">
        {kpi.prior} in the previous {words}
      </div>
    </div>
  );
}

// ---------- Goals ----------

function paceFor(g: ScorecardGoal): { rag: Rag; word: string } {
  if (g.target === 0) return { rag: 'flat', word: 'No goal set' };
  if (g.actual >= g.target) return { rag: 'good', word: g.key === 'onTime' ? 'All on time' : 'Done' };
  if (g.actual >= g.expected) return { rag: 'good', word: 'On pace' };
  if (g.actual >= g.expected * 0.6) return { rag: 'warn', word: 'A bit behind' };
  return { rag: 'bad', word: 'Behind' };
}

function Goals({ goals }: { goals?: ScorecardGoal[] }) {
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">Goals</h3>
        <Link to="/settings#goals" className="inline-flex items-center gap-1 text-xs text-ink-400 hover:text-ink-100">
          <Settings2 className="h-3.5 w-3.5" /> Change goals
        </Link>
      </div>
      <div className="card divide-y divide-ink-700/50">
        {!goals
          ? Array.from({ length: 3 }, (_, i) => <div key={i} className="p-5"><Skeleton className="h-10" /></div>)
          : goals.map((g) => {
              const { rag, word } = paceFor(g);
              const pct = g.target ? Math.min(100, Math.round((g.actual / g.target) * 100)) : 0;
              return (
                <div key={g.key} className="px-5 py-4">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-medium">{g.label}</span>
                    <span className="text-sm text-ink-300 tabular-nums">{pct}%</span>
                  </div>
                  <div
                    className="mt-2 h-2 overflow-hidden rounded-full bg-ink-800"
                    role="progressbar"
                    aria-label={g.label}
                    aria-valuemin={0}
                    aria-valuemax={g.target}
                    aria-valuenow={Math.min(g.actual, g.target)}
                  >
                    <div className={`h-full rounded-full ${RAG_BAR[rag]}`} style={{ width: `${pct}%`, minWidth: g.actual ? 6 : 0 }} />
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-3 text-xs">
                    <span className={`font-medium ${RAG_TEXT[rag]}`}>{word}</span>
                    <span className="text-ink-400 tabular-nums">
                      {g.actual} of {g.target} {g.span}
                    </span>
                  </div>
                </div>
              );
            })}
      </div>
    </div>
  );
}

// ---------- Trend chart ----------

type TipProps = TooltipContentProps<ValueType, NameType>;

function TrendCard({ trend, days, weekly }: { trend: ScorecardTrend; days: number; weekly: boolean }) {
  const diff = trend.total != null && trend.priorTotal != null ? trend.total - trend.priorTotal : null;
  const gradient = `trend-${trend.key}`;
  const CURRENT = colorFor(trend.key);
  const avgNote = trend.key === 'score' ? 'average' : 'total';
  // Averages have no value on days with no new leads, so dots keep a lone day visible between the gaps.
  const gappy = trend.points.some((p) => p.current == null || p.prior == null);

  const tooltip = ({ active, payload, label }: TipProps) => {
    if (!active || !payload?.length || typeof label !== 'string') return null;
    const row = (key: string) => payload.find((p) => p.dataKey === key)?.value;
    const fmt = (v: unknown) => (v == null ? '—' : String(v));
    return (
      <div className="rounded-lg border border-ink-600 bg-ink-850 px-3 py-2 text-xs shadow-lg">
        <div className="mb-1 font-semibold text-ink-100">{weekly ? `Week of ${formatDay(label, true)}` : formatDay(label)}</div>
        <div className="flex items-center gap-2 text-ink-300">
          <Swatch color={CURRENT} /> This period: <span className="ml-auto pl-3 text-ink-100 tabular-nums">{fmt(row('current'))}</span>
        </div>
        <div className="flex items-center gap-2 text-ink-300">
          <Swatch color={PRIOR} dashed /> {weekly ? 'Week of ' : ''}{formatDay(addDays(label, -days), true)}:{' '}
          <span className="ml-auto pl-3 text-ink-100 tabular-nums">{fmt(row('prior'))}</span>
        </div>
      </div>
    );
  };

  const axes = (
    <>
      <CartesianGrid vertical={false} stroke={GRID} />
      <XAxis
        dataKey="label"
        tickFormatter={(v: string) => formatDay(v, true)}
        tick={TICK}
        axisLine={false}
        tickLine={false}
        interval="preserveStartEnd"
        minTickGap={28}
      />
      <YAxis allowDecimals={false} tick={TICK} axisLine={false} tickLine={false} width={32} />
      <Tooltip content={tooltip} cursor={{ stroke: '#363d4d' }} />
    </>
  );

  return (
    <div className="card p-5">
      <div className="flex flex-col gap-0.5">
        <h4 className="font-semibold">
          {trend.title} <span className="ml-1 font-semibold text-ink-400 tabular-nums">{trend.total ?? '—'}</span>
        </h4>
        <span className="text-xs text-ink-400">
          {diff == null ? `No ${avgNote} to compare` : <><Delta diff={diff} higherIsBetter /> vs previous</>}
        </span>
      </div>
      <div className="mt-4 h-[150px]">
        <ResponsiveContainer width="100%" height="100%">
          {trend.kind === 'area' ? (
            <AreaChart data={trend.points} margin={{ top: 6, right: 6, bottom: 0, left: -8 }}>
              <defs>
                <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={CURRENT} stopOpacity={0.3} />
                  <stop offset="95%" stopColor={CURRENT} stopOpacity={0.03} />
                </linearGradient>
              </defs>
              {axes}
              <Area type="linear" dataKey="prior" name="Previous" stroke={PRIOR} strokeWidth={1.5} strokeDasharray="4 4" fill="none" dot={false} isAnimationActive={false} />
              <Area type="linear" dataKey="current" name="This period" stroke={CURRENT} strokeWidth={2} fill={`url(#${gradient})`} dot={false} activeDot={{ r: 4, stroke: '#11141b', strokeWidth: 2 }} isAnimationActive={false} />
            </AreaChart>
          ) : (
            <LineChart data={trend.points} margin={{ top: 6, right: 6, bottom: 0, left: -8 }}>
              {axes}
              <Line type="linear" dataKey="prior" name="Previous" stroke={PRIOR} strokeWidth={1.5} strokeDasharray="4 4" dot={gappy ? { r: 2.5, fill: PRIOR, strokeWidth: 0 } : false} connectNulls={false} isAnimationActive={false} />
              <Line type="linear" dataKey="current" name="This period" stroke={CURRENT} strokeWidth={2} dot={gappy ? { r: 3, fill: CURRENT, strokeWidth: 0 } : false} activeDot={{ r: 4, stroke: '#11141b', strokeWidth: 2 }} connectNulls={false} isAnimationActive={false} />
            </LineChart>
          )}
        </ResponsiveContainer>
      </div>
      <div className="mt-3 flex items-center gap-5 text-xs text-ink-400">
        <span className="inline-flex items-center gap-2"><Swatch color={CURRENT} /> This period</span>
        <span className="inline-flex items-center gap-2"><Swatch color={PRIOR} dashed /> Previous</span>
      </div>
    </div>
  );
}

// ---------- Big chart: every count on one set of axes ----------

function CombinedChart({ data, weekly }: { data: ScorecardData; weekly: boolean }) {
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const series = SERIES.flatMap((x) => {
    const trend = data.trends.find((t) => t.key === x.key);
    return trend ? [{ ...x, title: trend.title, total: trend.total ?? 0, points: trend.points }] : [];
  });
  const rows = (series[0]?.points ?? []).map((p, i) => {
    const row: Record<string, string | number | null> = { label: p.label };
    for (const x of series) row[x.key] = x.points[i]?.current ?? 0;
    return row;
  });
  const toggle = (key: string) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const dayLabel = (v: string) => (weekly ? `Week of ${formatDay(v, true)}` : formatDay(v));

  const tooltip = ({ active, payload, label }: TipProps) => {
    if (!active || !payload?.length || typeof label !== 'string') return null;
    const value = (key: string) => payload.find((p) => p.dataKey === key)?.value ?? 0;
    return (
      <div className="min-w-48 rounded-lg border border-ink-600 bg-ink-850 px-3 py-2 text-xs shadow-lg">
        <div className="mb-1 font-semibold text-ink-100">{dayLabel(label)}</div>
        {series
          .filter((x) => !hidden.has(x.key))
          .map((x) => (
            <div key={x.key} className="flex items-center gap-2 py-0.5 text-ink-300">
              <Swatch color={x.color} /> {x.title}
              <span className="ml-auto pl-4 text-ink-100 tabular-nums">{String(value(x.key))}</span>
            </div>
          ))}
      </div>
    );
  };

  return (
    <div className="card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="font-semibold">Everything together</h3>
        <span className="text-xs text-ink-400">This period, by {weekly ? 'week' : 'day'}</span>
      </div>
      <p className="mt-1 text-xs text-ink-400">
        Click a name to hide or show its line. Average lead score is left out because it's a 0–100 score, not a count. It has its own chart above.
      </p>

      <ul className="mt-4 flex flex-wrap gap-2" aria-label="Legend">
        {series.map((x) => {
          const off = hidden.has(x.key);
          return (
            <li key={x.key}>
              <button
                type="button"
                aria-pressed={!off}
                onClick={() => toggle(x.key)}
                className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm transition ${
                  off ? 'border-ink-700/60 text-ink-400 opacity-50' : 'border-ink-700 bg-ink-850 text-ink-100 hover:border-ink-600'
                }`}
                title={off ? `Show ${x.title}` : `Hide ${x.title}`}
              >
                <span className="inline-block h-0.5 w-4 rounded-full" style={{ background: x.color }} aria-hidden />
                <span className={off ? 'line-through' : ''}>{x.title}</span>
                <span className="text-ink-400 tabular-nums">{x.total}</span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="mt-4 h-[320px]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis
              dataKey="label"
              tickFormatter={(v: string) => formatDay(v, true)}
              tick={TICK}
              axisLine={false}
              tickLine={false}
              interval="preserveStartEnd"
              minTickGap={28}
            />
            <YAxis allowDecimals={false} tick={TICK} axisLine={false} tickLine={false} width={32} />
            <Tooltip content={tooltip} cursor={{ stroke: '#363d4d' }} />
            {series.map((x) => (
              <Line
                key={x.key}
                type="linear"
                dataKey={x.key}
                name={x.title}
                stroke={x.color}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, stroke: '#11141b', strokeWidth: 2 }}
                hide={hidden.has(x.key)}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-ink-400 hover:text-ink-100">Show the numbers as a table</summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left tabular-nums">
            <thead className="text-xs text-ink-400">
              <tr>
                <th className="py-1.5 pr-4 font-medium">{weekly ? 'Week of' : 'Day'}</th>
                {series.map((x) => (
                  <th key={x.key} className="px-2 py-1.5 text-right font-medium">{x.title}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-700/50">
              {rows.map((r) => (
                <tr key={String(r.label)}>
                  <td className="py-1.5 pr-4 text-ink-300">{formatDay(String(r.label), true)}</td>
                  {series.map((x) => (
                    <td key={x.key} className={`px-2 py-1.5 text-right ${r[x.key] ? 'text-ink-100' : 'text-ink-600'}`}>{r[x.key]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function Swatch({ color, dashed }: { color: string; dashed?: boolean }) {
  return dashed ? (
    <span className="inline-block w-3.5 border-t-2 border-dashed" style={{ borderColor: color }} aria-hidden />
  ) : (
    <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: color }} aria-hidden />
  );
}

// ---------- What changed ----------

const CALLOUT = {
  good: { Icon: CheckCircle2, color: 'text-emerald-400', label: 'Good news' },
  warning: { Icon: AlertTriangle, color: 'text-amber-400', label: 'Needs attention' },
  info: { Icon: Info, color: 'text-sky-400', label: 'For your info' },
} as const;

function CalloutCard({ callout: c }: { callout: ScorecardCallout }) {
  const { Icon, color, label } = CALLOUT[c.tone];
  const body = (
    <div className="flex gap-3">
      <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${color}`} aria-label={label} role="img" />
      <div className="min-w-0">
        <div className="font-medium leading-snug">{c.title}</div>
        <p className="mt-1 text-sm text-ink-400">{c.detail}</p>
      </div>
    </div>
  );
  return (
    <li>
      {c.link ? (
        <Link to={c.link} className="card block p-4 transition-colors hover:border-ink-600 hover:bg-ink-850">
          {body}
        </Link>
      ) : (
        <div className="card p-4">{body}</div>
      )}
    </li>
  );
}
