import { useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragStartEvent,
} from '@dnd-kit/core';
import {
  CalendarCheck, CalendarDays, ChevronLeft, ChevronRight, CircleCheck, List, ListChecks, Mail, MapPin, MessageSquare, Phone, Plus, Search, Sparkles, StickyNote,
} from 'lucide-react';
import type { CalendarActivity, CalendarData, CalendarHunt, LeadSummary, LeadsResponse, Task } from '@shared/types';
import { OPEN_STATUSES, type OutreachType } from '@shared/constants';
import { addDays, localDate } from '@shared/dates';
import { get, patch, post } from '../lib/api';
import { useLeads, useSettings } from '../lib/hooks';
import { mailHref, plural, telHref } from '../lib/format';
import { EmptyState, ErrorBox, PageHeader, Skeleton, Spinner } from '../components/ui';
import { FollowUpChip, HermesBadge, STATUS_DOT, ScorePill, StatusBadge } from '../components/LeadBits';
import { PersonChip, TaskForm, TaskRow, useTeam } from '../components/Tasks';
import { PersonFilter } from './AtlasPage';

// ---------- Date helpers (all local YYYY-MM-DD) ----------

const parse = (d: string) => {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(y, m - 1, dd);
};
const monthStart = (d: string) => d.slice(0, 8) + '01';
const addMonths = (d: string, n: number) => {
  const x = parse(monthStart(d));
  return localDate(new Date(x.getFullYear(), x.getMonth() + n, 1));
};
/** Monday-first 6-week grid around the month. */
function monthGrid(month: string): string[] {
  const first = parse(month);
  const start = addDays(month, -((first.getDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}
const monthTitle = (d: string) => parse(d).toLocaleDateString('en-AU', { month: 'long', year: 'numeric' });
const dayTitle = (d: string) => parse(d).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' });
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const isOpen = (l: LeadSummary) => (OPEN_STATUSES as string[]).includes(l.status);

const ACTIVITY_ICON: Record<OutreachType, typeof Phone> = { call: Phone, email: Mail, visit: MapPin, note: StickyNote };
const ACTIVITY_VERB: Record<OutreachType, string> = { call: 'Called', email: 'Emailed', visit: 'Visited', note: 'Note on' };

// ---------- Data ----------

function useCalendar(from: string, to: string) {
  return useQuery({
    queryKey: ['calendar', from, to],
    queryFn: () => get<CalendarData>(`/calendar?from=${from}&to=${to}`),
    refetchInterval: 60_000,
  });
}

function useLeadActions() {
  const qc = useQueryClient();
  const refresh = () => {
    for (const key of ['leads', 'dashboard', 'lead', 'calendar']) qc.invalidateQueries({ queryKey: [key] });
  };
  const move = useMutation({
    mutationFn: ({ id, date }: { id: number; date: string | null }) => patch(`/leads/${id}`, { followUpDate: date }),
    onMutate: async ({ id, date }) => {
      await qc.cancelQueries({ queryKey: ['leads'] });
      const prev = qc.getQueryData<LeadsResponse>(['leads']);
      if (prev) qc.setQueryData<LeadsResponse>(['leads'], { ...prev, leads: prev.leads.map((l) => (l.id === id ? { ...l, followUpDate: date } : l)) });
      return { prev };
    },
    onError: (_e, _v, ctx) => ctx?.prev && qc.setQueryData(['leads'], ctx.prev),
    onSettled: refresh,
  });
  const log = useMutation({
    mutationFn: ({ id, type }: { id: number; type: OutreachType }) => post(`/leads/${id}/outreach`, { type }),
    onSuccess: refresh,
  });
  return { move, log };
}

// ---------- Page ----------

export function CalendarPage() {
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'list' ? 'list' : 'month';
  const who = params.get('who') ?? '';
  // One person's view shows their work plus anything nobody has picked up yet.
  const mine = (name: string | null) => !who || !name || name === who;
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const today = localDate();
  const [month, setMonth] = useState(() => monthStart(today));
  const [selected, setSelected] = useState(today);
  const [dragging, setDragging] = useState<LeadSummary | null>(null);

  const leadsQ = useLeads();
  const settings = useSettings();
  const grid = useMemo(() => monthGrid(month), [month]);
  const cal = useCalendar(grid[0], grid[41]);
  const { move, log } = useLeadActions();

  const scheduled = useMemo(
    () => (leadsQ.data?.leads ?? []).filter((l) => l.followUpDate && isOpen(l) && mine(l.assignedTo)).sort((a, b) => b.score - a.score),
    [leadsQ.data, who], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const byDay = useMemo(() => groupBy(scheduled, (l) => l.followUpDate!), [scheduled]);
  const activityByDay = useMemo(() => groupBy(cal.data?.activity ?? [], (a) => a.date), [cal.data]);
  const huntsByDay = useMemo(() => groupBy(cal.data?.hunts ?? [], (h) => h.date), [cal.data]);
  const tasksByDay = useMemo(() => groupBy((cal.data?.tasks ?? []).filter((t) => mine(t.assignee)), (t) => t.dueDate!), [cal.data, who]); // eslint-disable-line react-hooks/exhaustive-deps
  const overdue = scheduled.filter((l) => l.followUpDate! < today);
  const dueToday = byDay.get(today)?.length ?? 0;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  );
  function onDragStart(e: DragStartEvent) {
    setDragging(scheduled.find((l) => l.id === e.active.data.current?.leadId) ?? null);
  }
  function onDragEnd(e: DragEndEvent) {
    setDragging(null);
    const id = e.active.data.current?.leadId as number | undefined;
    const date = e.over?.id as string | undefined;
    const lead = scheduled.find((l) => l.id === id);
    if (lead && date && date !== lead.followUpDate) {
      move.mutate({ id: lead.id, date });
      setSelected(date);
    }
  }

  const setView = (v: 'month' | 'list') => setParam('view', v === 'list' ? 'list' : '');
  const autopilot = settings.data?.autopilot;

  return (
    <>
      <PageHeader
        title="Calendar"
        subtitle={
          leadsQ.data ? (
            <>
              {plural(dueToday, 'follow-up')} today
              {overdue.length > 0 && <span className="text-red-300"> · {overdue.length} overdue</span>} · {scheduled.length} booked in total
              {autopilot && (
                <span className={`ml-2 inline-flex items-center gap-1 ${autopilot.enabled ? 'text-emerald-300' : 'text-ink-400'}`}>
                  <Sparkles className="h-3.5 w-3.5" /> Autopilot {autopilot.enabled ? 'on' : 'off'}
                </span>
              )}
            </>
          ) : (
            'Every follow-up and every call, by date.'
          )
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
          <PersonFilter value={who} onChange={(v) => setParam('who', v)} />
          <div className="inline-flex rounded-lg border border-ink-700 bg-ink-850 p-0.5" role="tablist" aria-label="Calendar view">
            {(['month', 'list'] as const).map((v) => (
              <button
                key={v}
                role="tab"
                aria-selected={view === v}
                onClick={() => setView(v)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition ${view === v ? 'bg-ink-700 text-ink-100' : 'text-ink-400 hover:text-ink-100'}`}
              >
                {v === 'month' ? <CalendarDays className="h-4 w-4" /> : <List className="h-4 w-4" />} {v === 'month' ? 'Month' : 'List'}
              </button>
            ))}
          </div>
          </div>
        }
      />
      {who && <p className="-mt-3 mb-4 text-xs text-ink-400">Showing {who}’s follow-ups and tasks, plus anything nobody has picked up yet.</p>}

      {(move.error || log.error) && <div className="mb-4"><ErrorBox error={move.error ?? log.error} /></div>}

      {leadsQ.isLoading ? (
        <Skeleton className="h-[70vh] rounded-xl" />
      ) : leadsQ.error ? (
        <ErrorBox error={leadsQ.error} />
      ) : view === 'list' ? (
        <AgendaList leads={scheduled} today={today} actions={{ move, log }} />
      ) : (
        <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}>
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem] [&>*]:min-w-0">
            <section className="card overflow-hidden">
              <div className="flex items-center gap-2 border-b border-ink-700/70 px-4 py-3">
                <h2 className="flex-1 text-base font-semibold">{monthTitle(month)}</h2>
                <button className="btn-ghost px-2.5 py-1.5" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month">
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  className="btn-ghost px-3 py-1.5"
                  onClick={() => {
                    setMonth(monthStart(today));
                    setSelected(today);
                  }}
                >
                  Today
                </button>
                <button className="btn-ghost px-2.5 py-1.5" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month">
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-7 border-b border-ink-700/70 text-center text-xs font-medium tracking-wide text-ink-400 uppercase">
                {WEEKDAYS.map((d) => <div key={d} className="py-2">{d}</div>)}
              </div>
              <div className="grid grid-cols-7">
                {grid.map((d) => (
                  <DayCell
                    key={d}
                    date={d}
                    today={today}
                    inMonth={d.slice(0, 7) === month.slice(0, 7)}
                    selected={d === selected}
                    leads={byDay.get(d) ?? []}
                    activity={activityByDay.get(d) ?? []}
                    hunts={huntsByDay.get(d) ?? []}
                    tasks={tasksByDay.get(d) ?? []}
                    onSelect={() => setSelected(d)}
                  />
                ))}
              </div>
              <p className="border-t border-ink-700/70 px-4 py-2.5 text-xs text-ink-400">
                Drag a lead to another day to move its follow-up. Click a day to see who to call, its tasks and what happened.
              </p>
            </section>

            <DayPanel
              date={selected}
              today={today}
              leads={byDay.get(selected) ?? []}
              overdue={selected === today ? overdue : []}
              activity={activityByDay.get(selected) ?? []}
              hunts={huntsByDay.get(selected) ?? []}
              tasks={tasksByDay.get(selected) ?? []}
              who={who}
              loadingActivity={cal.isLoading}
              actions={{ move, log }}
              autopilotNote={autopilot}
            />
          </div>
          <DragOverlay dropAnimation={null}>{dragging && <Chip lead={dragging} today={today} overlay />}</DragOverlay>
        </DndContext>
      )}
    </>
  );
}

function groupBy<T>(items: T[], key: (t: T) => string) {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    const list = m.get(k);
    if (list) list.push(it);
    else m.set(k, [it]);
  }
  return m;
}

// ---------- Month grid ----------

const MAX_CHIPS = 3;

function DayCell(p: {
  date: string;
  today: string;
  inMonth: boolean;
  selected: boolean;
  leads: LeadSummary[];
  activity: CalendarActivity[];
  hunts: CalendarHunt[];
  tasks: Task[];
  onSelect: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: p.date });
  const isToday = p.date === p.today;
  const contacts = p.activity.filter((a) => a.type !== 'note').length;
  const added = p.hunts.reduce((n, h) => n + h.added, 0);
  const shownLeads = p.leads.slice(0, MAX_CHIPS);
  const shownTasks = p.tasks.slice(0, MAX_CHIPS - shownLeads.length);
  const more = p.leads.length + p.tasks.length - shownLeads.length - shownTasks.length;
  return (
    <div
      ref={setNodeRef}
      onClick={p.onSelect}
      className={`group relative min-h-16 cursor-pointer border-r border-b border-ink-700/50 p-1 transition sm:min-h-28 sm:p-1.5 [&:nth-child(7n)]:border-r-0 ${
        p.inMonth ? '' : 'bg-ink-950/40'
      } ${p.selected ? 'bg-forge-500/5 ring-1 ring-forge-500/50 ring-inset' : 'hover:bg-ink-850'} ${isOver ? 'bg-forge-500/10' : ''}`}
      aria-label={`${dayTitle(p.date)}: ${plural(p.leads.length, 'follow-up')}${p.tasks.length ? `, ${plural(p.tasks.length, 'task')}` : ''}`}
    >
      <div className="mb-1 flex items-center justify-between">
        <span
          className={`flex h-6 w-6 items-center justify-center rounded-full text-xs tabular-nums ${
            isToday ? 'bg-forge-500 font-semibold text-ink-950' : p.inMonth ? 'text-ink-300' : 'text-ink-600'
          }`}
        >
          {Number(p.date.slice(8))}
        </span>
        <span className="hidden items-center gap-1.5 text-[10px] text-ink-400 sm:flex">
          {contacts > 0 && (
            <span className="inline-flex items-center gap-0.5" title={`${plural(contacts, 'call, email or visit', 'calls, emails or visits')} logged`}>
              <MessageSquare className="h-3 w-3" /> {contacts}
            </span>
          )}
          {added > 0 && (
            <span className="inline-flex items-center gap-0.5 text-violet-300" title={`Hermes added ${plural(added, 'lead')}`}>
              <Search className="h-3 w-3" /> +{added}
            </span>
          )}
        </span>
      </div>
      {/* Phones: just dots. Bigger screens: names. */}
      <div className="flex flex-wrap gap-0.5 sm:hidden">
        {p.leads.slice(0, 6).map((l) => (
          <span key={l.id} className={`h-1.5 w-1.5 rounded-full ${l.followUpDate! < p.today ? 'bg-red-400' : STATUS_DOT[l.status]}`} />
        ))}
        {p.tasks.slice(0, 4).map((t) => <span key={`t${t.id}`} className={`h-1.5 w-1.5 rounded-sm ${t.doneAt ? 'bg-ink-600' : 'bg-violet-400'}`} />)}
      </div>
      <div className="hidden space-y-1 sm:block">
        {shownLeads.map((l) => <DraggableChip key={l.id} lead={l} today={p.today} />)}
        {shownTasks.map((t) => <TaskChip key={`t${t.id}`} task={t} today={p.today} />)}
        {more > 0 && <div className="px-1 text-[11px] text-ink-400">+{more} more</div>}
      </div>
    </div>
  );
}

function DraggableChip({ lead, today }: { lead: LeadSummary; today: string }) {
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: `lead-${lead.id}`, data: { leadId: lead.id } });
  return (
    <div ref={setNodeRef} {...listeners} {...attributes} className={`touch-manipulation ${isDragging ? 'opacity-30' : ''}`} aria-label={`${lead.name}. Press space to pick up and move to another day.`}>
      <Chip lead={lead} today={today} />
    </div>
  );
}

function Chip({ lead: l, today, overlay }: { lead: LeadSummary; today: string; overlay?: boolean }) {
  const late = l.followUpDate! < today;
  return (
    <div
      className={`flex cursor-grab items-center gap-1.5 truncate rounded-md border px-1.5 py-0.5 text-[11px] leading-5 select-none active:cursor-grabbing ${
        late ? 'border-red-500/40 bg-red-500/10 text-red-200' : 'border-ink-700 bg-ink-850 text-ink-100'
      } ${overlay ? 'w-44 shadow-2xl ring-1 ring-forge-500/50' : ''}`}
      title={`${l.name} — ${l.status}${late ? ' (overdue)' : ''}`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_DOT[l.status]}`} />
      <span className="truncate">{l.name}</span>
      {l.assignedTo && <Initial name={l.assignedTo} />}
    </div>
  );
}

/** First letter of who's working on it; the full name is in the tooltip and the day panel. */
function Initial({ name }: { name: string }) {
  const team = useTeam();
  const i = team.indexOf(name);
  const tone = i === 0 ? 'bg-forge-500/25 text-forge-200' : i === 1 ? 'bg-sky-500/25 text-sky-200' : 'bg-ink-700 text-ink-300';
  return (
    <span className={`ml-auto flex h-4 min-w-4 shrink-0 items-center justify-center rounded px-0.5 text-[9px] font-bold ${tone}`} title={name} aria-label={name}>
      {name.slice(0, 2)}
    </span>
  );
}

function TaskChip({ task: t, today }: { task: Task; today: string }) {
  const late = !t.doneAt && t.dueDate! < today;
  return (
    <div
      className={`flex items-center gap-1.5 truncate rounded-md border px-1.5 py-0.5 text-[11px] leading-5 ${
        t.doneAt ? 'border-ink-700/60 text-ink-400 line-through' : late ? 'border-red-500/40 bg-red-500/10 text-red-200' : 'border-violet-500/30 bg-violet-500/10 text-violet-100'
      }`}
      title={`Task: ${t.title}${t.assignee ? ` — ${t.assignee}` : ''}${t.doneAt ? ' (done)' : ''}`}
    >
      <CircleCheck className="h-3 w-3 shrink-0" />
      <span className="truncate">{t.title}</span>
      {t.assignee && <Initial name={t.assignee} />}
    </div>
  );
}

// ---------- Day panel ----------

type Actions = ReturnType<typeof useLeadActions>;

function DayPanel(p: {
  date: string;
  today: string;
  leads: LeadSummary[];
  overdue: LeadSummary[];
  activity: CalendarActivity[];
  hunts: CalendarHunt[];
  tasks: Task[];
  who: string;
  loadingActivity: boolean;
  actions: Actions;
  autopilotNote?: { enabled: boolean; days: Record<string, number>; closeAfterDays: number };
}) {
  const isPast = p.date < p.today;
  const [adding, setAdding] = useState(false);
  const nothing = !p.leads.length && !p.overdue.length && !p.activity.length && !p.hunts.length && !p.tasks.length;
  return (
    <aside className="space-y-4">
      <section className="card">
        <div className="border-b border-ink-700/70 px-4 py-3">
          <h2 className="font-semibold">{p.date === p.today ? 'Today' : dayTitle(p.date)}</h2>
          {p.date === p.today && <div className="text-xs text-ink-400">{dayTitle(p.date)}</div>}
        </div>
        <div className="space-y-5 p-4">
          {p.overdue.length > 0 && (
            <Group title="Overdue" tone="text-red-300" count={p.overdue.length}>
              {p.overdue.map((l) => <LeadRow key={l.id} lead={l} today={p.today} actions={p.actions} compact />)}
            </Group>
          )}
          {p.leads.length > 0 && (
            <Group title={isPast ? 'Was due (not done yet)' : 'Follow up'} tone={isPast ? 'text-red-300' : 'text-forge-300'} count={p.leads.length}>
              {p.leads.map((l) => <LeadRow key={l.id} lead={l} today={p.today} actions={p.actions} compact />)}
            </Group>
          )}
          {p.tasks.length > 0 && (
            <Group title="Tasks" tone="text-violet-300" count={p.tasks.length}>
              {p.tasks.map((t) => <TaskRow key={t.id} task={t} />)}
            </Group>
          )}
          {(p.activity.length > 0 || p.hunts.length > 0) && (
            <Group title="What happened" tone="text-ink-300" count={p.activity.length + p.hunts.length}>
              {p.hunts.map((h) => (
                <li key={`h${h.id}`} className="flex items-start gap-2 py-2 text-sm">
                  <Search className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" />
                  <span className="text-ink-300">
                    Hermes search ({[h.niche, h.region].filter(Boolean).join(', ') || 'any area'}) — {plural(h.added, 'lead')} added
                    {h.status === 'running' && ' so far'}
                  </span>
                </li>
              ))}
              {p.activity.map((a) => {
                const Icon = ACTIVITY_ICON[a.type];
                const auto = a.outcome === 'Closed automatically';
                return (
                  <li key={a.id} className="flex items-start gap-2 py-2 text-sm">
                    <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${auto ? 'text-red-300' : 'text-ink-400'}`} />
                    <div className="min-w-0">
                      <span className="text-ink-400">{auto ? 'Auto-closed' : ACTIVITY_VERB[a.type]} </span>
                      <Link to={`/leads/${a.businessId}`} className="font-medium hover:text-forge-300">{a.name}</Link>
                      {a.outcome && !auto && <span className="text-ink-400"> — {a.outcome}</span>}
                      <div className="text-xs text-ink-400">
                        {new Date(a.createdAt).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })}
                      </div>
                    </div>
                  </li>
                );
              })}
            </Group>
          )}
          {p.loadingActivity && <div className="flex items-center gap-2 text-sm text-ink-400"><Spinner /> Loading activity…</div>}
          {nothing && !p.loadingActivity && (
            <p className="text-sm text-ink-400">{isPast ? 'Nothing logged this day.' : 'Nothing booked. Drag a lead here to book a follow-up.'}</p>
          )}
          {adding ? (
            <div className="border-t border-ink-700/60 pt-3">
              <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wide text-violet-300 uppercase"><ListChecks className="h-3.5 w-3.5" /> New task for this day</h3>
              <TaskForm key={p.date} initial={{ dueDate: p.date, assignee: p.who || null }} onDone={() => setAdding(false)} />
            </div>
          ) : (
            <button className="btn-ghost w-full justify-center py-1.5 text-xs" onClick={() => setAdding(true)}>
              <Plus className="h-3.5 w-3.5" /> Add a task for this day
            </button>
          )}
        </div>
      </section>

      {p.autopilotNote && <AutopilotCard a={p.autopilotNote} />}
    </aside>
  );
}

function AutopilotCard({ a }: { a: { enabled: boolean; days: Record<string, number>; closeAfterDays: number } }) {
  return (
    <section className="card p-4 text-sm">
      <h3 className="mb-2 flex items-center gap-2 font-semibold">
        <Sparkles className={`h-4 w-4 ${a.enabled ? 'text-emerald-300' : 'text-ink-400'}`} /> Autopilot is {a.enabled ? 'on' : 'off'}
      </h3>
      {a.enabled ? (
        <ul className="space-y-1 text-ink-300">
          <li>New lead → call within {plural(a.days.New, 'day')}</li>
          <li>Contacted → follow up after {plural(a.days.Contacted, 'day')}</li>
          <li>Interested → follow up after {plural(a.days.Interested, 'day')}</li>
          <li>Proposal sent → chase after {plural(a.days['Proposal Sent'], 'day')}</li>
          <li>Logging a call, email or visit books the next one</li>
          {a.closeAfterDays > 0 && <li>No reply in {a.closeAfterDays} days → moved to Lost</li>}
        </ul>
      ) : (
        <p className="text-ink-400">Follow-up dates are only set by hand.</p>
      )}
      <Link to="/settings#autopilot" className="mt-3 inline-block text-forge-300 hover:underline">Change in Settings →</Link>
    </section>
  );
}

function Group({ title, tone, count, children }: { title: string; tone: string; count: number; children: ReactNode }) {
  return (
    <div>
      <h3 className={`mb-1 text-xs font-semibold tracking-wide uppercase ${tone}`}>
        {title} <span className="ml-1 text-ink-400">{count}</span>
      </h3>
      <ul className="divide-y divide-ink-700/50">{children}</ul>
    </div>
  );
}

const MOVE_OPTIONS = [
  { value: '1', label: 'Tomorrow' },
  { value: '3', label: 'In 3 days' },
  { value: '7', label: 'Next week' },
  { value: '14', label: 'In 2 weeks' },
  { value: 'clear', label: 'Clear date' },
];

/** One lead to follow up: call/email, log what you did (Autopilot books the next one), or move it. */
function LeadRow({ lead: l, today, actions, compact }: { lead: LeadSummary; today: string; actions: Actions; compact?: boolean }) {
  const team = useTeam();
  const tel = telHref(l.phone);
  const mail = mailHref(l.email);
  const busy = (actions.log.isPending && actions.log.variables?.id === l.id) || (actions.move.isPending && actions.move.variables?.id === l.id);
  return (
    <li className={`py-2.5 ${compact ? '' : 'flex flex-wrap items-center gap-3 px-4'}`}>
      <div className={`flex min-w-0 items-center gap-2 ${compact ? '' : 'flex-1'}`}>
        <ScorePill score={l.score} />
        <Link to={`/leads/${l.id}`} className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-medium hover:text-forge-300">{l.name}</span>
            {l.source === 'hermes' && <HermesBadge />}
          </div>
          <div className="truncate text-xs text-ink-400">{l.niche} · {l.suburb ?? l.region}</div>
        </Link>
        {!compact && <FollowUpChip date={l.followUpDate} today={today} />}
        {l.assignedTo && <PersonChip name={l.assignedTo} team={team} />}
        <StatusBadge status={l.status} />
      </div>
      <div className={`flex flex-wrap items-center gap-1.5 ${compact ? 'mt-2 pl-10' : ''}`}>
        {tel && <a href={tel} className="btn-ghost px-2.5 py-1" aria-label={`Call ${l.name}`} title="Call"><Phone className="h-3.5 w-3.5" /></a>}
        {mail && <a href={mail} className="btn-ghost px-2.5 py-1" aria-label={`Email ${l.name}`} title="Email"><Mail className="h-3.5 w-3.5" /></a>}
        <button className="btn-ghost px-2.5 py-1 text-xs" disabled={busy} onClick={() => actions.log.mutate({ id: l.id, type: 'call' })} title="Log a call — the next follow-up is booked for you">
          <CalendarCheck className="h-3.5 w-3.5" /> Called
        </button>
        <button className="btn-ghost px-2.5 py-1 text-xs" disabled={busy} onClick={() => actions.log.mutate({ id: l.id, type: 'email' })} title="Log an email — the next follow-up is booked for you">
          <Mail className="h-3.5 w-3.5" /> Emailed
        </button>
        <select
          className="input w-auto py-1 text-xs"
          value=""
          disabled={busy}
          aria-label={`Move follow-up for ${l.name}`}
          onChange={(e) => {
            const v = e.target.value;
            if (v) actions.move.mutate({ id: l.id, date: v === 'clear' ? null : addDays(today, Number(v)) });
          }}
        >
          <option value="">Move to…</option>
          {MOVE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        {busy && <Spinner />}
      </div>
    </li>
  );
}

// ---------- List view ----------

function AgendaList({ leads, today, actions }: { leads: LeadSummary[]; today: string; actions: Actions }) {
  const tomorrow = addDays(today, 1);
  const weekEnd = addDays(today, 7);
  const sorted = [...leads].sort((a, b) => a.followUpDate!.localeCompare(b.followUpDate!) || b.score - a.score);
  const groups = [
    { key: 'overdue', title: 'Overdue', tone: 'text-red-300', leads: sorted.filter((l) => l.followUpDate! < today) },
    { key: 'today', title: 'Today', tone: 'text-forge-300', leads: sorted.filter((l) => l.followUpDate === today) },
    { key: 'tomorrow', title: 'Tomorrow', tone: 'text-ink-100', leads: sorted.filter((l) => l.followUpDate === tomorrow) },
    { key: 'week', title: 'Next 7 days', tone: 'text-ink-100', leads: sorted.filter((l) => l.followUpDate! > tomorrow && l.followUpDate! <= weekEnd) },
    { key: 'later', title: 'Later', tone: 'text-ink-300', leads: sorted.filter((l) => l.followUpDate! > weekEnd) },
  ].filter((g) => g.leads.length > 0);

  if (!groups.length)
    return (
      <EmptyState icon={<CalendarCheck className="h-6 w-6" />} title="No follow-ups booked">
        With Autopilot on, every new lead gets a follow-up date by itself. You can also set one on any lead page.
      </EmptyState>
    );
  return (
    <div className="space-y-8">
      {groups.map((g) => (
        <section key={g.key}>
          <h2 className={`mb-2 text-sm font-semibold tracking-wide uppercase ${g.tone}`}>
            {g.title} <span className="ml-1 text-ink-400">{g.leads.length}</span>
          </h2>
          <ul className="card divide-y divide-ink-700/50">
            {g.leads.map((l) => <LeadRow key={l.id} lead={l} today={today} actions={actions} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}
