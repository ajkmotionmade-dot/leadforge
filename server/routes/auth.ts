import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import {
  changePassword,
  createUser,
  currentUser,
  endSession,
  requireUser,
  startSession,
  userCount,
  verifyLogin,
} from '../auth.js';
import { validate } from '../validate.js';
import { config } from '../config.js';

const credentials = z.object({
  username: z.string().trim().min(2, 'Username must be at least 2 characters').max(50),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
});

const loginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false });

export const authRouter = Router();

authRouter.get('/state', (req, res) => {
  res.json({ needsSetup: userCount() === 0, user: currentUser(req) });
});

authRouter.post('/setup', loginLimiter, async (req, res) => {
  const body = validate(credentials, req.body, res);
  if (!body) return;
  if (userCount() > 0) return res.status(409).json({ error: 'An account already exists. Please log in.' });
  // Online, nobody but you should be able to create the first account.
  if (config.online && !process.env.LEADFORGE_SETUP_CODE) return res.status(403).json({ error: 'Account setup is turned off on the online version.' });
  if (config.online && req.body?.setupCode !== process.env.LEADFORGE_SETUP_CODE) return res.status(403).json({ error: 'Wrong setup code.' });
  const user = await createUser(body.username, body.password);
  startSession(res, user.id);
  res.json({ user: { id: user.id, username: user.username } });
});

authRouter.post('/login', loginLimiter, async (req, res) => {
  const body = validate(z.object({ username: z.string().max(50), password: z.string().max(200) }), req.body, res);
  if (!body) return;
  const user = await verifyLogin(body.username.trim(), body.password);
  if (!user) return res.status(401).json({ error: 'Wrong username or password' });
  startSession(res, user.id);
  res.json({ user: { id: user.id, username: user.username } });
});

authRouter.post('/logout', (req, res) => {
  endSession(req, res);
  res.json({ ok: true });
});

authRouter.post('/password', requireUser, async (req, res) => {
  const body = validate(
    z.object({ current: z.string().max(200), next: credentials.shape.password }),
    req.body,
    res,
  );
  if (!body) return;
  const ok = await changePassword(req.user!.id, body.current, body.next);
  if (!ok) return res.status(400).json({ error: 'Current password is wrong' });
  res.json({ ok: true });
});
