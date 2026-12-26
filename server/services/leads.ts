import fs from 'node:fs';
import { followUpFor, rescheduleAfterContact } from './autopilot.js';
import path from 'node:path';
import { desc, eq, inArray, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { autoTick, checklistFor, linksFor, nextStepFor, notesFor, tasksForLead } from './folder.js';
import type { Business, SiteCheck } from '../db/schema.js';
import { config } from '../config.js';
import { hostOf, isSocialUrl, normalizeUrl } from '../checker/analyze.js';
import { scoreLead } from './scoring.js';
import { getSettings } from './settings.js';
import { checkQueue } from './checkQueue.js';
import { geocoder } from './geocode.js';
import { localDate } from '../../shared/dates.js';
import type { LeadDetail, LeadSummary, SiteCheckInfo, WebsiteBucket } from '../../shared/types.js';
import type { OutreachType, Source, Status } from '../../shared/constants.js';

// ---------- Cleaning untrusted input ----------

/** Trim, strip control characters, cap length. Empty → null. */
export function cleanText(value: unknown, max = 300): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, max);
  return s || null;
}

/** Only http(s) URLs survive; a bare domain gets https:// added. */
export function cleanUrl(value: unknown): string | null {
  const s = cleanText(value, 500);
  return s ? normalizeUrl(s) : null;
}

export function cleanEmail(value: unknown): string | null {
  const s = cleanText(value, 200)?.replace(/^mailto:/i, '');
  return s && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(s) ? s.toLowerCase() : null;
}

/** Digits only, with +61 turned into a leading 0, so "07 3000 0000" and "+61 7 3000 0000" match. */
export function phoneDigits(phone: string | null | undefined): string | null {
  if (!phone) return null;
  let d = phone.replace(/\D/g, '');
  if (d.startsWith('61') && d.length === 11) d = `0${d.slice(2)}`;
  return d.length >= 8 ? d : null;
}

/** Website domain for duplicate checks. Social pages don't count (everyone shares facebook.com). */
export function websiteDomain(website: string | null | undefined): string | null {
  if (!website || isSocialUrl(website)) return null;
  return hostOf(website);
}

const nameKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

// ---------- Adding leads (Hermes, CSV import, manual) ----------

export interface LeadInput {
  name: string;
  region: string;
  niche: string;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  address?: string | null;
  suburb?: string | null;
  googleRating?: number | null;
  reviewCount?: number | null;
  socials?: string[];
  hermesReason?: string | null;
  status?: Status;
  followUpDate?: string | null;
  notes?: string | null;
  assignedTo?: string | null;
  isFavourite?: boolean;
}

class DuplicateIndex {
  names = new Map<string, string>();
  phones = new Map<string, string>();
  domains = new Map<string, string>();

  constructor() {
    const rows = db
      .select({ name: schema.businesses.name, phone: schema.businesses.phone, website: schema.businesses.website })
      .from(schema.businesses)
      .all();
    for (const r of rows) this.add(r);
  }

  add(b: { name: string; phone?: string | null; website?: string | null }) {
    this.names.set(nameKey(b.name), b.name);
    const p = phoneDigits(b.phone);
    if (p) this.phones.set(p, b.name);
    const d = websiteDomain(b.website);
    if (d) this.domains.set(d, b.name);
  }

  /** Returns a plain-English reason if this business is already known. */
  find(b: { name: string; phone?: string | null; website?: string | null }): string | null {
    const byName = this.names.get(nameKey(b.name));
    if (byName) return `Duplicate: same name as "${byName}"`;
    const p = phoneDigits(b.phone);
    if (p && this.phones.has(p)) return `Duplicate: same phone as "${this.phones.get(p)}"`;
    const d = websiteDomain(b.website);
    if (d && this.domains.has(d)) return `Duplicate: same website (${d}) as "${this.domains.get(d)}"`;
    return null;
  }
}

export function findDuplicate(b: { name: string; phone?: string | null; website?: string | null }) {
  return new DuplicateIndex().find(b);
}

export function addLeads(inputs: LeadInput[], source: Source) {
  const index = new DuplicateIndex();
  const added: Business[] = [];
  const skipped: { name: string; reason: string }[] = [];

  db.transaction((tx) => {
    for (const input of inputs) {
      const reason = index.find(input);
      if (reason) {
        skipped.push({ name: input.name, reason });
        continue;
      }
      const row = tx
        .insert(schema.businesses)
        .values({
          name: input.name,
          region: input.region,
          niche: input.niche,
          phone: input.phone ?? null,
          email: input.email ?? null,
          website: input.website ?? null,
          address: input.address ?? null,
          suburb: input.suburb ?? null,
          googleRating: input.googleRating ?? null,
          reviewCount: input.reviewCount ?? null,
          socials: input.socials ?? [],
          hermesReason: input.hermesReason ?? null,
          status: input.status ?? 'New',
          // Autopilot books the first follow-up unless one was given.
          followUpDate: input.followUpDate ?? followUpFor(input.status ?? 'New') ?? null,
          notes: input.notes ?? null,
          assignedTo: input.assignedTo ?? null,
          isFavourite: input.isFavourite ?? false,
          source,
        })
        .returning()
        .get();
      index.add(row);
      added.push(row);
      if (row.notes) tx.insert(schema.clientNotes).values({ businessId: row.id, body: row.notes }).run();
    }
  });

  checkQueue.enqueue(...added.map((b) => b.id));
  if (added.length) geocoder.kick();
  return { added, skipped };
}

// ---------- Reading leads ----------

function latestChecks(ids?: number[]): Map<number, SiteCheck> {
  const latestIds = db
    .select({ id: sql<number>`max(${schema.siteChecks.id})` })
    .from(schema.siteChecks)
    .where(ids ? inArray(schema.siteChecks.businessId, ids) : undefined)
    .groupBy(schema.siteChecks.businessId);
  const rows = db.select().from(schema.siteChecks).where(inArray(schema.siteChecks.id, latestIds)).all();
  return new Map(rows.map((r) => [r.businessId, r]));
}

function bucket(b: Business, check: SiteCheck | undefined): WebsiteBucket {
  if (check) {
    if (!check.hasWebsite) return 'none';
    return check.score < 70 ? 'poor' : 'good';
  }
  if (!b.website || isSocialUrl(b.website)) return 'none';
  return 'pending';
}

function summarize(b: Business, check: SiteCheck | undefined, today: string) {
  const s = getSettings();
  const { score, breakdown } = scoreLead(
    {
      website: b.website,
      check: check ? { hasWebsite: check.hasWebsite, score: check.score } : null,
      googleRating: b.googleRating,
      reviewCount: b.reviewCount,
      niche: b.niche,
      status: b.status,
      followUpDate: b.followUpDate,
      isFavourite: b.isFavourite,
    },
    { weights: s.weights, highValueNiches: s.highValueNiches, today },
  );
  const summary: LeadSummary = {
    id: b.id,
    name: b.name,
    phone: b.phone,
    email: b.email,
    website: b.website,
    address: b.address,
    suburb: b.suburb,
    region: b.region,
    niche: b.niche,
    lat: b.lat,
    lng: b.lng,
    googleRating: b.googleRating,
    reviewCount: b.reviewCount,
    socials: b.socials ?? [],
    source: b.source,
    hermesReason: b.hermesReason,
    status: b.status,
    assignedTo: b.assignedTo,
    followUpDate: b.followUpDate,
    isFavourite: b.isFavourite,
    notes: b.notes,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
    statusChangedAt: b.statusChangedAt || b.updatedAt,
    score,
    siteScore: check?.hasWebsite ? check.score : check ? 0 : null,
    hasWebsite: check ? check.hasWebsite : bucket(b, check) === 'none' ? false : null,
    siteIssues: check?.issues ?? [],
    checkedAt: check?.checkedAt ?? null,
    checking: checkQueue.has(b.id),
    websiteBucket: bucket(b, check),
  };
  return { summary, breakdown };
}

/** Best first: score, then reviews, then newest. */
export function byScore(a: LeadSummary, b: LeadSummary) {
  return b.score - a.score || (b.reviewCount ?? 0) - (a.reviewCount ?? 0) || b.createdAt.localeCompare(a.createdAt);
}

export function listLeads(): LeadSummary[] {
  const checks = latestChecks();
  const today = localDate();
  return db
    .select()
    .from(schema.businesses)
    .all()
    .map((b) => summarize(b, checks.get(b.id), today).summary)
    .sort(byScore);
}

export function getLead(id: number): LeadDetail | null {
  const b = db.select().from(schema.businesses).where(eq(schema.businesses.id, id)).get();
  if (!b) return null;
  const check = latestChecks([id]).get(id);
  const { summary, breakdown } = summarize(b, check, localDate());
  const outreach = db
    .select()
    .from(schema.outreach)
    .where(eq(schema.outreach.businessId, id))
    .orderBy(desc(schema.outreach.createdAt), desc(schema.outreach.id))
    .all();
  let checkInfo: SiteCheckInfo | null = null;
  if (check) {
    checkInfo = {
      id: check.id,
      checkedAt: check.checkedAt,
      score: check.score,
      hasWebsite: check.hasWebsite,
      issues: check.issues,
      loadMs: check.loadMs,
      isHttps: check.isHttps,
      isMobileFriendly: check.isMobileFriendly,
      copyrightYear: check.copyrightYear,
      pagespeedMobile: check.pagespeedMobile,
      hasScreenshot: Boolean(check.screenshotPath && fs.existsSync(path.join(config.dataDir, check.screenshotPath))),
    };
  }
  const checklist = checklistFor(id);
  return {
    ...summary,
    breakdown,
    check: checkInfo,
    outreach,
    checklist,
    clientNotes: notesFor(id),
    clientLinks: linksFor(id),
    contactName: b.contactName,
    contactRole: b.contactRole,
    bestTimeToCall: b.bestTimeToCall,
    preferredContact: b.preferredContact,
    tasks: tasksForLead(id),
    nextStep: nextStepFor({ ...b, checklist }, localDate()),
  };
}

export function screenshotFile(id: number): string | null {
  const check = latestChecks([id]).get(id);
  if (!check?.screenshotPath) return null;
  const file = path.resolve(config.dataDir, check.screenshotPath);
  if (!file.startsWith(path.resolve(config.dataDir) + path.sep) || !fs.existsSync(file)) return null;
  return file;
}

export function touch(id: number) {
  db.update(schema.businesses).set({ updatedAt: new Date().toISOString() }).where(eq(schema.businesses.id, id)).run();
}

// ---------- Logging contact ----------

/**
 * Logs a call, email, visit or note. A first real contact moves a New lead to Contacted,
 * and Autopilot books the next follow-up. Returns the status before and after.
 */
export function logOutreach(
  id: number,
  entry: { type: OutreachType; outcome?: string | null; notes?: string | null },
): { from: Status; to: Status } | null {
  const lead = db.select().from(schema.businesses).where(eq(schema.businesses.id, id)).get();
  if (!lead) return null;
  db.insert(schema.outreach)
    .values({ businessId: id, type: entry.type, outcome: cleanText(entry.outcome, 200), notes: cleanText(entry.notes, 10_000) })
    .run();
  let to: Status = lead.status;
  if (lead.status === 'New' && entry.type !== 'note') {
    to = 'Contacted';
    db.update(schema.businesses).set({ status: to, statusChangedAt: new Date().toISOString() }).where(eq(schema.businesses.id, id)).run();
  }
  if (entry.type !== 'note') rescheduleAfterContact(id, to);
  // Logging a call or an email ticks it off the checklist (you can untick it).
  if (entry.type === 'call') autoTick(id, 'cold_call');
  if (entry.type === 'email') autoTick(id, 'cold_email');
  touch(id);
  return { from: lead.status, to };
}
