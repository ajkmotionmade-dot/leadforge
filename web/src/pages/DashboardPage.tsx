import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bot, CalendarClock, Flame, Inbox, Phone, Trophy, Users } from 'lucide-react';
import type { DashboardData, LeadSummary } from '@shared/types';
import { localDate } from '@shared/dates';
import { get } from '../lib/api';
import { formatDay, plural, telHref, timeAgo } from '../lib/format';
import { EmptyState, ErrorBox, PageHeader, Skeleton, StatCard } from '../components/ui';
import { HermesBadge, ScorePill, StatusBadge, WebsiteBadge } from '../components/LeadBits';
import { FindNowButton } from '../components/FindLeads';
import { Scorecard } from '../components/Scorecard';

export function DashboardPage() {
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => get<DashboardData>('/dashboard'), refetchInterval: 30_000 });

  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data;

  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle={
          d?.lastHermesRun
            ? `Hermes last sent leads ${timeAgo(d.lastHermesRun.receivedAt)} (${d.lastHermesRun.added} added).`
            : 'Who to call today, and how the pipeline looks.'
        }
        actions={<FindNowButton />}
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {!d ? (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[104px] rounded-xl" />)
        ) : (
          <>
            <StatCard label="Total leads" value={d.totals.all} hint={`${d.totals.open} open · ${d.totals.noWebsite} with no website`} icon={<Users className="h-4 w-4" />} />
            <StatCard label="New this week" value={d.newThisWeek} hint={`${d.totals.fromHermes} found by Hermes overall`} icon={<Inbox className="h-4 w-4" />} />
            <StatCard label="Follow-ups due" value={<span className={d.followUpsDue ? 'text-forge-300' : ''}>{d.followUpsDue}</span>} hint="today or overdue" icon={<CalendarClock className="h-4 w-4" />} />
            <StatCard label="Won this month" value={<span className={d.wonThisMonth ? 'text-emerald-300' : ''}>{d.wonThisMonth}</span>} hint={new Date().toLocaleDateString('en-AU', { month: 'long' })} icon={<Trophy className="h-4 w-4" />} />
          </>
        )}
      </div>

      {d && d.totals.all === 0 ? (
        <EmptyState icon={<Bot className="h-6 w-6" />} title="No leads yet — ask Hermes to find some">
          Press the button and Hermes searches the web for local businesses that need a website. They show up here on their own,
          with their websites already checked.
          <div className="mt-5">
            <FindNowButton size="large" />
          </div>
        </EmptyState>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3 [&>*]:min-w-0">
          <section className="card lg:col-span-2">
            <div className="flex items-center justify-between border-b border-ink-700/70 px-5 py-3.5">
              <h2 className="flex items-center gap-2 font-semibold">
                <Flame className="h-4 w-4 text-forge-400" /> Best 10 to call today
              </h2>
              <Link to="/leads" className="text-sm text-ink-400 hover:text-ink-100">All leads →</Link>
            </div>
            {!d ? (
              <div className="space-y-2 p-4">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-12" />)}</div>
            ) : d.best.length === 0 ? (
              <p className="p-5 text-sm text-ink-400">Nobody open to call right now.</p>
            ) : (
              <ol>
                {d.best.map((l, i) => <CallRow key={l.id} lead={l} rank={i + 1} />)}
              </ol>
            )}
          </section>

          <div className="space-y-6">
            <section className="card">
              <div className="flex items-center justify-between border-b border-ink-700/70 px-5 py-3.5">
                <h2 className="font-semibold">Follow-ups due</h2>
                <Link to="/calendar?view=list" className="text-sm text-ink-400 hover:text-ink-100">See all →</Link>
              </div>
              {!d ? (
                <div className="p-4"><Skeleton className="h-16" /></div>
              ) : d.dueLeads.length === 0 ? (
                <p className="p-5 text-sm text-ink-400">Nothing due. Nice.</p>
              ) : (
                <ul className="divide-y divide-ink-700/50">
                  {d.dueLeads.map((l) => (
                    <li key={l.id}>
                      <Link to={`/leads/${l.id}`} className="flex items-center justify-between gap-3 px-5 py-2.5 hover:bg-ink-850">
                        <span className="truncate text-sm font-medium">{l.name}</span>
                        <span className={`shrink-0 text-xs ${l.followUpDate! < localDate() ? 'text-red-300' : 'text-forge-300'}`}>
                          {l.followUpDate! < localDate() ? `Overdue · ${formatDay(l.followUpDate, true)}` : 'Today'}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="card p-5">
              <h2 className="mb-3 font-semibold">Pipeline</h2>
              {d ? (
                <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-3 lg:grid-cols-2">
                  {d.byStatus.map((s) => (
                    <Link key={s.name} to={`/leads?status=${encodeURIComponent(s.name)}`} className="rounded-lg bg-ink-850 px-2 py-2.5 hover:bg-ink-800">
                      <div className="text-lg font-semibold tabular-nums">{s.count}</div>
                      <div className="truncate text-xs text-ink-400">{s.name}</div>
                    </Link>
                  ))}
                </div>
              ) : (
                <Skeleton className="h-28" />
              )}
            </section>
          </div>

          <Scorecard
            breakdown={
              <div className="grid gap-6 md:grid-cols-2 [&>*]:min-w-0">
                <BarList title="Leads by niche" rows={d?.byNiche} linkKey="niche" />
                <BarList title="Leads by region" rows={d?.byRegion} linkKey="region" />
              </div>
            }
          />
        </div>
      )}
    </>
  );
}

function CallRow({ lead: l, rank }: { lead: LeadSummary; rank: number }) {
  const tel = telHref(l.phone);
  return (
    <li className="flex items-center gap-3 border-b border-ink-700/40 px-5 py-3 last:border-0 hover:bg-ink-850">
      <span className="w-4 text-right text-xs text-ink-400 tabular-nums">{rank}</span>
      <ScorePill score={l.score} />
      <Link to={`/leads/${l.id}`} className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-medium">{l.name}</span>
          {l.source === 'hermes' && <HermesBadge />}
        </div>
        <div className="truncate text-xs text-ink-400">
          {l.niche} · {l.suburb ?? l.region}
          {l.googleRating != null && ` · ★ ${l.googleRating} (${l.reviewCount ?? 0})`}
        </div>
      </Link>
      <div className="hidden items-center gap-1.5 sm:flex">
        <WebsiteBadge lead={l} />
        {l.status !== 'New' && <StatusBadge status={l.status} />}
      </div>
      {tel ? (
        <a href={tel} className="btn-ghost px-2.5 py-1.5" aria-label={`Call ${l.name}`} title={l.phone ?? ''}>
          <Phone className="h-4 w-4" />
        </a>
      ) : (
        <span className="w-[38px]" />
      )}
    </li>
  );
}

/** Horizontal bar list: names and counts are plain text, so it reads as a table too. */
function BarList({ title, rows, linkKey }: { title: string; rows?: { name: string; count: number }[]; linkKey: string }) {
  const max = Math.max(1, ...(rows ?? []).map((r) => r.count));
  return (
    <section className="card p-5">
      <div className="mb-4 flex items-baseline justify-between gap-2">
        <h3 className="font-semibold">{title}</h3>
        <span className="text-xs text-ink-400">All time · click to filter</span>
      </div>
      {!rows ? (
        <Skeleton className="h-40" />
      ) : (
        <ul className="space-y-2.5">
          {rows.map((r) => (
            <li key={r.name}>
              <Link to={`/leads?${linkKey}=${encodeURIComponent(r.name)}`} className="group grid grid-cols-[minmax(0,9rem)_1fr_2.5rem] items-center gap-3 text-sm" title={`${r.name}: ${plural(r.count, 'lead')}`}>
                <span className="truncate text-ink-300 group-hover:text-ink-100">{r.name}</span>
                <span className="h-2.5 rounded-full bg-ink-800">
                  <span className="block h-full rounded-full bg-forge-500 transition-[width] group-hover:bg-forge-400" style={{ width: `${(r.count / max) * 100}%`, minWidth: r.count ? 4 : 0 }} />
                </span>
                <span className="text-right text-ink-100 tabular-nums">{r.count}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
