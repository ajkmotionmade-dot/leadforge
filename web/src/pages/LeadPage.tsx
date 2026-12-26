import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft, Check, ExternalLink, Footprints, Globe, Mail, MapPin, MessageSquare, Pencil, Phone, RefreshCw,
  StickyNote, Trash2, X,
} from 'lucide-react';
import { OUTREACH_TYPES, type OutreachType, type Status } from '@shared/constants';
import type { LeadDetail } from '@shared/types';
import { addDays, localDate } from '@shared/dates';
import { del, patch, post } from '../lib/api';
import { useLead, useSettings } from '../lib/hooks';
import { displayHost, formatDateTime, formatDay, mailHref, mapsHref, safeHref, telHref, timeAgo } from '../lib/format';
import { Badge, EmptyState, ErrorBox, LoadingBlock, Spinner } from '../components/ui';
import { FavouriteButton, HermesBadge, Modal, ScorePill, StatusSelect, siteTone } from '../components/LeadBits';
import { LeadForm } from '../components/LeadForm';
import { PitchPanel } from '../components/PitchPanel';
import { RileyPanel } from '../components/RileyPanel';
import { AtlasLeadCard, ChecklistPanel, ClientFolder } from '../components/ClientWork';
import { WhoSelect } from '../components/Tasks';

export function LeadPage() {
  const id = Number(useParams().id);
  const q = useLead(id);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const aiReady = Boolean(useSettings().data?.hasOpenaiKey);

  const refresh = (lead?: LeadDetail) => {
    if (lead) qc.setQueryData(['lead', id], lead);
    qc.invalidateQueries({ queryKey: ['leads'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) => patch<LeadDetail>(`/leads/${id}`, body),
    onSuccess: refresh,
  });
  const recheck = useMutation({
    mutationFn: () => post(`/leads/${id}/recheck`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lead', id] }),
  });
  const remove = useMutation({
    mutationFn: () => del(`/leads/${id}`),
    onSuccess: () => {
      refresh();
      navigate('/leads');
    },
  });

  if (q.isLoading) return <LoadingBlock />;
  if (q.error || !q.data) {
    return (
      <EmptyState title="Lead not found">
        <Link to="/leads" className="text-forge-300 hover:underline">Back to leads</Link>
      </EmptyState>
    );
  }
  const lead = q.data;
  const website = safeHref(lead.website);
  const tel = telHref(lead.phone);
  const mail = mailHref(lead.email);

  return (
    <>
      <Link to="/leads" className="mb-4 inline-flex items-center gap-1.5 text-sm text-ink-400 hover:text-ink-100">
        <ArrowLeft className="h-4 w-4" /> Leads
      </Link>

      {/* Header */}
      <div className="mb-6 flex flex-wrap items-start gap-4">
        <ScorePill score={lead.score} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight break-words">{lead.name}</h1>
            {lead.source === 'hermes' && <HermesBadge />}
            <FavouriteButton on={lead.isFavourite} onToggle={() => update.mutate({ isFavourite: !lead.isFavourite })} />
          </div>
          <div className="mt-1 text-sm text-ink-400">
            {lead.niche} · {[lead.suburb, lead.region].filter(Boolean).join(', ')} · added {timeAgo(lead.createdAt)}
            {lead.source === 'import' && ' from CSV'}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <WhoSelect value={lead.assignedTo} onChange={(who) => update.mutate({ assignedTo: who })} disabled={update.isPending} emptyLabel="Who's on it? Nobody yet" />
          <StatusSelect value={lead.status} onChange={(s: Status) => update.mutate({ status: s })} disabled={update.isPending} />
          <button className="btn-ghost" onClick={() => setEditing(true)}>
            <Pencil className="h-4 w-4" /> Edit
          </button>
          <button
            className="btn-ghost text-red-300"
            aria-label="Delete lead"
            onClick={() => window.confirm(`Delete ${lead.name}? This can't be undone.`) && remove.mutate()}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
      {update.error && <div className="mb-4"><ErrorBox error={update.error} /></div>}

      {/* Quick actions */}
      <div className="mb-6 grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
        {tel ? (
          <a href={tel} className="btn-primary"><Phone className="h-4 w-4" /> Call</a>
        ) : (
          <span className="btn-ghost opacity-50"><Phone className="h-4 w-4" /> No phone</span>
        )}
        {mail ? (
          <a href={mail} className="btn-ghost"><Mail className="h-4 w-4" /> Email</a>
        ) : (
          <span className="btn-ghost opacity-50"><Mail className="h-4 w-4" /> No email</span>
        )}
        {website ? (
          <a href={website} target="_blank" rel="noopener noreferrer nofollow" className="btn-ghost"><Globe className="h-4 w-4" /> Website</a>
        ) : (
          <span className="btn-ghost opacity-50"><Globe className="h-4 w-4" /> No site</span>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-3 [&>*]:min-w-0">
        <div className="space-y-6 lg:col-span-2">
          <WebsiteHealth lead={lead} onRecheck={() => recheck.mutate()} rechecking={recheck.isPending} />
          {lead.hermesReason && (
            <Section title="Why Hermes picked this">
              <p className="text-sm whitespace-pre-wrap text-ink-100">“{lead.hermesReason}”</p>
            </Section>
          )}
          <PitchPanel lead={lead} onLogged={refresh} />
          <ChecklistPanel lead={lead} onChange={refresh} />
          <ClientFolder lead={lead} onChange={refresh} />
          <OutreachLog lead={lead} onChange={refresh} />
        </div>

        <div className="space-y-6">
          <AtlasLeadCard lead={lead} aiReady={aiReady} />
          <RileyPanel lead={lead} onChange={refresh} />
          <Section title="Contact">
            <dl className="space-y-3 text-sm">
              <Row icon={<Phone className="h-4 w-4" />} label="Phone">
                {tel ? <a href={tel} className="text-forge-300 hover:underline">{lead.phone}</a> : lead.phone || '—'}
              </Row>
              <Row icon={<Mail className="h-4 w-4" />} label="Email">
                {mail ? <a href={mail} className="break-all text-forge-300 hover:underline">{lead.email}</a> : '—'}
              </Row>
              <Row icon={<Globe className="h-4 w-4" />} label="Website">
                {website ? (
                  <a href={website} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-forge-300 hover:underline">
                    {displayHost(lead.website)}
                  </a>
                ) : (
                  'None'
                )}
              </Row>
              <Row icon={<MapPin className="h-4 w-4" />} label="Address">
                {lead.address ? (
                  <a href={mapsHref(lead.address)} target="_blank" rel="noopener noreferrer" className="hover:text-forge-300">{lead.address}</a>
                ) : (
                  lead.suburb || '—'
                )}
              </Row>
            </dl>
          </Section>

          <Section title="Google rating">
            {lead.googleRating != null ? (
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-semibold">★ {lead.googleRating}</span>
                <span className="text-sm text-ink-400">from {lead.reviewCount ?? 0} reviews</span>
              </div>
            ) : (
              <p className="text-sm text-ink-400">Not known</p>
            )}
            {lead.socials.length > 0 && (
              <div className="mt-4">
                <div className="label">Social pages</div>
                <ul className="space-y-1 text-sm">
                  {lead.socials.map((s) => {
                    const href = safeHref(s);
                    return (
                      <li key={s}>
                        {href ? (
                          <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 break-all text-forge-300 hover:underline">
                            {displayHost(s)} <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                        ) : (
                          <span className="break-all">{s}</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </Section>

          <Section title="Why this score">
            {lead.breakdown.length === 0 ? (
              <p className="text-sm text-ink-400">Nothing makes this one stand out yet.</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {lead.breakdown.map((p) => (
                  <li key={p.label} className="flex justify-between gap-3">
                    <span className="text-ink-300">{p.label}</span>
                    <span className="font-medium text-forge-300 tabular-nums">+{p.points}</span>
                  </li>
                ))}
                <li className="flex justify-between border-t border-ink-700/70 pt-1.5 font-semibold">
                  <span>Lead score</span>
                  <span className="tabular-nums">{lead.score}</span>
                </li>
              </ul>
            )}
          </Section>

          <FollowUp lead={lead} onSave={(d) => update.mutate({ followUpDate: d })} saving={update.isPending} />
        </div>
      </div>

      {editing && (
        <Modal title="Edit lead" onClose={() => setEditing(false)} wide>
          <LeadForm
            initial={lead}
            submitLabel="Save"
            onCancel={() => setEditing(false)}
            onSubmit={async (payload) => {
              refresh(await patch<LeadDetail>(`/leads/${id}`, payload));
              setEditing(false);
            }}
          />
        </Modal>
      )}
    </>
  );
}

export function Section({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="card p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold tracking-wide text-ink-300 uppercase">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

function Row({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="mt-0.5 text-ink-400" title={label}>{icon}<span className="sr-only">{label}</span></dt>
      <dd className="min-w-0 flex-1">{children}</dd>
    </div>
  );
}

function WebsiteHealth({ lead, onRecheck, rechecking }: { lead: LeadDetail; onRecheck: () => void; rechecking: boolean }) {
  const c = lead.check;
  const busy = lead.checking || rechecking;
  return (
    <Section
      title="Website health"
      actions={
        <button className="btn-ghost py-1.5 text-xs" onClick={onRecheck} disabled={busy}>
          {busy ? <Spinner className="h-3.5 w-3.5" /> : <RefreshCw className="h-3.5 w-3.5" />}
          {busy ? 'Checking…' : 'Re-check'}
        </button>
      }
    >
      {!c ? (
        <p className="flex items-center gap-2 text-sm text-ink-400">
          {busy ? <><Spinner /> Checking the website now…</> : 'Not checked yet.'}
        </p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-5">
            <div className="text-center">
              <div className={`text-4xl font-semibold tabular-nums ${c.hasWebsite ? siteTone(c.score) : 'text-red-400'}`}>
                {c.hasWebsite ? c.score : '—'}
              </div>
              <div className="text-xs text-ink-400">{c.hasWebsite ? 'out of 100' : 'no website'}</div>
            </div>
            {c.hasWebsite && (
              <div className="flex flex-wrap gap-1.5">
                <Badge tone={c.isHttps ? 'good' : 'bad'}>{c.isHttps ? 'Secure' : 'No https'}</Badge>
                {c.isMobileFriendly != null && <Badge tone={c.isMobileFriendly ? 'good' : 'bad'}>{c.isMobileFriendly ? 'Mobile-friendly' : 'Not mobile-friendly'}</Badge>}
                {c.loadMs != null && <Badge tone={c.loadMs > 4000 ? 'bad' : c.loadMs > 2500 ? 'warn' : 'good'}>Loads in {(c.loadMs / 1000).toFixed(1)}s</Badge>}
                {c.copyrightYear != null && <Badge tone="neutral">© {c.copyrightYear}</Badge>}
                {c.pagespeedMobile != null && <Badge tone={c.pagespeedMobile < 50 ? 'bad' : c.pagespeedMobile < 90 ? 'warn' : 'good'}>Google speed {c.pagespeedMobile}</Badge>}
              </div>
            )}
          </div>
          {c.issues.length > 0 ? (
            <ul className="space-y-1.5">
              {c.issues.map((issue) => (
                <li key={issue} className="flex items-start gap-2 text-sm">
                  <X className="mt-0.5 h-4 w-4 shrink-0 text-red-400" /> {issue}
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-2 text-sm text-emerald-300">
              <Check className="h-4 w-4" /> No problems found — this site is in good shape.
            </p>
          )}
          {c.hasScreenshot && (
            <img src={`/api/leads/${lead.id}/screenshot?v=${c.id}`} alt={`Homepage of ${lead.name}`} className="w-full rounded-lg border border-ink-700" loading="lazy" />
          )}
          <p className="text-xs text-ink-400">Checked {timeAgo(c.checkedAt)}</p>
        </div>
      )}
    </Section>
  );
}

function FollowUp({ lead, onSave, saving }: { lead: LeadDetail; onSave: (d: string | null) => void; saving: boolean }) {
  const today = localDate();
  const due = lead.followUpDate && lead.followUpDate <= today;
  return (
    <Section title="Follow-up">
      <input
        type="date"
        className="input"
        value={lead.followUpDate ?? ''}
        onChange={(e) => onSave(e.target.value || null)}
        disabled={saving}
        aria-label="Follow-up date"
      />
      {lead.followUpDate && (
        <p className={`mt-2 text-sm ${due ? 'font-medium text-forge-300' : 'text-ink-400'}`}>
          {lead.followUpDate < today ? 'Overdue — ' : lead.followUpDate === today ? 'Due today — ' : ''}
          {formatDay(lead.followUpDate)}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {[
          ['Tomorrow', 1],
          ['In 3 days', 3],
          ['Next week', 7],
          ['In 2 weeks', 14],
        ].map(([label, days]) => (
          <button key={label} className="btn-ghost px-2.5 py-1 text-xs" onClick={() => onSave(addDays(today, days as number))} disabled={saving}>
            {label}
          </button>
        ))}
        {lead.followUpDate && (
          <button className="btn px-2.5 py-1 text-xs text-ink-400 hover:text-ink-100" onClick={() => onSave(null)} disabled={saving}>
            Clear
          </button>
        )}
      </div>
    </Section>
  );
}

const TYPE_ICONS: Record<OutreachType, ReactNode> = {
  call: <Phone className="h-3.5 w-3.5" />,
  email: <Mail className="h-3.5 w-3.5" />,
  visit: <Footprints className="h-3.5 w-3.5" />,
  note: <StickyNote className="h-3.5 w-3.5" />,
};

const OUTCOMES: Record<OutreachType, string[]> = {
  call: ['No answer', 'Left voicemail', 'Spoke — interested', 'Spoke — call back later', 'Not interested', 'Wrong number'],
  email: ['Sent', 'Replied — interested', 'Replied — not interested', 'Bounced'],
  visit: ['Spoke to owner', 'Left card', 'Owner not in'],
  note: [],
};

function OutreachLog({ lead, onChange }: { lead: LeadDetail; onChange: (l: LeadDetail) => void }) {
  const [type, setType] = useState<OutreachType>('call');
  const [outcome, setOutcome] = useState('');
  const [notes, setNotes] = useState('');
  const add = useMutation({
    mutationFn: () => post<LeadDetail>(`/leads/${lead.id}/outreach`, { type, outcome: outcome || null, notes: notes || null }),
    onSuccess: (l) => {
      onChange(l);
      setOutcome('');
      setNotes('');
    },
  });
  const remove = useMutation({
    mutationFn: (entryId: number) => del<LeadDetail>(`/leads/${lead.id}/outreach/${entryId}`),
    onSuccess: onChange,
  });

  return (
    <Section title="Outreach log">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
        className="mb-4 space-y-2 rounded-lg border border-ink-700/70 bg-ink-950/50 p-3"
      >
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Type">
          {OUTREACH_TYPES.map((t) => (
            <button
              type="button"
              key={t}
              role="radio"
              aria-checked={type === t}
              onClick={() => {
                setType(t);
                setOutcome('');
              }}
              className={`btn px-2.5 py-1 text-xs capitalize ${type === t ? 'bg-forge-500/15 text-forge-300 ring-1 ring-forge-500/40' : 'text-ink-300 hover:bg-ink-800'}`}
            >
              {TYPE_ICONS[t]} {t}
            </button>
          ))}
        </div>
        {OUTCOMES[type].length > 0 && (
          <select className="input" value={outcome} onChange={(e) => setOutcome(e.target.value)} aria-label="Outcome">
            <option value="">Outcome…</option>
            {OUTCOMES[type].map((o) => <option key={o}>{o}</option>)}
          </select>
        )}
        <textarea className="input min-h-16" placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Outreach notes" />
        {add.error && <ErrorBox error={add.error} />}
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-ink-400">{lead.status === 'New' && type !== 'note' ? 'Logging this moves the lead to Contacted.' : ''}</span>
          <button className="btn-primary py-1.5" disabled={add.isPending || (type === 'note' && !notes.trim())}>
            {add.isPending ? <Spinner /> : <MessageSquare className="h-4 w-4" />} Log {type}
          </button>
        </div>
      </form>
      {lead.outreach.length === 0 ? (
        <p className="text-sm text-ink-400">No calls or emails logged yet.</p>
      ) : (
        <ol className="space-y-3">
          {lead.outreach.map((o) => (
            <li key={o.id} className="group flex gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink-800 text-ink-300">{TYPE_ICONS[o.type]}</span>
              <div className="min-w-0 flex-1 text-sm">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-medium capitalize">{o.type}</span>
                  {o.outcome && <span className="text-ink-300">· {o.outcome}</span>}
                  <span className="text-xs text-ink-400">{formatDateTime(o.createdAt)}</span>
                </div>
                {o.notes && <p className="mt-1 whitespace-pre-wrap text-ink-300">{o.notes}</p>}
              </div>
              <button
                className="self-start rounded p-1 text-ink-600 opacity-0 transition group-hover:opacity-100 hover:text-red-300 focus:opacity-100"
                onClick={() => window.confirm('Delete this entry?') && remove.mutate(o.id)}
                aria-label="Delete entry"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
