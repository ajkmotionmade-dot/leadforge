import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { eq, lt, sql } from 'drizzle-orm';
import type { Request, Response, NextFunction } from 'express';
import { db, schema } from './db/index.js';
import { config } from './config.js';

export const SESSION_COOKIE = 'lf_session';
let dummyHash: string | undefined;
const SESSION_DAYS = 30;

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export function userCount(): number {
  return db.select({ n: sql<number>`count(*)` }).from(schema.users).get()?.n ?? 0;
}

export async function createUser(username: string, password: string) {
  const passwordHash = await bcrypt.hash(password, 12);
  return db.insert(schema.users).values({ username, passwordHash }).returning().get();
}

export async function verifyLogin(username: string, password: string) {
  const user = db
    .select()
    .from(schema.users)
    .where(sql`lower(${schema.users.username}) = lower(${username})`)
    .get();
  // Always run bcrypt so timing doesn't reveal whether the username exists.
  dummyHash ??= bcrypt.hashSync('not-a-real-password', 12);
  const hash = user?.passwordHash ?? dummyHash;
  const ok = await bcrypt.compare(password, hash);
  return ok && user ? user : null;
}

export async function changePassword(userId: number, current: string, next: string) {
  const user = db.select().from(schema.users).where(eq(schema.users.id, userId)).get();
  if (!user || !(await bcrypt.compare(current, user.passwordHash))) return false;
  const passwordHash = await bcrypt.hash(next, 12);
  db.update(schema.users).set({ passwordHash }).where(eq(schema.users.id, userId)).run();
  return true;
}

export function startSession(res: Response, userId: number) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + SESSION_DAYS * 86400_000;
  db.delete(schema.sessions).where(lt(schema.sessions.expiresAt, Date.now())).run();
  db.insert(schema.sessions).values({ id: sha256(token), userId, expiresAt }).run();
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.secureCookies, // https online; plain http on your Mac
    path: '/',
    maxAge: SESSION_DAYS * 86400_000,
  });
}

export function endSession(req: Request, res: Response) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (typeof token === 'string') db.delete(schema.sessions).where(eq(schema.sessions.id, sha256(token))).run();
  res.clearCookie(SESSION_COOKIE, { path: '/' });
}

export function currentUser(req: Request) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (typeof token !== 'string' || !token) return null;
  const row = db
    .select({ id: schema.users.id, username: schema.users.username, expiresAt: schema.sessions.expiresAt })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(eq(schema.sessions.id, sha256(token)))
    .get();
  if (!row || row.expiresAt < Date.now()) return null;
  return { id: row.id, username: row.username };
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: { id: number; username: string };
    }
  }
}

/** Login required for every app API route. */
export function requireUser(req: Request, res: Response, next: NextFunction) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: 'Please log in' });
  req.user = user;
  next();
}

/**
 * Blocks cross-site form posts: every state-changing request from the app sends
 * this header, and a browser won't let another site add it without a CORS preflight
 * (which we never allow).
 */
export function requireAppHeader(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  if (req.get('x-leadforge') !== '1') return res.status(403).json({ error: 'Missing app header' });
  next();
}
