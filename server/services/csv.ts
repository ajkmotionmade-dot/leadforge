import Papa from 'papaparse';
import type { LeadSummary } from '../../shared/types.js';
import { STATUSES, type Status } from '../../shared/constants.js';
import { matchNiche, matchRegion } from './settings.js';
import { cleanEmail, cleanText, cleanUrl, type LeadInput } from './leads.js';
import { db, schema } from '../db/index.js';
import { localDate } from '../../shared/dates.js';

/** Client-folder notes per lead, newest first, as "2026-12-18: text". */
function folderNotes(): Map<number, string> {
  const out = new Map<number, string[]>();
  const rows = db.select().from(schema.clientNotes).all().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const n of rows) {
    if (!out.has(n.businessId)) out.set(n.businessId, []);
    out.get(n.businessId)!.push(`${localDate(new Date(n.createdAt))}: ${n.body}`);
  }
  return new Map([...out].map(([id, notes]) => [id, notes.join('\n\n')]));
}

export const CSV_COLUMNS = [
  'name', 'phone', 'email', 'website', 'address', 'suburb', 'region', 'niche', 'google_rating', 'review_count',
  'socials', 'status', 'follow_up_date', 'favourite', 'assigned_to', 'notes', 'source', 'hermes_reason',
  'lead_score', 'site_score', 'site_issues', 'created_at',
] as const;

/** Stop spreadsheet apps from running a cell as a formula (the data comes from the web). */
export function safeCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && /[^0-9 ()+\-.]/.test(s))) return `'${s}`;
  return s;
}

export function leadsToCsv(leads: LeadSummary[]): string {
  const notes = folderNotes();
  const rows = leads.map((l) => [
    l.name, l.phone, l.email, l.website, l.address, l.suburb, l.region, l.niche, l.googleRating, l.reviewCount,
    l.socials.join(' | '), l.status, l.followUpDate, l.isFavourite ? 'yes' : '', l.assignedTo, notes.get(l.id) ?? l.notes, l.source,
    l.hermesReason, l.score, l.siteScore, l.siteIssues.join('; '), l.createdAt,
  ].map(safeCell));
  return Papa.unparse({ fields: [...CSV_COLUMNS], data: rows });
}

const ALIASES: Record<string, string[]> = {
  name: ['name', 'business_name', 'business', 'business name', 'company'],
  phone: ['phone', 'phone number', 'mobile', 'telephone'],
  email: ['email', 'email address'],
  website: ['website', 'url', 'site', 'web'],
  address: ['address', 'street address'],
  suburb: ['suburb', 'city', 'town'],
  region: ['region', 'location', 'area'],
  niche: ['niche', 'category', 'industry'],
  rating: ['google_rating', 'rating', 'google rating', 'stars'],
  reviews: ['review_count', 'reviews', 'review count'],
  socials: ['socials', 'social', 'facebook', 'instagram'],
  status: ['status', 'stage'],
  followUp: ['follow_up_date', 'follow up', 'follow-up', 'follow_up'],
  favourite: ['favourite', 'favorite', 'starred'],
  assignedTo: ['assigned_to', 'assigned to', 'owner'],
  notes: ['notes', 'note', 'comments'],
  reason: ['hermes_reason', 'reason', 'why'],
};

const MAX_ROWS = 5000;

export function parseImportCsv(text: string) {
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ''), {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim().toLowerCase(),
  });
  const headers = parsed.meta.fields ?? [];
  const pick = (row: Record<string, string>, key: keyof typeof ALIASES) => {
    const col = ALIASES[key].find((a) => headers.includes(a));
    const v = col ? row[col] : undefined;
    return typeof v === 'string' ? v.replace(/^'(?=[=@+\-\t\r])/, '').trim() : undefined;
  };

  const valid: LeadInput[] = [];
  const rejected: { name: string; reason: string }[] = [];
  if (!ALIASES.name.some((a) => headers.includes(a))) {
    return { valid, rejected: [{ name: 'File', reason: 'No "name" column found' }], tooMany: false };
  }

  const rows = parsed.data.slice(0, MAX_ROWS);
  rows.forEach((row, i) => {
    const name = cleanText(pick(row, 'name'), 200);
    const label = name ?? `Row ${i + 2}`;
    if (!name) return rejected.push({ name: label, reason: 'Missing business name' });
    const regionRaw = pick(row, 'region');
    const region = matchRegion(regionRaw);
    if (!region) return rejected.push({ name: label, reason: regionRaw ? `Unknown region "${regionRaw}"` : 'Missing region' });

    const rating = Number(pick(row, 'rating'));
    const reviews = Number((pick(row, 'reviews') ?? '').replace(/[,\s]/g, ''));
    const statusRaw = pick(row, 'status')?.toLowerCase();
    const status = STATUSES.find((s) => s.toLowerCase() === statusRaw) as Status | undefined;
    const followUp = pick(row, 'followUp');
    valid.push({
      name,
      region,
      niche: matchNiche(pick(row, 'niche')),
      phone: cleanText(pick(row, 'phone'), 50),
      email: cleanEmail(pick(row, 'email')),
      website: cleanUrl(pick(row, 'website')),
      address: cleanText(pick(row, 'address'), 300),
      suburb: cleanText(pick(row, 'suburb'), 100),
      googleRating: Number.isFinite(rating) && rating > 0 && rating <= 5 ? rating : null,
      reviewCount: Number.isInteger(reviews) && reviews > 0 ? reviews : null,
      socials: (pick(row, 'socials') ?? '')
        .split(/[\s|,;]+/)
        .map(cleanUrl)
        .filter((u): u is string => Boolean(u)),
      status: status ?? 'New',
      followUpDate: followUp && /^\d{4}-\d{2}-\d{2}$/.test(followUp) ? followUp : null,
      isFavourite: /^(yes|y|true|1|★)$/i.test(pick(row, 'favourite') ?? ''),
      assignedTo: cleanText(pick(row, 'assignedTo'), 100),
      notes: cleanText(pick(row, 'notes'), 5000),
      hermesReason: cleanText(pick(row, 'reason'), 1000),
    });
  });
  return { valid, rejected, tooMany: parsed.data.length > MAX_ROWS };
}
