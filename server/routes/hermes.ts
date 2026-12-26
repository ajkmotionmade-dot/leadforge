import { Router, type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { and, eq, gte } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { tokenMatches } from '../services/token.js';
import { getSettings, matchNiche, matchRegion } from '../services/settings.js';
import { addLeads, cleanEmail, cleanText, cleanUrl, listLeads, type LeadInput } from '../services/leads.js';
import { validate } from '../validate.js';
import { config } from '../config.js';

export const MAX_LEADS_PER_REQUEST = 50;

/** Empty strings and nulls count as "not given". */
const optional = <T extends z.ZodType>(s: T) =>
  z.preprocess((v) => (v === '' || v === null ? undefined : v), s.optional());

const numberish = (min: number, max: number, int = false) =>
  optional(
    z.preprocess(
      (v) => (typeof v === 'string' ? Number(v.replace(/[,\s]/g, '')) : v),
      int ? z.number().int().min(min).max(max) : z.number().min(min).max(max),
    ),
  );

export const hermesLeadSchema = z.object({
  business_name: z.string().trim().min(1, 'business_name is required').max(200),
  phone: optional(z.string().max(50)),
  email: optional(z.string().max(200)),
  website: optional(z.string().max(500)),
  address: optional(z.string().max(300)),
  suburb: optional(z.string().max(100)),
  location: z.string().trim().min(1, 'location is required').max(100),
  niche: optional(z.string().max(100)),
  rating: numberish(0, 5),
  review_count: numberish(0, 1_000_000, true),
  socials: optional(z.array(z.string().max(500)).max(20)),
  reason: optional(z.string().max(1000)),
});

const batchSchema = z.object({
  leads: z
    .array(z.unknown())
    .min(1, 'Send at least one lead')
    .max(MAX_LEADS_PER_REQUEST, `Max ${MAX_LEADS_PER_REQUEST} leads per request`),
});

export function requireToken(req: Request, res: Response, next: NextFunction) {
  if (!tokenMatches(req.get('x-hub-token'))) {
    return res.status(401).json({ error: 'Missing or wrong X-Hub-Token' });
  }
  next();
}

export const hermesRouter = Router();

hermesRouter.use(
  rateLimit({
    windowMs: 60_000,
    limit: config.isTest ? 10_000 : 60,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests — slow down a little' },
  }),
);
hermesRouter.use(requireToken);

hermesRouter.get('/status', (_req, res) => {
  const s = getSettings();
  res.json({ ok: true, regions: s.regions, niches: s.niches });
});

hermesRouter.post('/leads', (req, res) => {
  const body = validate(batchSchema, req.body, res);
  if (!body) return;

  const valid: LeadInput[] = [];
  const rejected: { name: string; reason: string }[] = [];

  body.leads.forEach((raw, i) => {
    const rawName = (raw as { business_name?: unknown })?.business_name;
    const label = typeof rawName === 'string' && rawName.trim() ? rawName.trim().slice(0, 200) : `Lead #${i + 1}`;
    const parsed = hermesLeadSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      rejected.push({ name: label, reason: `Invalid: ${issue.path.join('.') || 'lead'} — ${issue.message}` });
      return;
    }
    const lead = parsed.data;
    const region = matchRegion(lead.location);
    if (!region) {
      rejected.push({
        name: label,
        reason: `Unknown location "${lead.location}" (use ${getSettings().regions.join(', ')})`,
      });
      return;
    }
    valid.push({
      name: cleanText(lead.business_name, 200)!,
      region,
      niche: matchNiche(lead.niche),
      phone: cleanText(lead.phone, 50),
      email: cleanEmail(lead.email),
      website: cleanUrl(lead.website),
      address: cleanText(lead.address, 300),
      suburb: cleanText(lead.suburb, 100),
      googleRating: lead.rating ?? null,
      reviewCount: lead.review_count ?? null,
      socials: (lead.socials ?? []).map(cleanUrl).filter((u): u is string => Boolean(u)),
      hermesReason: cleanText(lead.reason, 1000),
    });
  });

  const { added, skipped } = addLeads(valid, 'hermes');
  const skippedDetails = [...rejected, ...skipped];
  const reply = {
    added: added.length,
    skipped: skippedDetails.length,
    added_names: added.map((b) => b.name),
    skipped_details: skippedDetails,
  };

  db.insert(schema.hermesRuns)
    .values({
      added: reply.added,
      skipped: reply.skipped,
      details: { added_names: reply.added_names, skipped_details: reply.skipped_details, received: body.leads.length },
    })
    .run();

  res.json(reply);
});

hermesRouter.get('/top', (req, res) => {
  const limit = Math.min(50, Math.max(1, Number.parseInt(String(req.query.limit ?? '5'), 10) || 5));
  const top = listLeads()
    .filter((l) => l.status === 'New')
    .slice(0, limit)
    .map((l) => ({
      id: l.id,
      business_name: l.name,
      score: l.score,
      niche: l.niche,
      location: l.region,
      phone: l.phone,
      website: l.website,
      site_score: l.siteScore,
      site_issues: l.siteIssues,
      reason: l.hermesReason,
    }));
  res.json(top);
});

hermesRouter.get('/recent', (req, res) => {
  const days = Math.min(365, Math.max(1, Number.parseInt(String(req.query.days ?? '14'), 10) || 14));
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  const rows = db
    .select({
      business_name: schema.businesses.name,
      suburb: schema.businesses.suburb,
      niche: schema.businesses.niche,
      location: schema.businesses.region,
      added_at: schema.businesses.createdAt,
    })
    .from(schema.businesses)
    .where(and(eq(schema.businesses.source, 'hermes'), gte(schema.businesses.createdAt, since)))
    .all();
  res.json(rows);
});
