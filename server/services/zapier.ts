import { eq, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { config } from '../config.js';
import { getSettings } from './settings.js';
import { checkQueue } from './checkQueue.js';
import { getLead } from './leads.js';
import type { Status } from '../../shared/constants.js';
import type { LeadDetail } from '../../shared/types.js';

/**
 * Sends LeadForge events to a Zapier "Catch Hook" URL.
 * LeadForge only runs on this Mac, so it always pushes out to Zapier; nothing online needs to reach in.
 *
 * Events:
 * - lead.added           a new lead's first website check finished (so the score is real)
 * - lead.stage_changed   a lead moved stage (by you, a logged call, Riley or Autopilot)
 * - call.finished        a Riley (Vapi) call ended and was logged
 * - test                 the "Send test" button in Settings
 */
export type ZapierEvent = 'lead.added' | 'lead.stage_changed' | 'call.finished' | 'test';

export interface SendResult {
  ok: boolean;
  status?: number;
  error?: string;
}

/** Only https URLs are allowed, so lead details never go out unencrypted. */
export function isValidWebhookUrl(url: string) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && Boolean(u.hostname);
  } catch {
    return false;
  }
}

/** Every lead field Zapier gets. `email` is always included (null when there isn't one) because outreach drafts use it. */
export function leadPayload(lead: LeadDetail) {
  return {
    id: lead.id,
    business_name: lead.name,
    phone: lead.phone,
    email: lead.email,
    website: lead.website,
    has_website: lead.hasWebsite,
    site_score: lead.siteScore,
    site_issues: lead.siteIssues.join('; '),
    score: lead.score,
    status: lead.status,
    niche: lead.niche,
    suburb: lead.suburb,
    region: lead.region,
    google_rating: lead.googleRating,
    review_count: lead.reviewCount,
    follow_up_date: lead.followUpDate,
    why_this_lead: lead.hermesReason,
    source: lead.source,
    link: `${config.publicUrl}/leads/${lead.id}`,
  };
}

export async function sendToZapier(event: ZapierEvent, data: Record<string, unknown>): Promise<SendResult> {
  const url = getSettings().zapierWebhookUrl;
  if (!url) return { ok: false, error: 'No Zapier webhook URL saved yet.' };
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, sent_at: new Date().toISOString(), ...data }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return { ok: false, status: res.status, error: `Zapier answered ${res.status}` };
    return { ok: true, status: res.status };
  } catch {
    return { ok: false, error: 'Could not reach Zapier. Check your internet connection.' };
  }
}

/** Fire and forget: a Zapier hiccup never breaks LeadForge. */
function fire(event: ZapierEvent, data: Record<string, unknown>) {
  void sendToZapier(event, data).then((r) => {
    if (!r.ok && r.error) console.warn(`Zapier (${event}): ${r.error}`);
  });
}

export function notifyStatusChanged(id: number, from: Status, to: Status) {
  const s = getSettings();
  if (!s.zapierWebhookUrl || !s.zapierEvents.statusChanged || from === to) return;
  const lead = getLead(id);
  if (lead) fire('lead.stage_changed', { previous_status: from, lead: leadPayload(lead) });
}

export function notifyCallFinished(id: number, call: Record<string, unknown>) {
  const s = getSettings();
  if (!s.zapierWebhookUrl || !s.zapierEvents.callFinished) return;
  const lead = getLead(id);
  if (lead) fire('call.finished', { call, lead: leadPayload(lead) });
}

/** After a website check: if it was the lead's first, it's a new lead with a real score. */
export function notifyIfNewLead(id: number) {
  const s = getSettings();
  if (!s.zapierWebhookUrl || !s.zapierEvents.leadAdded) return;
  const checks = db
    .select({ n: sql<number>`count(*)` })
    .from(schema.siteChecks)
    .where(eq(schema.siteChecks.businessId, id))
    .get();
  if ((checks?.n ?? 0) !== 1) return;
  const lead = getLead(id);
  // CSV imports can be thousands of rows, so they don't each send an event.
  if (!lead || lead.source === 'import' || lead.score < s.zapierMinScore) return;
  fire('lead.added', { lead: leadPayload(lead) });
}

checkQueue.onChecked.push(notifyIfNewLead);
