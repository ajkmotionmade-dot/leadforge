import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, CheckCircle2, ChevronDown, Laptop, Search, Square, X, XCircle } from 'lucide-react';
import type { Hunt, HuntInfo } from '@shared/types';
import { get, post } from '../lib/api';
import { useSettings } from '../lib/hooks';
import { plural } from '../lib/format';
import { ErrorBox, Spinner } from './ui';

// ---------- Data ----------

export function useHunt() {
  return useQuery({
    queryKey: ['hunt'],
    queryFn: () => get<HuntInfo>('/hunt'),
    refetchInterval: (q) => (q.state.data?.running ? 3000 : 60_000),
  });
}

interface Choice {
  region: string;
  niche: string;
  maxLeads: number;
}
const DEFAULT_CHOICE: Choice = { region: '', niche: '', maxLeads: 10 };
const CHOICE_KEY = 'leadforge.findNow'; // only remembers which region/niche you last picked

function loadChoice(): Choice {
  try {
    return { ...DEFAULT_CHOICE, ...JSON.parse(localStorage.getItem(CHOICE_KEY) ?? '{}') };
  } catch {
    return DEFAULT_CHOICE;
  }
}

function useStartHunt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (c: Choice) =>
      post<Hunt>('/hunt', { region: c.region || null, niche: c.niche || null, maxLeads: c.maxLeads }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['hunt'] }),
  });
}

function useStopHunt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => post('/hunt/cancel'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['hunt'] }),
  });
}

export function describeHunt(h: Pick<Hunt, 'region' | 'niche'>) {
  if (h.region && h.niche) return `${h.niche} in ${h.region}`;
  if (h.region) return `any niche in ${h.region}`;
  if (h.niche) return `${h.niche}, any region`;
  return 'any niche, any region';
}

const minutesSince = (iso: string, until?: string | null) =>
  Math.max(0, Math.round(((until ? new Date(until).getTime() : Date.now()) - new Date(iso).getTime()) / 60_000));

// ---------- The button ----------

/** One click starts Hermes with your last choices; the arrow lets you pick region, niche and how many. */
export function FindNowButton({ size = 'normal' }: { size?: 'normal' | 'large' }) {
  const hunt = useHunt();
  const start = useStartHunt();
  const stop = useStopHunt();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<Choice>(loadChoice);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !boxRef.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  function go(c: Choice) {
    localStorage.setItem(CHOICE_KEY, JSON.stringify(c));
    setOpen(false);
    start.mutate(c);
  }

  const pad = size === 'large' ? 'px-5 py-2.5 text-base' : '';
  const running = hunt.data?.running;

  if (running) {
    return (
      <button className={`btn-ghost ${pad}`} onClick={() => stop.mutate()} disabled={stop.isPending} title="Stop Hermes searching">
        <Spinner /> Searching… <span className="text-ink-400">·</span> <Square className="h-3.5 w-3.5" /> Stop
      </button>
    );
  }

  const unavailable = hunt.data && !hunt.data.available;
  return (
    <div ref={boxRef} className="relative inline-flex">
      <div className="inline-flex">
        <button
          className={`btn-primary rounded-r-none ${pad}`}
          onClick={() => go(choice)}
          disabled={start.isPending || !hunt.data || unavailable}
          title={
            unavailable
              ? 'Hermes isn’t installed on this Mac'
              : `Hermes looks for ${choice.maxLeads} leads: ${describeHunt({ region: choice.region || null, niche: choice.niche || null })}` +
                (hunt.data?.helper && !hunt.data.helper.connected ? '. Your Mac isn’t connected right now, so it will start when it is.' : '')
          }
        >
          {start.isPending ? <Spinner /> : <Search className="h-4 w-4" />} Find leads now
        </button>
        <button
          className={`btn-primary rounded-l-none border-l border-black/20 px-2 ${size === 'large' ? 'py-2.5' : ''}`}
          onClick={() => setOpen((o) => !o)}
          disabled={start.isPending || !hunt.data || unavailable}
          aria-label="Choose region, niche and how many"
          aria-expanded={open}
        >
          <ChevronDown className="h-4 w-4" />
        </button>
      </div>
      {open && <ChoicePanel choice={choice} onChange={setChoice} onGo={go} />}
      {start.error && (
        <div className="absolute top-full left-0 z-50 mt-2 w-72 sm:left-auto sm:right-0">
          <ErrorBox error={start.error} />
        </div>
      )}
    </div>
  );
}

function ChoicePanel({ choice, onChange, onGo }: { choice: Choice; onChange: (c: Choice) => void; onGo: (c: Choice) => void }) {
  const settings = useSettings();
  const s = settings.data;
  return (
    <div className="card absolute top-full left-0 z-50 sm:left-auto sm:right-0 mt-2 w-72 space-y-3 p-4 shadow-xl shadow-black/40">
      <div className="text-sm font-medium">What should Hermes look for?</div>
      <label className="block">
        <span className="label">Region</span>
        <select className="input" value={choice.region} onChange={(e) => onChange({ ...choice, region: e.target.value })}>
          <option value="">Any — Hermes rotates</option>
          {s?.regions.map((r) => <option key={r}>{r}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="label">Niche</span>
        <select className="input" value={choice.niche} onChange={(e) => onChange({ ...choice, niche: e.target.value })}>
          <option value="">Any — Hermes rotates</option>
          {s?.niches.filter((n) => n !== 'Other').map((n) => <option key={n}>{n}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="label">How many (up to)</span>
        <select className="input" value={choice.maxLeads} onChange={(e) => onChange({ ...choice, maxLeads: Number(e.target.value) })}>
          {[5, 10, 15].map((n) => <option key={n} value={n}>{n} leads</option>)}
        </select>
      </label>
      <button className="btn-primary w-full justify-center" onClick={() => onGo(choice)}>
        <Search className="h-4 w-4" /> Find now
      </button>
    </div>
  );
}

// ---------- Live status strip (shown on every page) ----------

const DISMISS_KEY = 'leadforge.huntSeen';

/**
 * Shows "Hermes is searching…" while a hunt runs, and the result when it ends.
 * Also refreshes the lead lists as each batch of leads arrives.
 */
export function HuntBanner() {
  const qc = useQueryClient();
  const hunt = useHunt();
  const stop = useStopHunt();
  const latest = hunt.data?.hunts[0];
  const [seen, setSeen] = useState(() => Number(localStorage.getItem(DISMISS_KEY) ?? 0));
  const [, tick] = useState(0);

  // New leads arrived, or the hunt ended → refresh everything that lists leads.
  const signature = latest ? `${latest.id}:${latest.status}:${latest.added}` : '';
  useEffect(() => {
    if (!signature) return;
    for (const key of ['leads', 'dashboard', 'hermes-admin']) qc.invalidateQueries({ queryKey: [key] });
  }, [signature, qc]);

  // Keep the "2 min" counter moving.
  useEffect(() => {
    if (latest?.status !== 'running') return;
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [latest?.status]);

  if (!latest || latest.id <= seen) return null;
  const finishedLongAgo = latest.finishedAt && Date.now() - new Date(latest.finishedAt).getTime() > 6 * 3600_000;
  if (finishedLongAgo) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, String(latest.id));
    setSeen(latest.id);
  };

  if (latest.status === 'running' && hunt.data?.helper?.waiting) {
    const connected = hunt.data.helper.connected;
    return (
      <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-forge-500/30 bg-forge-500/10 px-4 py-3 text-sm">
        <Laptop className="h-4 w-4 shrink-0 text-forge-300" />
        <div className="min-w-0 flex-1">
          <span className="font-medium text-forge-300">Waiting for your Mac</span>{' '}
          <span className="text-ink-300">
            ({describeHunt(latest)}) ·{' '}
            {connected
              ? 'your Mac is connected, Hermes is about to start'
              : 'Hermes runs on your Mac, so this starts as soon as your Mac is on and online'}
          </span>
        </div>
        <button className="btn-ghost py-1 text-xs" onClick={() => stop.mutate()} disabled={stop.isPending}>
          <X className="h-3 w-3" /> Cancel
        </button>
      </div>
    );
  }

  if (latest.status === 'running') {
    const mins = minutesSince(latest.startedAt);
    return (
      <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-forge-500/30 bg-forge-500/10 px-4 py-3 text-sm">
        <Spinner className="h-4 w-4 text-forge-300" />
        <div className="min-w-0 flex-1">
          <span className="font-medium text-forge-300">Hermes is searching for leads</span>{' '}
          <span className="text-ink-300">
            ({describeHunt(latest)}) · {mins < 1 ? 'just started' : `${mins} min`} ·{' '}
            {latest.added ? `${plural(latest.added, 'lead')} in so far` : 'usually takes 3–10 minutes'}
          </span>
        </div>
        <button className="btn-ghost py-1 text-xs" onClick={() => stop.mutate()} disabled={stop.isPending}>
          <Square className="h-3 w-3" /> Stop
        </button>
      </div>
    );
  }

  const ok = latest.status === 'done';
  const tone = ok ? 'border-emerald-500/30 bg-emerald-500/10' : latest.status === 'cancelled' ? 'border-ink-600 bg-ink-850' : 'border-red-500/30 bg-red-500/10';
  return (
    <div className={`mb-6 rounded-xl border px-4 py-3 text-sm ${tone}`}>
      <div className="flex items-start gap-3">
        {ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" /> : latest.status === 'cancelled' ? <Bot className="mt-0.5 h-4 w-4 shrink-0 text-ink-400" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-300" />}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="font-medium">
            {ok
              ? latest.added
                ? `Hermes found ${plural(latest.added, 'new lead')}`
                : 'Hermes finished, but found no new leads this time'
              : latest.status === 'cancelled'
                ? `Search stopped${latest.added ? ` — ${plural(latest.added, 'lead')} came in first` : ''}`
                : `Hermes ran into a problem${latest.added ? ` (${plural(latest.added, 'lead')} came in first)` : ''}`}
          </div>
          {latest.summary && <p className="whitespace-pre-line text-ink-300">{latest.summary}</p>}
          {!ok && latest.error && latest.status === 'failed' && <p className="font-mono text-xs break-words whitespace-pre-line text-red-300/90">{latest.error}</p>}
          {latest.added > 0 && (
            <Link to="/leads" onClick={dismiss} className="inline-block text-forge-300 hover:underline">
              See the new leads →
            </Link>
          )}
        </div>
        <button onClick={dismiss} className="rounded-md p-1 text-ink-400 hover:bg-ink-800 hover:text-ink-100" aria-label="Dismiss">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

// ---------- History list for the Hermes page ----------

const STATUS_LABEL: Record<Hunt['status'], string> = { running: 'Searching…', done: 'Finished', failed: 'Problem', cancelled: 'Stopped' };

export function HuntHistory() {
  const hunt = useHunt();
  const hunts = hunt.data?.hunts ?? [];
  if (!hunt.data) return null;
  if (!hunt.data.available)
    return (
      <p className="text-sm text-ink-400">
        LeadForge couldn’t find the <span className="font-mono">hermes</span> command on this Mac, so “Find leads now” is off. Once{' '}
        <span className="font-mono">hermes</span> works in Terminal, restart LeadForge.
      </p>
    );
  const helper = hunt.data.helper;
  const helperLine = helper && (
    <p className={`mb-3 flex items-center gap-2 text-sm ${helper.connected ? 'text-emerald-300' : 'text-ink-300'}`}>
      <Laptop className="h-4 w-4 shrink-0" />
      {helper.connected
        ? 'Your Mac is connected. “Find leads now” starts Hermes there straight away.'
        : `Your Mac isn’t connected${helper.lastSeenAt ? ` (last seen ${new Date(helper.lastSeenAt).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })})` : ''}. Searches wait until it’s on and online.`}
    </p>
  );
  if (hunts.length === 0)
    return (
      <>
        {helperLine}
        <p className="text-sm text-ink-400">Press “Find leads now” and Hermes will start searching. New leads appear here on their own.</p>
      </>
    );
  return (
    <>
    {helperLine}
    <ul className="divide-y divide-ink-700/50 text-sm">
      {hunts.map((h) => (
        <li key={h.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
          <span className={h.status === 'failed' ? 'text-red-300' : h.status === 'running' ? 'text-forge-300' : 'text-ink-300'}>
            {STATUS_LABEL[h.status]}
          </span>
          <span className="text-ink-400">{describeHunt(h)}</span>
          <span className="ml-auto text-ink-400 tabular-nums">
            {plural(h.added, 'lead')} · {minutesSince(h.startedAt, h.finishedAt)} min ·{' '}
            {new Date(h.startedAt).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
          </span>
        </li>
      ))}
    </ul>
    </>
  );
}
