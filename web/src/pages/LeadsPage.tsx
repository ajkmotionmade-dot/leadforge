import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Bot, Download, Plus, RefreshCw, Search, Star, Trash2, Upload, X } from 'lucide-react';
import { STATUSES, type Status } from '@shared/constants';
import type { LeadDetail, LeadSummary } from '@shared/types';
import { patch, post } from '../lib/api';
import { useLeads, useSettings } from '../lib/hooks';
import { formatDay, plural } from '../lib/format';
import { localDate } from '@shared/dates';
import { EmptyState, ErrorBox, PageHeader, Skeleton, Spinner } from '../components/ui';
import { FavouriteButton, HermesBadge, Modal, ScorePill, StatusBadge, WebsiteBadge } from '../components/LeadBits';
import { LeadForm } from '../components/LeadForm';
import { FindNowButton } from '../components/FindLeads';
import { PersonChip, useTeam } from '../components/Tasks';

type SortKey = 'score' | 'newest' | 'name' | 'site' | 'rating' | 'followup';
const SORTS: Record<SortKey, { label: string; fn: (a: LeadSummary, b: LeadSummary) => number }> = {
  score: { label: 'Lead score', fn: (a, b) => b.score - a.score || (b.reviewCount ?? 0) - (a.reviewCount ?? 0) },
  newest: { label: 'Newest', fn: (a, b) => b.createdAt.localeCompare(a.createdAt) },
  name: { label: 'Name A–Z', fn: (a, b) => a.name.localeCompare(b.name) },
  site: { label: 'Worst website', fn: (a, b) => (a.siteScore ?? 101) - (b.siteScore ?? 101) },
  rating: { label: 'Most reviews', fn: (a, b) => (b.reviewCount ?? 0) - (a.reviewCount ?? 0) },
  followup: { label: 'Follow-up date', fn: (a, b) => (a.followUpDate ?? '9999').localeCompare(b.followUpDate ?? '9999') },
};

const PAGE = 100;

interface ImportResult {
  added: number;
  skipped: number;
  skipped_details: { name: string; reason: string }[];
  note?: string;
}

export function LeadsPage() {
  const leadsQ = useLeads();
  const settings = useSettings();
  const team = useTeam();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [shown, setShown] = useState(PAGE);
  const [adding, setAdding] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [importError, setImportError] = useState<unknown>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const f = {
    q: params.get('q') ?? '',
    region: params.get('region') ?? '',
    niche: params.get('niche') ?? '',
    status: params.get('status') ?? '',
    website: params.get('website') ?? '',
    source: params.get('source') ?? '',
    who: params.get('who') ?? '',
    fav: params.get('fav') === '1',
    sort: (params.get('sort') as SortKey) || 'score',
  };
  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setShown(PAGE);
  };
  const anyFilter = f.q || f.region || f.niche || f.status || f.website || f.source || f.who || f.fav;

  const all = leadsQ.data?.leads ?? [];
  const rows = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    const out = all.filter(
      (l) =>
        (!q || [l.name, l.suburb, l.phone, l.email, l.website, l.address].some((v) => v?.toLowerCase().includes(q))) &&
        (!f.region || l.region === f.region) &&
        (!f.niche || l.niche === f.niche) &&
        (!f.status || l.status === f.status) &&
        (!f.website || l.websiteBucket === f.website) &&
        (!f.source || l.source === f.source) &&
        (!f.who || (f.who === 'nobody' ? !l.assignedTo : l.assignedTo === f.who)) &&
        (!f.fav || l.isFavourite),
    );
    return out.sort(SORTS[f.sort]?.fn ?? SORTS.score.fn);
  }, [all, f.q, f.region, f.niche, f.status, f.website, f.source, f.who, f.fav, f.sort]);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['leads'] });
    qc.invalidateQueries({ queryKey: ['lead'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const bulkStatus = useMutation({
    mutationFn: (status: Status) => post('/leads/bulk-status', { ids: [...selected], status }),
    onSuccess: () => {
      setSelected(new Set());
      invalidate();
    },
  });
  const bulkDelete = useMutation({
    mutationFn: () => post('/leads/bulk-delete', { ids: [...selected] }),
    onSuccess: () => {
      setSelected(new Set());
      invalidate();
    },
  });
  const favourite = useMutation({
    mutationFn: (l: LeadSummary) => patch(`/leads/${l.id}`, { isFavourite: !l.isFavourite }),
    onSuccess: invalidate,
  });
  const recheckOld = useMutation({
    mutationFn: () => post<{ queued: number }>('/leads/recheck-old'),
    onSuccess: invalidate,
  });
  const importCsv = useMutation({
    mutationFn: (csv: string) => post<ImportResult>('/leads/import', { csv }),
    onSuccess: (r) => {
      setImportResult(r);
      invalidate();
    },
    onError: (e) => setImportError(e),
  });

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError(null);
    if (file.size > 4_000_000) return setImportError(new Error('That file is too big (max 4 MB).'));
    importCsv.mutate(await file.text());
  }

  const visible = rows.slice(0, shown);
  const allVisibleSelected = visible.length > 0 && visible.every((l) => selected.has(l.id));
  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const toggleAll = () =>
    setSelected((s) => {
      const n = new Set(s);
      if (allVisibleSelected) visible.forEach((l) => n.delete(l.id));
      else visible.forEach((l) => n.add(l.id));
      return n;
    });

  const today = localDate();
  const checking = leadsQ.data?.meta.checking ?? 0;

  return (
    <>
      <PageHeader
        title="Leads"
        subtitle={
          leadsQ.data ? (
            <>
              {plural(all.length, 'business', 'businesses')}
              {checking > 0 && (
                <span className="ml-2 inline-flex items-center gap-1.5 text-forge-300">
                  <Spinner className="h-3 w-3" /> checking {plural(checking, 'website')}…
                </span>
              )}
            </>
          ) : (
            'Every business Hermes or you have added.'
          )
        }
        actions={
          <>
            <button className="btn-ghost" onClick={() => recheckOld.mutate()} disabled={recheckOld.isPending || all.length === 0} title="Re-check every website not checked in the last 30 days">
              <RefreshCw className="h-4 w-4" /> <span className="hidden sm:inline">Re-check older than 30 days</span>
            </button>
            <button className="btn-ghost" onClick={() => fileRef.current?.click()} disabled={importCsv.isPending}>
              {importCsv.isPending ? <Spinner /> : <Upload className="h-4 w-4" />} Import
            </button>
            <a className="btn-ghost" href="/api/leads/export.csv" download>
              <Download className="h-4 w-4" /> Export
            </a>
            <button className="btn-ghost" onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" /> Add lead
            </button>
            <FindNowButton />
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={onFile} />
          </>
        }
      />

      {recheckOld.data && (
        <Notice onClose={() => recheckOld.reset()}>
          {recheckOld.data.queued ? `Re-checking ${plural(recheckOld.data.queued, 'website')} in the background.` : 'Every website was checked in the last 30 days.'}
        </Notice>
      )}
      {importError != null && <div className="mb-4"><ErrorBox error={importError} /></div>}
      {importResult && (
        <Notice onClose={() => setImportResult(null)}>
          Imported {plural(importResult.added, 'lead')}
          {importResult.skipped > 0 && `, skipped ${importResult.skipped}`}. {importResult.note}
          {importResult.skipped_details.length > 0 && (
            <details className="mt-1 text-ink-400">
              <summary className="cursor-pointer">Why some were skipped</summary>
              <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-5">
                {importResult.skipped_details.map((d, i) => (
                  <li key={i}>
                    {d.name}: {d.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Notice>
      )}

      {/* Filters */}
      <div className="card mb-4 p-3">
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-48 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <input className="input pl-9" placeholder="Search name, suburb, phone…" value={f.q} onChange={(e) => setFilter('q', e.target.value)} aria-label="Search leads" />
          </div>
          <FilterSelect label="Region" value={f.region} onChange={(v) => setFilter('region', v)} options={settings.data?.regions ?? []} />
          <FilterSelect label="Niche" value={f.niche} onChange={(v) => setFilter('niche', v)} options={settings.data?.niches ?? []} />
          <FilterSelect label="Status" value={f.status} onChange={(v) => setFilter('status', v)} options={[...STATUSES]} />
          <FilterSelect
            label="Website"
            value={f.website}
            onChange={(v) => setFilter('website', v)}
            options={[
              ['none', 'No website'],
              ['poor', 'Poor website'],
              ['good', 'Good website'],
              ['pending', 'Not checked yet'],
            ]}
          />
          <FilterSelect
            label="Source"
            value={f.source}
            onChange={(v) => setFilter('source', v)}
            options={[
              ['hermes', '🤖 Hermes'],
              ['manual', 'Added by me'],
              ['import', 'CSV import'],
            ]}
          />
          <FilterSelect
            label="Who"
            allLabel="Anyone working on it"
            value={f.who}
            onChange={(v) => setFilter('who', v)}
            options={[...team.map((t): [string, string] => [t, t]), ['nobody', 'Nobody yet']]}
          />
          <button
            className={`btn-ghost ${f.fav ? 'border-forge-500/50 text-forge-300' : ''}`}
            onClick={() => setFilter('fav', f.fav ? '' : '1')}
            aria-pressed={f.fav}
            title="Favourites only"
          >
            <Star className="h-4 w-4" fill={f.fav ? 'currentColor' : 'none'} />
          </button>
          <select className="input w-auto" value={f.sort} onChange={(e) => setFilter('sort', e.target.value === 'score' ? '' : e.target.value)} aria-label="Sort by">
            {Object.entries(SORTS).map(([k, s]) => (
              <option key={k} value={k}>Sort: {s.label}</option>
            ))}
          </select>
          {anyFilter && (
            <button className="btn text-ink-400 hover:text-ink-100" onClick={() => { setParams(new URLSearchParams(f.sort !== 'score' ? { sort: f.sort } : {}), { replace: true }); }}>
              <X className="h-4 w-4" /> Clear
            </button>
          )}
        </div>
      </div>

      {/* Bulk actions */}
      {selected.size > 0 && (
        <div className="sticky top-14 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-forge-500/40 bg-ink-850 px-3 py-2 shadow-lg lg:top-2">
          <span className="text-sm font-medium">{selected.size} selected</span>
          <select
            className="input w-auto py-1.5"
            value=""
            onChange={(e) => e.target.value && bulkStatus.mutate(e.target.value as Status)}
            disabled={bulkStatus.isPending}
            aria-label="Change status of selected leads"
          >
            <option value="">Change status to…</option>
            {STATUSES.map((s) => <option key={s}>{s}</option>)}
          </select>
          <button
            className="btn-danger py-1.5"
            disabled={bulkDelete.isPending}
            onClick={() => window.confirm(`Delete ${plural(selected.size, 'lead')}? This can't be undone.`) && bulkDelete.mutate()}
          >
            <Trash2 className="h-4 w-4" /> Delete
          </button>
          <button className="btn ml-auto py-1.5 text-ink-400 hover:text-ink-100" onClick={() => setSelected(new Set())}>
            Clear selection
          </button>
        </div>
      )}

      {leadsQ.isLoading ? (
        <div className="card space-y-3 p-4">
          {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-10" />)}
        </div>
      ) : leadsQ.error ? (
        <ErrorBox error={leadsQ.error} />
      ) : all.length === 0 ? (
        <EmptyState icon={<Bot className="h-6 w-6" />} title="No leads yet — ask Hermes to find some">
          Press the button and Hermes finds them for you — or add one yourself, or import a CSV.
          <div className="mt-5">
            <FindNowButton size="large" />
          </div>
        </EmptyState>
      ) : rows.length === 0 ? (
        <EmptyState icon={<Search className="h-6 w-6" />} title="No leads match these filters" />
      ) : (
        <>
          {/* Desktop table */}
          <div className="card hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-ink-700/70 text-left text-xs tracking-wide text-ink-400 uppercase">
                  <th className="w-10 px-3 py-3">
                    <input type="checkbox" className="accent-forge-500" checked={allVisibleSelected} onChange={toggleAll} aria-label="Select all" />
                  </th>
                  <th className="px-2 py-3">Score</th>
                  <th className="px-3 py-3">Business</th>
                  <th className="px-3 py-3">Niche</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Who</th>
                  <th className="px-3 py-3">Website</th>
                  <th className="px-3 py-3">Rating</th>
                  <th className="px-3 py-3">Follow-up</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {visible.map((l) => (
                  <tr
                    key={l.id}
                    onClick={() => navigate(`/leads/${l.id}`)}
                    className={`cursor-pointer border-b border-ink-700/40 transition last:border-0 hover:bg-ink-850 ${selected.has(l.id) ? 'bg-forge-500/5' : ''}`}
                  >
                    <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" className="accent-forge-500" checked={selected.has(l.id)} onChange={() => toggle(l.id)} aria-label={`Select ${l.name}`} />
                    </td>
                    <td className="px-2 py-2.5"><ScorePill score={l.score} /></td>
                    <td className="max-w-xs px-3 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <Link to={`/leads/${l.id}`} className="truncate font-medium hover:text-forge-300" onClick={(e) => e.stopPropagation()}>{l.name}</Link>
                        {l.source === 'hermes' && <HermesBadge />}
                      </div>
                      <div className="truncate text-xs text-ink-400">{[l.suburb, l.region].filter(Boolean).join(', ')}</div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-ink-300">{l.niche}</td>
                    <td className="px-3 py-2.5"><StatusBadge status={l.status} /></td>
                    <td className="px-3 py-2.5">{l.assignedTo ? <PersonChip name={l.assignedTo} team={team} /> : <span className="text-ink-600">—</span>}</td>
                    <td className="px-3 py-2.5"><WebsiteBadge lead={l} /></td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-ink-300">
                      {l.googleRating != null ? <>★ {l.googleRating} <span className="text-ink-400">({l.reviewCount ?? 0})</span></> : <span className="text-ink-600">—</span>}
                    </td>
                    <td className={`px-3 py-2.5 whitespace-nowrap ${l.followUpDate && l.followUpDate <= today ? 'font-medium text-forge-300' : 'text-ink-300'}`}>
                      {l.followUpDate ? formatDay(l.followUpDate, true) : <span className="text-ink-600">—</span>}
                    </td>
                    <td className="px-2"><FavouriteButton on={l.isFavourite} onToggle={() => favourite.mutate(l)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="space-y-2 md:hidden">
            {visible.map((l) => (
              <Link key={l.id} to={`/leads/${l.id}`} className="card flex items-start gap-3 p-3 active:bg-ink-850">
                <input
                  type="checkbox"
                  className="mt-2 accent-forge-500"
                  checked={selected.has(l.id)}
                  onClick={(e) => e.stopPropagation()}
                  onChange={() => toggle(l.id)}
                  aria-label={`Select ${l.name}`}
                />
                <ScorePill score={l.score} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium">{l.name}</span>
                    {l.source === 'hermes' && <HermesBadge />}
                  </div>
                  <div className="truncate text-xs text-ink-400">{[l.niche, l.suburb ?? l.region].filter(Boolean).join(' · ')}</div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <StatusBadge status={l.status} />
                    <WebsiteBadge lead={l} />
                    {l.assignedTo && <PersonChip name={l.assignedTo} team={team} />}
                  </div>
                </div>
                <FavouriteButton on={l.isFavourite} onToggle={() => favourite.mutate(l)} />
              </Link>
            ))}
          </div>

          <div className="mt-4 flex items-center justify-between text-sm text-ink-400">
            <span>
              Showing {visible.length} of {rows.length}
            </span>
            {rows.length > shown && (
              <button className="btn-ghost" onClick={() => setShown((s) => s + PAGE)}>
                Show more
              </button>
            )}
          </div>
        </>
      )}

      {adding && (
        <Modal title="Add a lead" onClose={() => setAdding(false)} wide>
          <LeadForm
            submitLabel="Add lead"
            onCancel={() => setAdding(false)}
            onSubmit={async (payload) => {
              const lead = await post<LeadDetail>('/leads', payload);
              invalidate();
              setAdding(false);
              navigate(`/leads/${lead.id}`);
            }}
          />
        </Modal>
      )}
    </>
  );
}

function FilterSelect({
  label,
  allLabel,
  value,
  onChange,
  options,
}: {
  label: string;
  allLabel?: string;
  value: string;
  onChange: (v: string) => void;
  options: (string | [string, string])[];
}) {
  return (
    <select
      className={`input w-auto ${value ? 'border-forge-500/50 text-forge-200' : ''}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label={label}
    >
      <option value="">{allLabel ?? `All ${label === 'Status' ? 'statuses' : `${label.toLowerCase()}s`}`}</option>
      {options.map((o) => {
        const [v, l] = Array.isArray(o) ? o : [o, o];
        return <option key={v} value={v}>{l}</option>;
      })}
    </select>
  );
}

function Notice({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="mb-4 flex items-start gap-3 rounded-lg border border-forge-500/30 bg-forge-500/10 px-3 py-2 text-sm text-forge-100">
      <div className="flex-1">{children}</div>
      <button onClick={onClose} className="text-forge-300 hover:text-forge-100" aria-label="Dismiss">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
