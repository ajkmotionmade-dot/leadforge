import { Router } from 'express';
import { z } from 'zod';
import { desc, eq, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { validate } from '../validate.js';
import { ensureToken, rotateToken } from '../services/token.js';
import { getSettings, publicSettings, saveSettings } from '../services/settings.js';
import { runAutopilot } from '../services/autopilot.js';
import { isValidWebhookUrl, sendToZapier } from '../services/zapier.js';
import { listVapiOptions, VapiError } from '../services/vapi.js';
import os from 'node:os';
import { config } from '../config.js';
import { DEFAULT_HIGH_VALUE_NICHES, DEFAULT_NICHES, DEFAULT_REGIONS, DEFAULT_WEIGHTS } from '../../shared/constants.js';

// ---------- Hermes page ----------

export const hermesAdminRouter = Router();

hermesAdminRouter.get('/', (_req, res) => {
  const runs = db.select().from(schema.hermesRuns).orderBy(desc(schema.hermesRuns.id)).limit(25).all();
  const totals = db
    .select({ runs: sql<number>`count(*)`, added: sql<number>`coalesce(sum(${schema.hermesRuns.added}), 0)` })
    .from(schema.hermesRuns)
    .get();
  const token = ensureToken();
  res.json({
    tokenHint: `••••${token.slice(-4)}`,
    // Shown in the API instructions, e.g. ~/leadforge/hermes-token.txt
    tokenPath: config.tokenPath.replace(os.homedir(), '~'),
    apiBase: config.publicUrl,
    totalRuns: totals?.runs ?? 0,
    totalAdded: totals?.added ?? 0,
    lastRun: runs[0] ?? null,
    runs,
  });
});

/** Only sent when AJ clicks "show" or "copy" on the Hermes page. */
hermesAdminRouter.get('/token', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ token: ensureToken() });
});

hermesAdminRouter.post('/token/rotate', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ token: rotateToken() });
});

// ---------- Settings ----------

export const settingsRouter = Router();

const nameList = (what: string) =>
  z
    .array(z.string().trim().min(1).max(50))
    .min(1, `Keep at least one ${what}`)
    .max(30)
    .transform((list) => list.filter((v, i) => list.findIndex((w) => w.toLowerCase() === v.toLowerCase()) === i));

const weightsSchema = z.object(
  Object.fromEntries(Object.keys(DEFAULT_WEIGHTS).map((k) => [k, z.number().int().min(0).max(100)])) as Record<
    keyof typeof DEFAULT_WEIGHTS,
    z.ZodNumber
  >,
);

settingsRouter.get('/', (_req, res) => res.json(publicSettings()));

settingsRouter.put('/', (req, res) => {
  const body = validate(
    z.object({
      regions: nameList('region').optional(),
      niches: nameList('niche').optional(),
      highValueNiches: z.array(z.string().max(50)).max(30).optional(),
      weights: weightsSchema.optional(),
      senderName: z.string().trim().min(1).max(50).optional(),
      openaiModel: z.string().trim().min(1).max(80).regex(/^[\w.:-]+$/, 'Model names are letters, numbers, dots and dashes').optional(),
      autopilot: z
        .object({
          enabled: z.boolean(),
          days: z.object({ New: z.number().int().min(0, 'Use 0 or more days').max(90, 'Use 90 days or fewer'), Contacted: z.number().int().min(0, 'Use 0 or more days').max(90, 'Use 90 days or fewer'), Interested: z.number().int().min(0, 'Use 0 or more days').max(90, 'Use 90 days or fewer'), 'Proposal Sent': z.number().int().min(0, 'Use 0 or more days').max(90, 'Use 90 days or fewer') }),
          closeAfterDays: z.number().int().min(0).max(365, 'Use 365 days or fewer'),
        })
        .optional(),
      team: z
        .array(z.string().trim().min(1, 'Names can’t be empty').max(30, 'Keep names under 30 letters'))
        .length(2, 'LeadForge is set up for two people')
        .refine((t) => t[0].toLowerCase() !== t[1].toLowerCase(), 'Use two different names')
        .optional(),
      goals: z
        .object({
          leadsPerWeek: z.number().int().min(0).max(1000, 'Use 1000 or fewer'),
          contactsPerWeek: z.number().int().min(0).max(1000, 'Use 1000 or fewer'),
          winsPerMonth: z.number().int().min(0).max(100, 'Use 100 or fewer'),
        })
        .optional(),
    }),
    req.body,
    res,
  );
  if (!body) return;
  // "Other" is where unknown niches go, so it always exists.
  if (body.niches && !body.niches.some((n) => n.toLowerCase() === 'other')) body.niches.push('Other');
  if (body.highValueNiches) {
    const niches = (body.niches ?? publicSettings().niches).map((n) => n.toLowerCase());
    body.highValueNiches = body.highValueNiches.filter((n) => niches.includes(n.toLowerCase()));
  }
  const wasOn = getSettings().autopilot.enabled;
  // Renaming someone moves their leads and tasks to the new name.
  if (body.team) {
    const before = getSettings().team;
    db.transaction((tx) => {
      before.forEach((old, i) => {
        const next = body.team![i];
        if (old === next) return;
        tx.update(schema.businesses).set({ assignedTo: next }).where(eq(schema.businesses.assignedTo, old)).run();
        tx.update(schema.tasks).set({ assignee: next }).where(eq(schema.tasks.assignee, old)).run();
      });
    });
  }
  saveSettings(body);
  // Turning Autopilot on (again) books dates for open leads that have none, and tidies quiet ones.
  if (body.autopilot?.enabled && !wasOn) saveSettings({ autopilotBackfilled: false });
  if (body.autopilot) runAutopilot();
  res.json(publicSettings());
});

settingsRouter.post('/reset-scoring', (_req, res) => {
  saveSettings({ weights: DEFAULT_WEIGHTS, highValueNiches: DEFAULT_HIGH_VALUE_NICHES });
  res.json(publicSettings());
});

settingsRouter.post('/reset-lists', (_req, res) => {
  saveSettings({ regions: DEFAULT_REGIONS, niches: DEFAULT_NICHES });
  res.json(publicSettings());
});

/** API keys are write-only: they can be set or cleared, never read back. */
settingsRouter.put('/keys', (req, res) => {
  const body = validate(
    z.object({
      openaiKey: z.string().trim().max(300).optional(),
      pagespeedKey: z.string().trim().max(300).optional(),
      zapierWebhookUrl: z
        .string()
        .trim()
        .max(500)
        .refine((v) => v === '' || isValidWebhookUrl(v), 'Paste the full https:// webhook URL from Zapier')
        .optional(),
      vapiApiKey: z.string().trim().max(300).optional(),
    }),
    req.body,
    res,
  );
  if (!body) return;
  saveSettings(body);
  res.json(publicSettings());
});

/** Zapier and Vapi choices that aren't secret. */
settingsRouter.put('/integrations', (req, res) => {
  const body = validate(
    z.object({
      zapierEvents: z.object({ leadAdded: z.boolean(), statusChanged: z.boolean(), callFinished: z.boolean() }).optional(),
      zapierMinScore: z.number().int().min(0).max(100).optional(),
      vapiAssistantId: z.string().trim().max(100).regex(/^[\w-]*$/, 'That doesn’t look like a Vapi id').optional(),
      vapiPhoneNumberId: z.string().trim().max(100).regex(/^[\w-]*$/, 'That doesn’t look like a Vapi id').optional(),
    }),
    req.body,
    res,
  );
  if (!body) return;
  saveSettings(body);
  res.json(publicSettings());
});

settingsRouter.post('/zapier/test', async (_req, res) => {
  const result = await sendToZapier('test', {
    message: 'Test from LeadForge. If you can see this in Zapier, the connection works.',
    lead: {
      id: 0,
      business_name: 'Test Plumbing Co',
      phone: '07 3000 0000',
      email: 'test@example.com',
      website: 'https://example.com',
      has_website: true,
      site_score: 42,
      site_issues: 'Not mobile-friendly; Slow to load',
      score: 75,
      status: 'New',
      niche: 'Construction',
      suburb: 'Southport',
      region: 'Gold Coast',
      google_rating: 4.6,
      review_count: 38,
      follow_up_date: null,
      why_this_lead: 'Test lead',
      source: 'manual',
      link: `${config.publicUrl}/leads`,
    },
  });
  if (!result.ok) return res.status(502).json({ error: result.error ?? 'Zapier did not accept the test' });
  res.json({ ok: true });
});

settingsRouter.get('/vapi/options', async (_req, res) => {
  try {
    res.json(await listVapiOptions());
  } catch (err) {
    if (err instanceof VapiError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});
