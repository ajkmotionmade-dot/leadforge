import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../validate.js';
import { findHermes, hunter, HuntError, MAX_LEADS_PER_HUNT } from '../services/hunt.js';
import { macHelper } from '../services/macHelper.js';
import { getSettings, matchRegion } from '../services/settings.js';

export const huntRouter = Router();

huntRouter.get('/', (_req, res) => {
  const remote = hunter.usesMacHelper();
  res.json({
    available: remote || findHermes() !== null,
    running: hunter.isRunning(),
    hunts: hunter.list(10),
    helper: remote ? macHelper.status() : null,
  });
});

huntRouter.post('/', (req, res) => {
  const body = validate(
    z.object({
      region: z.string().trim().max(50).nullish(),
      niche: z.string().trim().max(50).nullish(),
      maxLeads: z.number().int().min(1).max(MAX_LEADS_PER_HUNT).default(10),
    }),
    req.body,
    res,
  );
  if (!body) return;

  // Only names from Settings go into the prompt — nothing free-form.
  const region = body.region ? matchRegion(body.region) : null;
  if (body.region && !region) return res.status(400).json({ error: `Unknown region “${body.region}”` });
  const niche = body.niche ? (getSettings().niches.find((n) => n.toLowerCase() === body.niche!.toLowerCase()) ?? null) : null;
  if (body.niche && !niche) return res.status(400).json({ error: `Unknown niche “${body.niche}”` });

  try {
    const hunt = hunter.start({ region, niche, maxLeads: body.maxLeads });
    res.status(202).json(hunt);
  } catch (err) {
    if (err instanceof HuntError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

huntRouter.post('/cancel', (_req, res) => {
  res.json({ stopped: hunter.cancel() });
});
