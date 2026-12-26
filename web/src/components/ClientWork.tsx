import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { ExternalLink, Link2, ListChecks, Plus, Sparkles, StickyNote, Trash2, UserRound } from 'lucide-react';
import { PREFERRED_CONTACT, type PreferredContact } from '@shared/constants';
import type { AtlasAdvice, LeadDetail } from '@shared/types';
import { localDate } from '@shared/dates';
import { del, patch, post } from '../lib/api';
import { displayHost, formatDateTime, formatDay, safeHref } from '../lib/format';
import { ErrorBox, Spinner } from './ui';
import { Section } from '../pages/LeadPage';
import { PersonChip, TaskForm, TaskRow, useTeam } from './Tasks';

type OnChange = (lead: LeadDetail) => void;
const ticked = (iso: string) => formatDay(localDate(new Date(iso)), true);

// ---------- Checklist ----------

export function ChecklistPanel({ lead, onChange }: { lead: LeadDetail; onChange: OnChange }) {
  const [label, setLabel] = useState('');
  const toggle = useMutation({
    mutationFn: ({ id, done }: { id: number; done: boolean }) => patch<LeadDetail>(`/leads/${lead.id}/checklist/${id}`, { done }),
    onSuccess: onChange,
  });
  const add = useMutation({
    mutationFn: () => post<LeadDetail>(`/leads/${lead.id}/checklist`, { label }),
    onSuccess: (l) => {
      onChange(l);
      setLabel('');
    },
  });
  const remove = useMutation({ mutationFn: (id: number) => del<LeadDetail>(`/leads/${lead.id}/checklist/${id}`), onSuccess: onChange });

  const done = lead.checklist.filter((c) => c.doneAt).length;
  const total = lead.checklist.length;
  return (
    <Section
      title="Checklist"
      actions={
        <span className="text-sm font-medium text-ink-100 tabular-nums" aria-live="polite">
          {done} of {total} done
        </span>
      }
    >
      <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-ink-800" role="progressbar" aria-label="Checklist progress" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <div className="h-full rounded-full bg-emerald-500 transition-[width]" style={{ width: total ? `${(done / total) * 100}%` : 0 }} />
      </div>
      <ul className="divide-y divide-ink-700/50">
        {lead.checklist.map((c) => (
          <li key={c.id} className="group flex items-center gap-3 py-2">
            <input
              id={`chk-${c.id}`}
              type="checkbox"
              className="h-4 w-4 shrink-0 accent-emerald-500"
              checked={Boolean(c.doneAt)}
              onChange={() => toggle.mutate({ id: c.id, done: !c.doneAt })}
              disabled={toggle.isPending}
            />
            <label htmlFor={`chk-${c.id}`} className="min-w-0 flex-1 cursor-pointer text-sm">
              <span className={c.doneAt ? 'text-ink-300' : 'text-ink-100'}>{c.label}</span>
              {c.hint && <span className="block text-xs text-ink-400">{c.hint}</span>}
            </label>
            {c.doneAt && <span className="shrink-0 text-xs text-emerald-300">Ticked {ticked(c.doneAt)}</span>}
            {!c.key && (
              <button
                className="rounded p-1 text-ink-600 opacity-0 transition group-hover:opacity-100 hover:text-red-300 focus:opacity-100"
                onClick={() => window.confirm(`Delete “${c.label}” from this checklist?`) && remove.mutate(c.id)}
                aria-label={`Delete checklist item: ${c.label}`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (label.trim()) add.mutate();
        }}
      >
        <input className="input" placeholder="Add your own item, e.g. Logo received" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} aria-label="New checklist item" />
        <button className="btn-ghost shrink-0" disabled={!label.trim() || add.isPending}>
          {add.isPending ? <Spinner /> : <Plus className="h-4 w-4" />} Add
        </button>
      </form>
      <p className="mt-2 text-xs text-ink-400">Logging a call or an email in the Outreach log ticks “Cold call made” or “Cold email sent” for you.</p>
      {(toggle.error || add.error || remove.error) && <div className="mt-2"><ErrorBox error={toggle.error || add.error || remove.error} /></div>}
    </Section>
  );
}

// ---------- Client folder ----------

function FolderPart({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="py-4 first:pt-0 last:pb-0">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink-100">
        <span className="text-ink-400">{icon}</span> {title}
      </h3>
      {children}
    </div>
  );
}

const CONTACT_WORDS: Record<PreferredContact, string> = { phone: 'Phone', email: 'Email', text: 'Text' };

export function ClientFolder({ lead, onChange }: { lead: LeadDetail; onChange: OnChange }) {
  return (
    <Section title="Client folder">
      <div className="divide-y divide-ink-700/50">
        <FolderPart icon={<StickyNote className="h-4 w-4" />} title="Notes">
          <NotesPart lead={lead} onChange={onChange} />
        </FolderPart>
        <FolderPart icon={<Link2 className="h-4 w-4" />} title="Website links">
          <LinksPart lead={lead} onChange={onChange} />
        </FolderPart>
        <FolderPart icon={<UserRound className="h-4 w-4" />} title="Client info">
          <InfoPart lead={lead} onChange={onChange} />
        </FolderPart>
      </div>
    </Section>
  );
}

function NotesPart({ lead, onChange }: { lead: LeadDetail; onChange: OnChange }) {
  const [body, setBody] = useState('');
  const add = useMutation({
    mutationFn: () => post<LeadDetail>(`/leads/${lead.id}/notes`, { body }),
    onSuccess: (l) => {
      onChange(l);
      setBody('');
    },
  });
  const remove = useMutation({ mutationFn: (id: number) => del<LeadDetail>(`/leads/${lead.id}/notes/${id}`), onSuccess: onChange });
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (body.trim()) add.mutate();
        }}
        className="space-y-2"
      >
        <textarea className="input min-h-20" placeholder="What did you learn? Budget, timing, what they want…" value={body} onChange={(e) => setBody(e.target.value)} aria-label="New note" />
        <div className="flex justify-end">
          <button className="btn-primary py-1.5" disabled={!body.trim() || add.isPending}>
            {add.isPending ? <Spinner /> : <Plus className="h-4 w-4" />} Add note
          </button>
        </div>
      </form>
      {add.error && <ErrorBox error={add.error} />}
      {lead.clientNotes.length === 0 ? (
        <p className="mt-2 text-sm text-ink-400">No notes yet.</p>
      ) : (
        <ol className="mt-3 space-y-2">
          {lead.clientNotes.map((n) => (
            <li key={n.id} className="group rounded-lg border border-ink-700/60 bg-ink-950/40 px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-ink-400">{formatDateTime(n.createdAt)}</span>
                <button
                  className="rounded p-1 text-ink-600 opacity-0 transition group-hover:opacity-100 hover:text-red-300 focus:opacity-100"
                  onClick={() => window.confirm('Delete this note?') && remove.mutate(n.id)}
                  aria-label="Delete note"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="mt-0.5 text-sm whitespace-pre-wrap text-ink-100">{n.body}</p>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

const LINK_LABELS = ['Current site', 'Our draft', 'New site', 'Facebook', 'Instagram', 'Google Business'];

function LinksPart({ lead, onChange }: { lead: LeadDetail; onChange: OnChange }) {
  const [label, setLabel] = useState('Our draft');
  const [url, setUrl] = useState('');
  const add = useMutation({
    mutationFn: () => post<LeadDetail>(`/leads/${lead.id}/links`, { label, url }),
    onSuccess: (l) => {
      onChange(l);
      setUrl('');
    },
  });
  const remove = useMutation({ mutationFn: (id: number) => del<LeadDetail>(`/leads/${lead.id}/links/${id}`), onSuccess: onChange });
  return (
    <>
      {lead.clientLinks.length === 0 ? (
        <p className="mb-2 text-sm text-ink-400">No links saved yet.</p>
      ) : (
        <ul className="mb-3 space-y-1.5">
          {lead.clientLinks.map((l) => {
            const href = safeHref(l.url);
            return (
              <li key={l.id} className="group flex items-center gap-3 text-sm">
                <span className="w-28 shrink-0 truncate text-ink-400" title={l.label}>{l.label}</span>
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex min-w-0 items-center gap-1 text-forge-300 hover:underline">
                    <span className="truncate" title={l.url}>{displayHost(l.url)}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                ) : (
                  <span className="truncate">{l.url}</span>
                )}
                <button
                  className="ml-auto rounded p-1 text-ink-600 opacity-0 transition group-hover:opacity-100 hover:text-red-300 focus:opacity-100"
                  onClick={() => window.confirm(`Remove the “${l.label}” link?`) && remove.mutate(l.id)}
                  aria-label={`Delete link: ${l.label}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (label.trim() && url.trim()) add.mutate();
        }}
      >
        <input className="input w-36" list="link-labels" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Link label" maxLength={80} />
        <datalist id="link-labels">{LINK_LABELS.map((l) => <option key={l} value={l} />)}</datalist>
        <input className="input min-w-0 flex-1" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Link address" maxLength={500} />
        <button className="btn-ghost shrink-0" disabled={!label.trim() || !url.trim() || add.isPending}>
          {add.isPending ? <Spinner /> : <Plus className="h-4 w-4" />} Add
        </button>
      </form>
      {add.error && <div className="mt-2"><ErrorBox error={add.error} /></div>}
    </>
  );
}

function InfoPart({ lead, onChange }: { lead: LeadDetail; onChange: OnChange }) {
  const initial = () => ({
    contactName: lead.contactName ?? '',
    contactRole: lead.contactRole ?? '',
    bestTimeToCall: lead.bestTimeToCall ?? '',
    preferredContact: (lead.preferredContact ?? '') as PreferredContact | '',
  });
  const [v, setV] = useState(initial);
  useEffect(() => setV(initial()), [lead.contactName, lead.contactRole, lead.bestTimeToCall, lead.preferredContact]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(v) !== JSON.stringify(initial());
  const save = useMutation({
    mutationFn: () =>
      patch<LeadDetail>(`/leads/${lead.id}`, {
        contactName: v.contactName || null,
        contactRole: v.contactRole || null,
        bestTimeToCall: v.bestTimeToCall || null,
        preferredContact: v.preferredContact || null,
      }),
    onSuccess: onChange,
  });
  const text = (key: 'contactName' | 'contactRole' | 'bestTimeToCall', label: string, placeholder: string) => (
    <label className="block text-sm">
      <span className="mb-1 block text-xs text-ink-400">{label}</span>
      <input className="input" value={v[key]} placeholder={placeholder} maxLength={100} onChange={(e) => setV((p) => ({ ...p, [key]: e.target.value }))} />
    </label>
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {text('contactName', 'Contact name', 'e.g. Sam Nguyen')}
        {text('contactRole', 'Role', 'e.g. Owner')}
        {text('bestTimeToCall', 'Best time to call', 'e.g. Weekdays after 2pm')}
        <fieldset className="text-sm">
          <legend className="mb-1 block text-xs text-ink-400">How they like to be contacted</legend>
          <div className="flex flex-wrap gap-1.5">
            {PREFERRED_CONTACT.map((p) => (
              <button
                type="button"
                key={p}
                aria-pressed={v.preferredContact === p}
                onClick={() => setV((x) => ({ ...x, preferredContact: x.preferredContact === p ? '' : p }))}
                className={`btn px-3 py-1.5 text-sm ${v.preferredContact === p ? 'bg-forge-500/15 text-forge-300 ring-1 ring-forge-500/40' : 'border border-ink-700 text-ink-300 hover:bg-ink-800'}`}
              >
                {CONTACT_WORDS[p]}
              </button>
            ))}
          </div>
        </fieldset>
      </div>
      <div className="mt-3 flex items-center justify-end gap-3">
        {save.isSuccess && !dirty && <span className="text-xs text-emerald-300">Saved</span>}
        <button className="btn-primary py-1.5" disabled={!dirty || save.isPending}>
          {save.isPending && <Spinner />} Save client info
        </button>
      </div>
      {save.error && <div className="mt-2"><ErrorBox error={save.error} /></div>}
    </form>
  );
}

// ---------- Atlas on the lead page ----------

export function AtlasLeadCard({ lead, aiReady }: { lead: LeadDetail; aiReady: boolean }) {
  const team = useTeam();
  const [adding, setAdding] = useState(false);
  const ask = useMutation({ mutationFn: () => post<AtlasAdvice>(`/leads/${lead.id}/atlas`) });
  const openTasks = lead.tasks.filter((t) => !t.doneAt);
  const doneTasks = lead.tasks.filter((t) => t.doneAt);

  return (
    <Section
      title="Atlas"
      actions={
        <Link to="/atlas" className="text-xs text-ink-400 hover:text-ink-100">
          Today’s list →
        </Link>
      }
    >
      <div className="rounded-lg border border-violet-500/25 bg-violet-500/5 p-3">
        <div className="text-xs font-medium tracking-wide text-violet-300 uppercase">Next step</div>
        <div className="mt-0.5 font-medium text-ink-100">{lead.nextStep.text}</div>
        <p className="mt-0.5 text-sm text-ink-400">{lead.nextStep.why}</p>
        {lead.nextStep.action !== 'none' && !adding && (
          <button className="btn-ghost mt-2 py-1 text-xs" onClick={() => setAdding(true)}>
            <Plus className="h-3.5 w-3.5" /> Make it a task
          </button>
        )}
      </div>

      {adding && (
        <div className="mt-3">
          <TaskForm
            businessId={lead.id}
            createdBy="atlas"
            initial={{ title: lead.nextStep.text, assignee: lead.assignedTo, dueDate: lead.followUpDate && lead.followUpDate > localDate() ? lead.followUpDate : localDate() }}
            onDone={() => setAdding(false)}
          />
        </div>
      )}

      <div className="mt-4">
        {aiReady ? (
          <button className="btn-ghost w-full justify-center" onClick={() => ask.mutate()} disabled={ask.isPending}>
            {ask.isPending ? <Spinner /> : <Sparkles className="h-4 w-4 text-violet-300" />} Ask Atlas about this client
          </button>
        ) : (
          <p className="text-xs text-ink-400">
            Add an OpenAI key in{' '}
            <Link to="/settings" className="text-forge-300 hover:underline">Settings → API keys &amp; pitch</Link> and Atlas can also read the notes and
            write a fuller plan. Everything else here works without it.
          </p>
        )}
        {ask.error && <div className="mt-2"><ErrorBox error={ask.error} /></div>}
        {ask.data && (
          <div className="mt-3 space-y-2 text-sm">
            {ask.data.summary && <p className="text-ink-300">{ask.data.summary}</p>}
            <ul className="space-y-1.5">
              {ask.data.steps.map((s, i) => (
                <AdviceStep key={i} text={s.text} assignee={s.assignee} leadId={lead.id} team={team} />
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="mt-4 border-t border-ink-700/60 pt-3">
        <div className="mb-1 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold"><ListChecks className="h-4 w-4 text-ink-400" /> Tasks</h3>
          {!adding && (
            <button className="btn px-2 py-1 text-xs text-ink-400 hover:text-ink-100" onClick={() => setAdding(true)}>
              <Plus className="h-3.5 w-3.5" /> Add
            </button>
          )}
        </div>
        {openTasks.length === 0 && doneTasks.length === 0 ? (
          <p className="text-sm text-ink-400">No tasks for this client.</p>
        ) : (
          <ul className="divide-y divide-ink-700/40">
            {[...openTasks, ...doneTasks.slice(0, 3)].map((t) => <TaskRow key={t.id} task={t} showLead={false} />)}
          </ul>
        )}
      </div>
    </Section>
  );
}

/** One step from Ask Atlas, with a button that turns it into a task. */
export function AdviceStep({ text, assignee, leadId, leadName, team }: { text: string; assignee: string | null; leadId: number | null; leadName?: string; team: string[] }) {
  const [open, setOpen] = useState(false);
  const [added, setAdded] = useState(false);
  return (
    <li className="rounded-lg border border-ink-700/60 bg-ink-950/40 px-3 py-2">
      <div className="flex items-start gap-2">
        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-300" aria-hidden />
        <div className="min-w-0 flex-1">
          <span className="text-ink-100">{text}</span>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
            {assignee && <PersonChip name={assignee} team={team} />}
            {leadId && leadName && <Link to={`/leads/${leadId}`} className="text-ink-400 hover:text-ink-100">{leadName}</Link>}
            {added ? (
              <span className="text-emerald-300">Added to tasks</span>
            ) : (
              !open && (
                <button className="text-forge-300 hover:underline" onClick={() => setOpen(true)}>
                  Make it a task
                </button>
              )
            )}
          </div>
        </div>
      </div>
      {open && !added && (
        <div className="mt-2">
          <TaskForm
            businessId={leadId}
            createdBy="atlas"
            initial={{ title: text, assignee, dueDate: localDate() }}
            onDone={() => {
              setOpen(false);
              setAdded(true);
            }}
          />
        </div>
      )}
    </li>
  );
}

