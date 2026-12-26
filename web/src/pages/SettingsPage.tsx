import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Plus, RotateCcw, X } from 'lucide-react';
import { DEFAULT_AUTOPILOT, DEFAULT_GOALS, WEIGHT_LABELS, type AutopilotSettings, type Goals, type ScoringWeights } from '@shared/constants';
import type { PublicSettings } from '@shared/types';
import { get, post, put } from '../lib/api';
import { useSettings } from '../lib/hooks';
import { ErrorBox, LoadingBlock, PageHeader, Spinner } from '../components/ui';
import { Section } from './LeadPage';

function useSave() {
  const qc = useQueryClient();
  return (data: PublicSettings) => {
    qc.setQueryData(['settings'], data);
    // Scores depend on settings
    qc.invalidateQueries({ queryKey: ['leads'] });
    qc.invalidateQueries({ queryKey: ['lead'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['calendar'] });
  };
}

export function SettingsPage() {
  const q = useSettings();
  const ready = Boolean(q.data);
  // Links like /settings#autopilot jump to that card.
  useEffect(() => {
    if (ready && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [ready]);
  if (q.isLoading) return <LoadingBlock />;
  if (q.error || !q.data) return <ErrorBox error={q.error} />;
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <div className="space-y-6">
          <AutopilotCard s={q.data} />
          <ApiKeys s={q.data} />
          <IntegrationsCard s={q.data} />
          <ListsCard s={q.data} />
        </div>
        <div className="space-y-6">
          <TeamCard s={q.data} />
          <GoalsCard s={q.data} />
          <WeightsCard s={q.data} />
          <AccountCard />
        </div>
      </div>
    </>
  );
}

function Saved({ show }: { show: boolean }) {
  return show ? (
    <span className="inline-flex items-center gap-1 text-xs text-emerald-300">
      <Check className="h-3.5 w-3.5" /> Saved
    </span>
  ) : null;
}

// ---------- API keys ----------

function ApiKeys({ s }: { s: PublicSettings }) {
  const onSaved = useSave();
  const [openai, setOpenai] = useState('');
  const [pagespeed, setPagespeed] = useState('');
  const [model, setModel] = useState(s.openaiModel);
  const [sender, setSender] = useState(s.senderName);
  const keys = useMutation({
    mutationFn: (body: { openaiKey?: string; pagespeedKey?: string }) => put<PublicSettings>('/settings/keys', body),
    onSuccess: (d) => {
      onSaved(d);
      setOpenai('');
      setPagespeed('');
    },
  });
  const other = useMutation({ mutationFn: () => put<PublicSettings>('/settings', { openaiModel: model, senderName: sender }), onSuccess: onSaved });

  return (
    <Section title="API keys & pitch" actions={<Saved show={keys.isSuccess || other.isSuccess} />}>
      <p className="mb-4 text-sm text-ink-400">Keys are stored on this Mac only and are never sent to the browser after you save them.</p>
      <KeyField
        id="openai"
        label="OpenAI API key"
        help="Used for “Write my pitch”."
        isSet={s.hasOpenaiKey}
        hint={s.openaiKeyHint}
        value={openai}
        onChange={setOpenai}
        onSave={() => keys.mutate({ openaiKey: openai })}
        onClear={() => window.confirm('Remove the OpenAI key?') && keys.mutate({ openaiKey: '' })}
        busy={keys.isPending}
        placeholder="sk-…"
      />
      <KeyField
        id="pagespeed"
        label="Google PageSpeed key (optional)"
        help="Adds Google’s real mobile speed score to each website check."
        isSet={s.hasPagespeedKey}
        hint={s.pagespeedKeyHint}
        value={pagespeed}
        onChange={setPagespeed}
        onSave={() => keys.mutate({ pagespeedKey: pagespeed })}
        onClear={() => window.confirm('Remove the PageSpeed key?') && keys.mutate({ pagespeedKey: '' })}
        busy={keys.isPending}
        placeholder="AIza…"
      />
      <form
        className="mt-5 grid gap-3 border-t border-ink-700/70 pt-5 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          other.mutate();
        }}
      >
        <div>
          <label className="label" htmlFor="sender">Sign pitches as</label>
          <input id="sender" className="input" value={sender} onChange={(e) => setSender(e.target.value)} required />
        </div>
        <div>
          <label className="label" htmlFor="model">OpenAI model</label>
          <input id="model" className="input" value={model} onChange={(e) => setModel(e.target.value)} required />
        </div>
        <div className="sm:col-span-2">
          <button className="btn-ghost" disabled={other.isPending || (model === s.openaiModel && sender === s.senderName)}>
            {other.isPending && <Spinner />} Save
          </button>
        </div>
      </form>
      {(keys.error || other.error) && <div className="mt-3"><ErrorBox error={keys.error ?? other.error} /></div>}
    </Section>
  );
}

function KeyField(p: {
  id: string;
  label: string;
  help: string;
  isSet: boolean;
  hint: string;
  value: string;
  onChange: (v: string) => void;
  onSave: () => void;
  onClear: () => void;
  busy: boolean;
  placeholder: string;
}) {
  return (
    <form
      className="mb-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (p.value.trim()) p.onSave();
      }}
    >
      <label className="label" htmlFor={p.id}>{p.label}</label>
      <div className="flex gap-2">
        <input
          id={p.id}
          type="password"
          autoComplete="off"
          className="input font-mono"
          placeholder={p.isSet ? `Saved (${p.hint}) — type to replace` : p.placeholder}
          value={p.value}
          onChange={(e) => p.onChange(e.target.value)}
        />
        <button className="btn-primary" disabled={p.busy || !p.value.trim()}>Save</button>
        {p.isSet && (
          <button type="button" className="btn-ghost px-2.5" onClick={p.onClear} aria-label={`Remove ${p.label}`} title="Remove">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <p className="mt-1.5 text-xs text-ink-400">
        {p.isSet ? <span className="text-emerald-300">Key saved. </span> : null}
        {p.help}
      </p>
    </form>
  );
}

// ---------- Zapier & Vapi ----------

interface VapiOptions {
  assistants: { id: string; name: string }[];
  phoneNumbers: { id: string; label: string }[];
}

function IntegrationsCard({ s }: { s: PublicSettings }) {
  const onSaved = useSave();
  const [hook, setHook] = useState('');
  const [vapiKey, setVapiKey] = useState('');
  const [events, setEvents] = useState(s.zapierEvents);
  const [minScore, setMinScore] = useState(String(s.zapierMinScore));
  const [assistant, setAssistant] = useState(s.vapiAssistantId);
  const [phone, setPhone] = useState(s.vapiPhoneNumberId);

  const keys = useMutation({
    mutationFn: (body: { zapierWebhookUrl?: string; vapiApiKey?: string }) => put<PublicSettings>('/settings/keys', body),
    onSuccess: (d) => {
      onSaved(d);
      setHook('');
      setVapiKey('');
    },
  });
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => put<PublicSettings>('/settings/integrations', body),
    onSuccess: onSaved,
  });
  const test = useMutation({ mutationFn: () => post<{ ok: boolean }>('/settings/zapier/test') });
  const options = useQuery({
    queryKey: ['vapi-options', s.vapiKeyHint],
    queryFn: () => get<VapiOptions>('/settings/vapi/options'),
    enabled: s.hasVapiKey,
    staleTime: 60_000,
    retry: false,
  });

  const toggle = (k: keyof typeof events) => {
    const next = { ...events, [k]: !events[k] };
    setEvents(next);
    save.mutate({ zapierEvents: next });
  };

  return (
    <div id="integrations" className="scroll-mt-6">
      <Section title="Zapier & Vapi" actions={<Saved show={keys.isSuccess || save.isSuccess} />}>
        <h3 className="mb-1 text-sm font-semibold">Zapier</h3>
        <p className="mb-3 text-sm text-ink-400">LeadForge sends events to a Zapier webhook, and your Zaps do the rest (emails, sheets, alerts).</p>
        <KeyField
          id="zapier-hook"
          label="Zapier webhook URL"
          help="From a Zap that starts with “Webhooks by Zapier → Catch Hook”."
          isSet={s.hasZapierWebhook}
          hint={s.zapierWebhookHint}
          value={hook}
          onChange={setHook}
          onSave={() => keys.mutate({ zapierWebhookUrl: hook })}
          onClear={() => window.confirm('Remove the Zapier webhook?') && keys.mutate({ zapierWebhookUrl: '' })}
          busy={keys.isPending}
          placeholder="https://hooks.zapier.com/hooks/catch/…"
        />
        {s.hasZapierWebhook && (
          <div className="mb-4 space-y-2 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={events.leadAdded} onChange={() => toggle('leadAdded')} /> New lead (after its website check) <code className="text-xs text-ink-400">lead.added</code></label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={events.statusChanged} onChange={() => toggle('statusChanged')} /> Lead changes stage <code className="text-xs text-ink-400">lead.stage_changed</code></label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={events.callFinished} onChange={() => toggle('callFinished')} /> Riley finishes a call <code className="text-xs text-ink-400">call.finished</code></label>
            <form
              className="flex flex-wrap items-center gap-2 pt-1"
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate({ zapierMinScore: Math.max(0, Math.min(100, Number(minScore) || 0)) });
              }}
            >
              <label htmlFor="min-score">Only send new leads scoring at least</label>
              <input id="min-score" className="input w-20" type="number" min={0} max={100} value={minScore} onChange={(e) => setMinScore(e.target.value)} />
              <button className="btn-ghost" disabled={save.isPending || Number(minScore) === s.zapierMinScore}>Save</button>
            </form>
            <div className="flex items-center gap-2 pt-1">
              <button type="button" className="btn-ghost" onClick={() => test.mutate()} disabled={test.isPending}>
                {test.isPending && <Spinner />} Send test
              </button>
              {test.isSuccess && <span className="text-xs text-emerald-300">Sent. Check your Zap.</span>}
            </div>
          </div>
        )}

        <h3 className="mt-5 mb-1 border-t border-ink-700/70 pt-5 text-sm font-semibold">Vapi (Riley)</h3>
        <p className="mb-3 text-sm text-ink-400">Lets Riley call a lead when you press “Call with Riley”. Calls never start on their own.</p>
        <KeyField
          id="vapi-key"
          label="Vapi private API key"
          help="Vapi dashboard → API Keys → Private key."
          isSet={s.hasVapiKey}
          hint={s.vapiKeyHint}
          value={vapiKey}
          onChange={setVapiKey}
          onSave={() => keys.mutate({ vapiApiKey: vapiKey })}
          onClear={() => window.confirm('Remove the Vapi key?') && keys.mutate({ vapiApiKey: '' })}
          busy={keys.isPending}
          placeholder="Vapi private key"
        />
        {s.hasVapiKey && (
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate({ vapiAssistantId: assistant, vapiPhoneNumberId: phone });
            }}
          >
            <div>
              <label className="label" htmlFor="vapi-assistant">Assistant</label>
              <select id="vapi-assistant" className="input" value={assistant} onChange={(e) => setAssistant(e.target.value)}>
                <option value="">Choose…</option>
                {options.data?.assistants.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                {assistant && !options.data?.assistants.some((a) => a.id === assistant) && <option value={assistant}>{assistant}</option>}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="vapi-phone">Calls come from</label>
              <select id="vapi-phone" className="input" value={phone} onChange={(e) => setPhone(e.target.value)}>
                <option value="">Choose…</option>
                {options.data?.phoneNumbers.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
                {phone && !options.data?.phoneNumbers.some((n) => n.id === phone) && <option value={phone}>{phone}</option>}
              </select>
              {options.data && !options.data.phoneNumbers.length && (
                <p className="mt-1.5 text-xs text-ink-400">No phone numbers in Vapi yet. Add an Australian number (e.g. through Twilio) in the Vapi dashboard.</p>
              )}
            </div>
            <div className="sm:col-span-2 flex items-center gap-3">
              <button className="btn-ghost" disabled={save.isPending || (assistant === s.vapiAssistantId && phone === s.vapiPhoneNumberId)}>
                {save.isPending && <Spinner />} Save
              </button>
              {s.vapiReady && <span className="text-xs text-emerald-300">Riley is ready.</span>}
            </div>
            {options.error && <div className="sm:col-span-2"><ErrorBox error={options.error} /></div>}
          </form>
        )}
        {(keys.error || save.error || test.error) && <div className="mt-3"><ErrorBox error={keys.error ?? save.error ?? test.error} /></div>}
      </Section>
    </div>
  );
}

// ---------- Regions & niches ----------

function ListsCard({ s }: { s: PublicSettings }) {
  const onSaved = useSave();
  const save = useMutation({ mutationFn: (body: Partial<PublicSettings>) => put<PublicSettings>('/settings', body), onSuccess: onSaved });
  const reset = useMutation({ mutationFn: () => post<PublicSettings>('/settings/reset-lists'), onSuccess: onSaved });
  const highValue = new Set(s.highValueNiches.map((n) => n.toLowerCase()));

  return (
    <Section
      title="Regions & niches"
      actions={
        <div className="flex items-center gap-2">
          <Saved show={save.isSuccess} />
          <button className="btn px-2 py-1 text-xs text-ink-400 hover:text-ink-100" onClick={() => window.confirm('Put regions and niches back to the defaults?') && reset.mutate()}>
            <RotateCcw className="h-3.5 w-3.5" /> Defaults
          </button>
        </div>
      }
    >
      <p className="mb-4 text-sm text-ink-400">Hermes only sends leads for these regions. Changing them doesn’t touch existing leads.</p>
      <ChipList
        label="Regions"
        items={s.regions}
        onChange={(regions) => save.mutate({ regions })}
        busy={save.isPending}
      />
      <div className="mt-5">
        <ChipList
          label="Niches"
          items={s.niches}
          onChange={(niches) => save.mutate({ niches, highValueNiches: s.highValueNiches.filter((h) => niches.includes(h)) })}
          busy={save.isPending}
          locked={['Other']}
          renderExtra={(n) =>
            n !== 'Other' && (
              <button
                type="button"
                title={highValue.has(n.toLowerCase()) ? 'High-value niche (click to unset)' : 'Mark as high-value'}
                className={`text-xs ${highValue.has(n.toLowerCase()) ? 'text-forge-300' : 'text-ink-600 hover:text-ink-300'}`}
                onClick={() =>
                  save.mutate({
                    highValueNiches: highValue.has(n.toLowerCase()) ? s.highValueNiches.filter((h) => h.toLowerCase() !== n.toLowerCase()) : [...s.highValueNiches, n],
                  })
                }
              >
                ★
              </button>
            )
          }
        />
        <p className="mt-2 text-xs text-ink-400">★ = high-value niche (adds points to the lead score).</p>
      </div>
      {(save.error || reset.error) && <div className="mt-3"><ErrorBox error={save.error ?? reset.error} /></div>}
    </Section>
  );
}

function ChipList({
  label,
  items,
  onChange,
  busy,
  locked = [],
  renderExtra,
}: {
  label: string;
  items: string[];
  onChange: (items: string[]) => void;
  busy: boolean;
  locked?: string[];
  renderExtra?: (item: string) => React.ReactNode;
}) {
  const [draft, setDraft] = useState('');
  function add(e: FormEvent) {
    e.preventDefault();
    const v = draft.trim();
    if (!v || items.some((i) => i.toLowerCase() === v.toLowerCase())) return setDraft('');
    onChange([...items, v]);
    setDraft('');
  }
  return (
    <div>
      <div className="label">{label}</div>
      <ul className="mb-2 flex flex-wrap gap-1.5">
        {items.map((item) => (
          <li key={item} className="inline-flex items-center gap-1.5 rounded-full border border-ink-700 bg-ink-850 py-1 pr-1.5 pl-3 text-sm">
            {renderExtra?.(item)}
            {item}
            {!locked.includes(item) && (
              <button
                type="button"
                className="rounded-full p-0.5 text-ink-400 hover:bg-ink-700 hover:text-ink-100 disabled:opacity-40"
                onClick={() => onChange(items.filter((i) => i !== item))}
                disabled={busy || items.length <= 1}
                aria-label={`Remove ${item}`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="flex gap-2">
        <input className="input" placeholder={`Add a ${label.toLowerCase().replace(/s$/, '')}…`} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={50} aria-label={`New ${label}`} />
        <button className="btn-ghost" disabled={busy || !draft.trim()} aria-label={`Add ${label}`}>
          <Plus className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}

// ---------- Autopilot ----------

const STAGE_LABELS: { key: keyof AutopilotSettings['days']; label: string }[] = [
  { key: 'New', label: 'New lead — first call within' },
  { key: 'Contacted', label: 'Contacted — follow up after' },
  { key: 'Interested', label: 'Interested — follow up after' },
  { key: 'Proposal Sent', label: 'Proposal sent — chase after' },
];

function AutopilotCard({ s }: { s: PublicSettings }) {
  const onSaved = useSave();
  const [a, setA] = useState<AutopilotSettings>(s.autopilot);
  useEffect(() => setA(s.autopilot), [s.autopilot]);
  const save = useMutation({ mutationFn: (next: AutopilotSettings) => put<PublicSettings>('/settings', { autopilot: next }), onSuccess: onSaved });
  const dirty = JSON.stringify(a) !== JSON.stringify(s.autopilot);
  const clamp = (v: string, max: number) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));

  return (
    <div id="autopilot" className="scroll-mt-6">
      <Section
        title="Autopilot (follow-up dates)"
        actions={
          <div className="flex items-center gap-2">
            <Saved show={save.isSuccess && !dirty} />
            <button className="btn px-2 py-1 text-xs text-ink-400 hover:text-ink-100" onClick={() => setA(DEFAULT_AUTOPILOT)}>
              <RotateCcw className="h-3.5 w-3.5" /> Defaults
            </button>
          </div>
        }
      >
        <label className="mb-4 flex cursor-pointer items-start gap-3 rounded-lg bg-ink-850 p-3">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-forge-500"
            checked={a.enabled}
            onChange={(e) => {
              const next = { ...a, enabled: e.target.checked };
              setA(next);
              save.mutate(next); // the on/off switch saves straight away
            }}
          />
          <span className="text-sm">
            <span className="font-medium">Book follow-ups for me</span>
            <span className="block text-ink-400">
              Every lead gets its next follow-up date when it arrives, when it moves stage, and after you log a call, email or visit.
              They all show on the Calendar.
            </span>
          </span>
        </label>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(a);
          }}
          className={a.enabled ? '' : 'pointer-events-none opacity-50'}
        >
          <div className="divide-y divide-ink-700/50">
            {STAGE_LABELS.map(({ key, label }) => (
              <label key={key} className="flex items-center justify-between gap-4 py-2 text-sm">
                <span className="text-ink-300">{label}</span>
                <span className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={90}
                    className="input w-20 py-1.5 text-right tabular-nums"
                    value={a.days[key]}
                    onChange={(e) => setA((p) => ({ ...p, days: { ...p.days, [key]: clamp(e.target.value, 90) } }))}
                    aria-label={`${key}: days until follow-up`}
                  />
                  <span className="w-8 text-ink-400">days</span>
                </span>
              </label>
            ))}
            <label className="flex items-center justify-between gap-4 py-2 text-sm">
              <span className="text-ink-300">
                Move to Lost after no reply for
                <span className="block text-xs text-ink-400">0 = never. Leads with a follow-up still booked are left alone.</span>
              </span>
              <span className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={365}
                  className="input w-20 py-1.5 text-right tabular-nums"
                  value={a.closeAfterDays}
                  onChange={(e) => setA((p) => ({ ...p, closeAfterDays: clamp(e.target.value, 365) }))}
                  aria-label="Days with no reply before moving to Lost"
                />
                <span className="w-8 text-ink-400">days</span>
              </span>
            </label>
          </div>
          <button className="btn-primary mt-4" disabled={!dirty || save.isPending}>
            {save.isPending && <Spinner />} Save Autopilot
          </button>
        </form>
        {save.error && <div className="mt-3"><ErrorBox error={save.error} /></div>}
      </Section>
    </div>
  );
}

// ---------- The two of us ----------

function TeamCard({ s }: { s: PublicSettings }) {
  const onSaved = useSave();
  const qc = useQueryClient();
  const [names, setNames] = useState<string[]>(s.team);
  useEffect(() => setNames(s.team), [s.team]);
  const save = useMutation({
    mutationFn: () => put<PublicSettings>('/settings', { team: names.map((n) => n.trim()) }),
    onSuccess: (data) => {
      onSaved(data);
      for (const key of ['atlas', 'tasks']) qc.invalidateQueries({ queryKey: [key] });
    },
  });
  const dirty = JSON.stringify(names.map((n) => n.trim())) !== JSON.stringify(s.team);
  return (
    <div id="team" className="scroll-mt-6">
      <Section title="Who uses LeadForge" actions={<Saved show={save.isSuccess && !dirty} />}>
        <p className="mb-3 text-sm text-ink-400">
          You share one login. Each lead and task can be given to one of these two names. Renaming someone moves their leads and tasks to the new name.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
          className="space-y-2"
        >
          {names.map((n, i) => (
            <label key={i} className="flex items-center justify-between gap-4 text-sm">
              <span className="text-ink-300">Person {i + 1}</span>
              <input className="input w-48" value={n} maxLength={30} onChange={(e) => setNames((p) => p.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`Person ${i + 1}`} />
            </label>
          ))}
          <button className="btn-primary mt-2" disabled={!dirty || save.isPending || names.some((n) => !n.trim())}>
            {save.isPending && <Spinner />} Save names
          </button>
        </form>
        {save.error && <div className="mt-3"><ErrorBox error={save.error} /></div>}
      </Section>
    </div>
  );
}

// ---------- Dashboard goals ----------

const GOAL_FIELDS: { key: keyof Goals; label: string; unit: string; max: number }[] = [
  { key: 'leadsPerWeek', label: 'New leads found', unit: 'a week', max: 1000 },
  { key: 'contactsPerWeek', label: 'Calls, emails & visits', unit: 'a week', max: 1000 },
  { key: 'winsPerMonth', label: 'Websites won', unit: 'a month', max: 100 },
];

function GoalsCard({ s }: { s: PublicSettings }) {
  const onSaved = useSave();
  const [g, setG] = useState<Goals>(s.goals);
  useEffect(() => setG(s.goals), [s.goals]);
  const save = useMutation({ mutationFn: () => put<PublicSettings>('/settings', { goals: g }), onSuccess: onSaved });
  const dirty = JSON.stringify(g) !== JSON.stringify(s.goals);

  return (
    <div id="goals" className="scroll-mt-6">
      <Section
        title="Goals"
        actions={
          <div className="flex items-center gap-2">
            <Saved show={save.isSuccess && !dirty} />
            <button className="btn px-2 py-1 text-xs text-ink-400 hover:text-ink-100" onClick={() => setG(DEFAULT_GOALS)}>
              <RotateCcw className="h-3.5 w-3.5" /> Defaults
            </button>
          </div>
        }
      >
        <p className="mb-3 text-sm text-ink-400">
          Shown on the Dashboard scorecard. Weekly goals count from Monday, monthly ones from the 1st.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="divide-y divide-ink-700/50">
            {GOAL_FIELDS.map(({ key, label, unit, max }) => (
              <label key={key} className="flex items-center justify-between gap-4 py-2 text-sm">
                <span className="text-ink-300">{label}</span>
                <span className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={max}
                    className="input w-20 py-1.5 text-right tabular-nums"
                    value={g[key]}
                    onChange={(e) => setG((p) => ({ ...p, [key]: Math.max(0, Math.min(max, Math.round(Number(e.target.value) || 0))) }))}
                    aria-label={`${label} ${unit}`}
                  />
                  <span className="w-14 text-ink-400">{unit}</span>
                </span>
              </label>
            ))}
          </div>
          <button className="btn-primary mt-4" disabled={!dirty || save.isPending}>
            {save.isPending && <Spinner />} Save goals
          </button>
        </form>
        {save.error && <div className="mt-3"><ErrorBox error={save.error} /></div>}
      </Section>
    </div>
  );
}

// ---------- Scoring weights ----------

function WeightsCard({ s }: { s: PublicSettings }) {
  const onSaved = useSave();
  const [w, setW] = useState<ScoringWeights>(s.weights);
  useEffect(() => setW(s.weights), [s.weights]);
  const save = useMutation({ mutationFn: () => put<PublicSettings>('/settings', { weights: w }), onSuccess: onSaved });
  const reset = useMutation({ mutationFn: () => post<PublicSettings>('/settings/reset-scoring'), onSuccess: onSaved });
  const dirty = JSON.stringify(w) !== JSON.stringify(s.weights);

  return (
    <Section
      title="Lead score weights"
      actions={
        <div className="flex items-center gap-2">
          <Saved show={save.isSuccess && !dirty} />
          <button className="btn px-2 py-1 text-xs text-ink-400 hover:text-ink-100" onClick={() => window.confirm('Reset scoring to the defaults?') && reset.mutate()}>
            <RotateCcw className="h-3.5 w-3.5" /> Defaults
          </button>
        </div>
      }
    >
      <p className="mb-4 text-sm text-ink-400">Points added to a lead’s score (capped at 100). Higher score = call first.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="divide-y divide-ink-700/50">
          {(Object.keys(WEIGHT_LABELS) as (keyof ScoringWeights)[]).map((k) => (
            <label key={k} className="flex items-center justify-between gap-4 py-2 text-sm">
              <span className="text-ink-300">{WEIGHT_LABELS[k]}</span>
              <span className="flex items-center gap-1">
                <span className="text-ink-400">+</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  className="input w-20 py-1.5 text-right tabular-nums"
                  value={w[k]}
                  onChange={(e) => setW((p) => ({ ...p, [k]: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) }))}
                  aria-label={WEIGHT_LABELS[k]}
                />
              </span>
            </label>
          ))}
        </div>
        <button className="btn-primary mt-4" disabled={!dirty || save.isPending}>
          {save.isPending && <Spinner />} Save weights
        </button>
      </form>
      {(save.error || reset.error) && <div className="mt-3"><ErrorBox error={save.error ?? reset.error} /></div>}
    </Section>
  );
}

// ---------- Account ----------

function AccountCard() {
  const auth = useQuery({ queryKey: ['auth'], queryFn: () => get<{ user: { username: string } | null }>('/auth/state') });
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const change = useMutation({
    mutationFn: () => post('/auth/password', { current, next }),
    onSuccess: () => {
      setCurrent('');
      setNext('');
      setConfirm('');
    },
  });
  return (
    <Section title="Account" actions={<Saved show={change.isSuccess} />}>
      <p className="mb-4 text-sm">
        Signed in as <span className="font-medium">{auth.data?.user?.username}</span>
      </p>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (next !== confirm) return setMismatch(true);
          setMismatch(false);
          change.mutate();
        }}
      >
        <div>
          <label className="label" htmlFor="cur-pw">Current password</label>
          <input id="cur-pw" type="password" className="input" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="new-pw">New password</label>
            <input id="new-pw" type="password" className="input" autoComplete="new-password" minLength={8} value={next} onChange={(e) => setNext(e.target.value)} required />
          </div>
          <div>
            <label className="label" htmlFor="new-pw2">Confirm</label>
            <input id="new-pw2" type="password" className="input" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </div>
        </div>
        {mismatch && <ErrorBox error={new Error('The new passwords don’t match')} />}
        {change.error && <ErrorBox error={change.error} />}
        <button className="btn-ghost" disabled={change.isPending}>
          {change.isPending && <Spinner />} Change password
        </button>
      </form>
    </Section>
  );
}
