import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, KeyRound, Mail, Phone, Plus, Sparkles } from 'lucide-react';
import type { AtlasAdvice, AtlasLeadRow, AtlasToday, Task } from '@shared/types';
import { get, post } from '../lib/api';
import { formatDay, mailHref, telHref } from '../lib/format';
import { ErrorBox, LoadingBlock, PageHeader, Spinner } from '../components/ui';
import { StatusBadge } from '../components/LeadBits';
import { AdviceStep } from '../components/ClientWork';
import { AtlasChat } from '../components/AtlasChat';
import { PersonChip, TaskForm, TaskRow, useTeam } from '../components/Tasks';

/** All / one person. Shared by Atlas and the Calendar. */
export function PersonFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const team = useTeam();
  const options = [{ v: '', l: 'Everyone' }, ...team.map((t) => ({ v: t, l: t }))];
  return (
    <div role="radiogroup" aria-label="Show work for" className="inline-flex rounded-lg border border-ink-700 bg-ink-900 p-0.5">
      {options.map((o) => (
        <button
          key={o.v}
          role="radio"
          aria-checked={value === o.v}
          onClick={() => onChange(o.v)}
          className={`rounded-md px-3 py-1.5 text-sm transition-colors ${value === o.v ? 'bg-ink-700 font-medium text-ink-100' : 'text-ink-400 hover:text-ink-100'}`}
        >
          {o.l}
        </button>
      ))}
    </div>
  );
}

export function AtlasPage() {
  const [params, setParams] = useSearchParams();
  const who = params.get('who') ?? '';
  const setWho = (v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set('who', v);
    else next.delete('who');
    setParams(next, { replace: true });
  };
  const team = useTeam();
  const q = useQuery({ queryKey: ['atlas'], queryFn: () => get<AtlasToday>('/atlas'), refetchInterval: 60_000 });
  const plan = useMutation({ mutationFn: () => post<AtlasAdvice>('/atlas/advice') });

  if (q.isLoading) return <LoadingBlock />;
  if (q.error || !q.data) return <ErrorBox error={q.error} />;
  const d = q.data;

  // "AJ" shows AJ's leads and tasks, plus anything nobody has picked up yet.
  const mine = (name: string | null) => !who || name === who || !name;
  const leads = (rows: AtlasLeadRow[]) => rows.filter((r) => mine(r.assignedTo));
  const tasks = (rows: Task[]) => rows.filter((t) => mine(t.assignee));
  const call = leads(d.call);
  const email = leads(d.email);
  const overdue = leads(d.overdue);
  const t = { overdue: tasks(d.tasks.overdue), today: tasks(d.tasks.today), upcoming: tasks(d.tasks.upcoming), noDate: tasks(d.tasks.noDate) };
  const nothingToday = !call.length && !email.length && !overdue.length && !t.overdue.length && !t.today.length;

  return (
    <>
      <PageHeader
        title="Atlas"
        subtitle="Hermes finds the leads. Atlas keeps them organised: who to call, who to email, what's overdue, and the next step for every client."
        actions={<PersonFilter value={who} onChange={setWho} />}
      />

      {!d.aiReady && (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-ink-700 bg-ink-900 p-4 text-sm">
          <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-forge-300" />
          <p className="text-ink-300">
            The lists on this page work without AI. To chat with Atlas and let it write a plan for the day, add your OpenAI key in{' '}
            <Link to="/settings" className="font-medium text-forge-300 hover:underline">Settings → API keys &amp; pitch</Link> (the same key the AI pitch uses).
          </p>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3 [&>*]:min-w-0">
        <div className="space-y-6 lg:col-span-2">
          <AtlasChat aiReady={d.aiReady} />
          {d.aiReady && (
            <section className="card p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-semibold">Today’s plan</h2>
                  <p className="text-sm text-ink-400">Atlas reads the lists below, the checklists and the notes, and splits the day between {team.join(' and ')}.</p>
                </div>
                <button className="btn-primary" onClick={() => plan.mutate()} disabled={plan.isPending}>
                  {plan.isPending ? <Spinner /> : <Sparkles className="h-4 w-4" />} {plan.data ? 'Ask again' : 'Ask Atlas'}
                </button>
              </div>
              {plan.error && <div className="mt-3"><ErrorBox error={plan.error} /></div>}
              {plan.data && (
                <div className="mt-4 space-y-2 text-sm">
                  {plan.data.summary && <p className="text-ink-300">{plan.data.summary}</p>}
                  <ul className="space-y-1.5">
                    {plan.data.steps.map((s, i) => (
                      <AdviceStep key={i} text={s.text} assignee={s.assignee} leadId={s.leadId} leadName={d.nextSteps.find((r) => r.id === s.leadId)?.name} team={team} />
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          <section className="card">
            <div className="border-b border-ink-700/70 px-5 py-3.5">
              <h2 className="font-semibold">To-do for today · {formatDay(d.today)}</h2>
            </div>
            {nothingToday ? (
              <p className="p-5 text-sm text-ink-400">Nothing due today{who ? ` for ${who}` : ''}. Have a look at the next steps below.</p>
            ) : (
              <div className="divide-y divide-ink-700/60">
                <TodoGroup title="Overdue" tone="bad" icon={<AlertTriangle className="h-4 w-4" />} rows={overdue} team={team} showDue />
                <TodoGroup title="Call today" icon={<Phone className="h-4 w-4" />} rows={call} team={team} />
                <TodoGroup title="Email today" icon={<Mail className="h-4 w-4" />} rows={email} team={team} />
                {(t.overdue.length > 0 || t.today.length > 0) && (
                  <div className="px-5 py-3">
                    <h3 className="mb-1 text-sm font-semibold text-ink-300">Tasks due</h3>
                    <ul className="divide-y divide-ink-700/40">
                      {[...t.overdue, ...t.today].map((x) => <TaskRow key={x.id} task={x} />)}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="card">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-ink-700/70 px-5 py-3.5">
              <h2 className="font-semibold">Next step for each client</h2>
              <span className="text-xs text-ink-400">From their stage and checklist · best leads first</span>
            </div>
            {leads(d.nextSteps).length === 0 ? (
              <p className="p-5 text-sm text-ink-400">No open leads{who ? ` for ${who}` : ''}.</p>
            ) : (
              <ul className="divide-y divide-ink-700/50">
                {leads(d.nextSteps).map((r) => <NextStepRow key={r.id} row={r} team={team} />)}
              </ul>
            )}
          </section>
        </div>

        <aside className="space-y-6">
          <section className="card p-5">
            <h2 className="mb-3 font-semibold">Add a task</h2>
            <TaskForm initial={{ assignee: who || null }} />
          </section>
          <section className="card p-5">
            <h2 className="mb-1 font-semibold">Tasks</h2>
            <p className="mb-3 text-xs text-ink-400">Also on the Calendar, on their due day.</p>
            <TaskGroup title="Overdue" tasks={t.overdue} tone="text-red-300" />
            <TaskGroup title="Today" tasks={t.today} tone="text-forge-300" />
            <TaskGroup title="Next 7 days" tasks={t.upcoming} />
            <TaskGroup title="No date" tasks={t.noDate} />
            {!t.overdue.length && !t.today.length && !t.upcoming.length && !t.noDate.length && <p className="text-sm text-ink-400">No open tasks.</p>}
          </section>
        </aside>
      </div>
    </>
  );
}

function TodoGroup({ title, icon, rows, team, tone, showDue }: { title: string; icon: ReactNode; rows: AtlasLeadRow[]; team: string[]; tone?: 'bad'; showDue?: boolean }) {
  if (!rows.length) return null;
  return (
    <div className="px-5 py-3">
      <h3 className={`mb-1 flex items-center gap-2 text-sm font-semibold ${tone === 'bad' ? 'text-red-300' : 'text-ink-300'}`}>
        {icon} {title} <span className="font-normal text-ink-400">· {rows.length}</span>
      </h3>
      <ul className="divide-y divide-ink-700/40">
        {rows.map((r) => {
          const tel = telHref(r.phone);
          const mail = mailHref(r.email);
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <div className="min-w-0 flex-1">
                <Link to={`/leads/${r.id}`} className="font-medium hover:text-forge-300">{r.name}</Link>
                <div className="text-xs text-ink-400">
                  {r.nextStep.text}
                  {showDue && r.followUpDate && <span className="text-red-300"> · due {formatDay(r.followUpDate, true)}</span>}
                </div>
              </div>
              <PersonChip name={r.assignedTo} team={team} />
              <StatusBadge status={r.status} />
              {tel && <a href={tel} className="btn-ghost px-2.5 py-1.5" aria-label={`Call ${r.name}`} title={r.phone ?? ''}><Phone className="h-4 w-4" /></a>}
              {mail && <a href={mail} className="btn-ghost px-2.5 py-1.5" aria-label={`Email ${r.name}`} title={r.email ?? ''}><Mail className="h-4 w-4" /></a>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function NextStepRow({ row: r, team }: { row: AtlasLeadRow; team: string[] }) {
  const [adding, setAdding] = useState(false);
  return (
    <li className="px-5 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link to={`/leads/${r.id}`} className="font-medium hover:text-forge-300">{r.name}</Link>
            <StatusBadge status={r.status} />
            <span className="text-xs text-ink-400 tabular-nums">Checklist {r.checklistDone}/{r.checklistTotal}</span>
          </div>
          <div className="mt-0.5 text-sm">
            <span className="text-violet-200">{r.nextStep.text}</span>
            <span className="text-ink-400"> · {r.nextStep.why}</span>
          </div>
        </div>
        <PersonChip name={r.assignedTo} team={team} />
        {!adding && (
          <button className="btn-ghost px-2.5 py-1 text-xs" onClick={() => setAdding(true)}>
            <Plus className="h-3.5 w-3.5" /> Task
          </button>
        )}
      </div>
      {adding && (
        <div className="mt-2">
          <TaskForm businessId={r.id} createdBy="atlas" initial={{ title: r.nextStep.text, assignee: r.assignedTo }} onDone={() => setAdding(false)} />
        </div>
      )}
    </li>
  );
}

function TaskGroup({ title, tasks, tone = 'text-ink-300' }: { title: string; tasks: Task[]; tone?: string }) {
  if (!tasks.length) return null;
  return (
    <div className="mb-3 last:mb-0">
      <h3 className={`text-xs font-semibold tracking-wide uppercase ${tone}`}>{title}</h3>
      <ul className="divide-y divide-ink-700/40">{tasks.map((t) => <TaskRow key={t.id} task={t} />)}</ul>
    </div>
  );
}
