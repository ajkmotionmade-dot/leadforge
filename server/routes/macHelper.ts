import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { validate } from '../validate.js';
import { config } from '../config.js';
import { macHelper } from '../services/macHelper.js';
import { requireToken } from './hermes.js';

/**
 * The helper on AJ's Mac talks to these, with the same token Hermes uses.
 * It asks for a waiting "Find leads now" search, reports progress, and says when Hermes is done.
 */
export const macHelperRouter = Router();

macHelperRouter.use(
  rateLimit({
    windowMs: 60_000,
    limit: config.isTest ? 10_000 : 120,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests — slow down a little' },
  }),
);
macHelperRouter.use(requireToken);

macHelperRouter.post('/poll', (_req, res) => {
  res.json({ job: macHelper.poll() });
});

const output = z.string().max(200_000).default('');

macHelperRouter.post('/jobs/:id/progress', (req, res) => {
  const body = validate(z.object({ stdout: output, stderr: output }), req.body ?? {}, res);
  if (!body) return;
  const r = macHelper.progress(String(req.params.id), body.stdout, body.stderr);
  if (!r) return res.status(404).json({ error: 'That search has ended', stop: true });
  res.json(r);
});

macHelperRouter.post('/jobs/:id/done', (req, res) => {
  const body = validate(z.object({ code: z.number().int().nullable(), stdout: output, stderr: output }), req.body ?? {}, res);
  if (!body) return;
  if (!macHelper.done(String(req.params.id), body)) return res.status(404).json({ error: 'That search has ended' });
  res.json({ ok: true });
});
