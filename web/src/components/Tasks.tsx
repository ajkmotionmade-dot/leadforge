import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Plus, Sparkles, Trash2 } from 'lucide-react';
import { DEFAULT_TEAM } from '@shared/constants';
import type { Task } from '@shared/types';
import { localDate } from '@shared/dates';
import { del, patch, post } from '../lib/api';
import { useSettings } from '../lib/hooks';
import { formatDay } from '../lib/format';
import { ErrorBox, Spinner } from './ui';

/** The two people sharing the login, from Settings. */
export function useTeam(): string[] {
  return useSettings().data?.team ?? DEFAULT_TEAM;
}

/** Name pill. The first person is amber, the second sky blue; the name is always written, so colour is just a hint. */
export function PersonChip({ name, team, className = '' }: { name: string | null; team: string[]; className?: string }) {
  if (!name) return <span className={`text-xs text-ink-400 ${className}`}>Nobody</span>;
  const i = team.indexOf(name);
  const tone = i === 0 ? 'border-forge-500/40 bg-forge-500/10 text-forge-300' : i === 1 ? 'border-sky-500/40 bg-sky-500/10 text-sky-300' : 'border-ink-600 bg-ink-800 text-ink-300';
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${tone} ${className}`}>
      <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-current/20 text-[9px] leading-none font-bold" aria-hidden>
        {name.slice(0, 1).toUpperCase()}
      </span>
      {name}
    </span>
  );
}

/** "Who's working on this?" picker. Keeps an old free-text name visible if it isn't one of the two. */
export function WhoSelect({
  value,
  onChange,
  disabled,
  className = '',
  label = "Who's working on this?",
  emptyLabel = 'Nobody yet',
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  disabled?: boolean;
  className?: string;
  label?: string;
  emptyLabel?: string;
}) {
  const team = useTeam();
  const options = value && !team.includes(value) ? [...team, value] : team;
  return (
    <select
      className={`input w-auto py-1.5 ${className}`}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value || null)}
      disabled={disabled}
      aria-label={label}
      title={label}
    >
      <option value="">{emptyLabel}</option>
      {options.map((n) => (
        <option key={n} value={n}>{n}</option>
      ))}
    </select>
  );
}

export function useTaskInvalidate() {
  const qc = useQueryClient();
  return () => {
    for (const key of ['atlas', 'calendar', 'lead', 'tasks']) qc.invalidateQueries({ queryKey: [key] });
  };
}

export function dueLabel(dueDate: string | null, doneAt: string | null) {
  if (!dueDate) return { text: 'No date', tone: 'text-ink-400' };
  const today = localDate();
  if (!doneAt && dueDate < today) return { text: `Overdue · ${formatDay(dueDate, true)}`, tone: 'text-red-300' };
  if (dueDate === today) return { text: 'Today', tone: doneAt ? 'text-ink-400' : 'text-forge-300' };
  return { text: formatDay(dueDate, true), tone: 'text-ink-400' };
}

export function TaskRow({ task, showLead = true }: { task: Task; showLead?: boolean }) {
  const team = useTeam();
  const invalidate = useTaskInvalidate();
  const toggle = useMutation({ mutationFn: () => patch(`/tasks/${task.id}`, { done: !task.doneAt }), onSuccess: invalidate });
  const remove = useMutation({ mutationFn: () => del(`/tasks/${task.id}`), onSuccess: invalidate });
  const due = dueLabel(task.dueDate, task.doneAt);
  return (
    <li className="group flex items-start gap-3 py-2">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 shrink-0 accent-forge-500"
        checked={Boolean(task.doneAt)}
        onChange={() => toggle.mutate()}
        disabled={toggle.isPending}
        aria-label={`Done: ${task.title}`}
      />
      <div className="min-w-0 flex-1 text-sm">
        <div className={task.doneAt ? 'text-ink-400 line-through' : 'text-ink-100'}>
          {task.title}
          {task.createdBy === 'atlas' && <Sparkles className="ml-1 inline h-3 w-3 text-violet-300" aria-label="Suggested by Atlas" />}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <PersonChip name={task.assignee} team={team} />
          <span className={due.tone}>{due.text}</span>
          {showLead && task.businessId && (
            <Link to={`/leads/${task.businessId}`} className="truncate text-ink-400 hover:text-ink-100">
              · {task.leadName}
            </Link>
          )}
        </div>
      </div>
      <button
        className="rounded p-1 text-ink-600 opacity-0 transition group-hover:opacity-100 hover:text-red-300 focus:opacity-100"
        onClick={() => window.confirm('Delete this task?') && remove.mutate()}
        aria-label={`Delete task: ${task.title}`}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </li>
  );
}

/** Add a task: what, who, when, and (optionally) which lead. */
export function TaskForm({
  businessId = null,
  initial,
  createdBy = 'you',
  onDone,
  submitLabel = 'Add task',
}: {
  businessId?: number | null;
  initial?: { title?: string; assignee?: string | null; dueDate?: string | null };
  createdBy?: 'you' | 'atlas';
  onDone?: () => void;
  submitLabel?: string;
}) {
  const invalidate = useTaskInvalidate();
  const [title, setTitle] = useState(initial?.title ?? '');
  const [assignee, setAssignee] = useState<string | null>(initial?.assignee ?? null);
  const [dueDate, setDueDate] = useState(initial?.dueDate ?? localDate());
  const add = useMutation({
    mutationFn: () => post<Task>('/tasks', { title, assignee, dueDate: dueDate || null, businessId, createdBy }),
    onSuccess: () => {
      invalidate();
      setTitle('');
      onDone?.();
    },
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) add.mutate();
      }}
      className="space-y-2"
    >
      <input className="input" placeholder="What needs doing?" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Task" maxLength={200} />
      <div className="flex flex-wrap items-center gap-2">
        <WhoSelect value={assignee} onChange={setAssignee} label="Who does it?" emptyLabel="Either of us" />
        <label className="relative">
          <span className="sr-only">Due date</span>
          <CalendarDays className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-ink-400" />
          <input type="date" className="input w-auto py-1.5 pl-8" value={dueDate ?? ''} onChange={(e) => setDueDate(e.target.value)} />
        </label>
        <button className="btn-primary py-1.5" disabled={!title.trim() || add.isPending}>
          {add.isPending ? <Spinner /> : <Plus className="h-4 w-4" />} {submitLabel}
        </button>
      </div>
      {add.error && <ErrorBox error={add.error} />}
    </form>
  );
}
