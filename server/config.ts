import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const port = Number(process.env.PORT ?? 4000);
/** Set when LeadForge runs online (Railway gives the domain), so links and cookies use the real address. */
const publicUrl = (
  process.env.LEADFORGE_PUBLIC_URL ??
  (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${port}`)
).replace(/\/$/, '');
const online = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.LEADFORGE_ONLINE === '1');

export const config = {
  /** On your Mac it only listens to this computer; online it must accept outside connections. */
  host: process.env.HOST ?? (online ? '0.0.0.0' : '127.0.0.1'),
  port,
  publicUrl,
  /** True on Railway: behind an HTTPS proxy, and Hermes isn't installed here. */
  online,
  secureCookies: publicUrl.startsWith('https://'),
  /** First start online: copy the database and Hermes token from here if the disk is still empty. */
  seedDir: process.env.LEADFORGE_SEED_DIR ?? null,
  isProd: process.env.NODE_ENV === 'production',
  isTest: process.env.LEADFORGE_TEST === '1',
  dbPath: process.env.LEADFORGE_DB ?? path.join(ROOT, 'data', 'leadforge.db'),
  dataDir: process.env.LEADFORGE_DATA_DIR ?? path.join(ROOT, 'data'),
  tokenPath: process.env.LEADFORGE_TOKEN_FILE ?? path.join(ROOT, 'hermes-token.txt'),
  /** Only changed for local testing, so a fake server can stand in for OpenAI. */
  openaiUrl: process.env.LEADFORGE_OPENAI_URL ?? 'https://api.openai.com/v1',
  migrationsDir: path.join(ROOT, 'drizzle'),
  webRoot: path.join(ROOT, 'web'),
  distDir: path.join(ROOT, 'dist'),
};
