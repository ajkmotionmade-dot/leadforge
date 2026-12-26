import { WhoSelect } from './Tasks';
import { useState, type FormEvent } from 'react';
import { STATUSES, type Status } from '@shared/constants';
import type { LeadDetail } from '@shared/types';
import { useSettings } from '../lib/hooks';
import { ErrorBox, Spinner } from './ui';

export interface LeadFormValues {
  name: string;
  phone: string;
  email: string;
  website: string;
  address: string;
  suburb: string;
  region: string;
  niche: string;
  googleRating: string;
  reviewCount: string;
  socials: string;
  status: Status;
  assignedTo: string;
}

export function toPayload(v: LeadFormValues) {
  const num = (s: string) => (s.trim() === '' ? null : Number(s));
  return {
    name: v.name,
    phone: v.phone || null,
    email: v.email || null,
    website: v.website || null,
    address: v.address || null,
    suburb: v.suburb || null,
    region: v.region,
    niche: v.niche,
    googleRating: num(v.googleRating),
    reviewCount: num(v.reviewCount) === null ? null : Math.round(num(v.reviewCount)!),
    socials: v.socials.split(/[\s,]+/).filter(Boolean),
    status: v.status,
    assignedTo: v.assignedTo || null,
  };
}

export function LeadForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: LeadDetail;
  submitLabel: string;
  onSubmit: (payload: ReturnType<typeof toPayload>) => Promise<unknown>;
  onCancel: () => void;
}) {
  const settings = useSettings();
  const regions = settings.data?.regions ?? [];
  const niches = settings.data?.niches ?? [];
  const [v, setV] = useState<LeadFormValues>({
    name: initial?.name ?? '',
    phone: initial?.phone ?? '',
    email: initial?.email ?? '',
    website: initial?.website ?? '',
    address: initial?.address ?? '',
    suburb: initial?.suburb ?? '',
    region: initial?.region ?? regions[0] ?? 'Brisbane',
    niche: initial?.niche ?? 'Other',
    googleRating: initial?.googleRating?.toString() ?? '',
    reviewCount: initial?.reviewCount?.toString() ?? '',
    socials: initial?.socials.join('\n') ?? '',
    status: initial?.status ?? 'New',
    assignedTo: initial?.assignedTo ?? '',
  });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof LeadFormValues) => (e: { target: { value: string } }) => setV((p) => ({ ...p, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(toPayload(v));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const field = (k: keyof LeadFormValues, label: string, props: Record<string, unknown> = {}) => (
    <div>
      <label className="label" htmlFor={`lf-${k}`}>{label}</label>
      <input id={`lf-${k}`} className="input" value={v[k]} onChange={set(k)} {...props} />
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-4">
      {field('name', 'Business name', { required: true, autoFocus: !initial })}
      <div className="grid gap-4 sm:grid-cols-2">
        {field('phone', 'Phone', { type: 'tel' })}
        {field('email', 'Email', { type: 'email' })}
      </div>
      {field('website', 'Website', { placeholder: 'example.com.au — leave empty if none' })}
      {field('address', 'Street address')}
      <div className="grid gap-4 sm:grid-cols-3">
        {field('suburb', 'Suburb')}
        <div>
          <label className="label" htmlFor="lf-region">Region</label>
          <select id="lf-region" className="input" value={v.region} onChange={set('region')}>
            {regions.map((r) => <option key={r}>{r}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="lf-niche">Niche</label>
          <select id="lf-niche" className="input" value={v.niche} onChange={set('niche')}>
            {niches.map((n) => <option key={n}>{n}</option>)}
          </select>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {field('googleRating', 'Google rating', { type: 'number', min: 0, max: 5, step: 0.1 })}
        {field('reviewCount', 'Reviews', { type: 'number', min: 0, step: 1 })}
        <div>
          <label className="label" htmlFor="lf-status">Status</label>
          <select id="lf-status" className="input" value={v.status} onChange={set('status')}>
            {STATUSES.map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
      </div>
      <div>
        <label className="label" htmlFor="lf-socials">Social pages (one per line)</label>
        <textarea id="lf-socials" className="input min-h-16" value={v.socials} onChange={set('socials')} placeholder="https://facebook.com/…" />
      </div>
      <div>
        <label className="label" htmlFor="lf-assignedTo">Who's working on this?</label>
        <WhoSelect value={v.assignedTo || null} onChange={(who) => setV((p) => ({ ...p, assignedTo: who ?? '' }))} className="w-full" />
      </div>
      {error != null && <ErrorBox error={error} />}
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
        <button className="btn-primary" disabled={busy}>
          {busy && <Spinner />} {submitLabel}
        </button>
      </div>
    </form>
  );
}
