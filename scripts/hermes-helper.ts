/**
 * LeadForge's helper on your Mac.
 *
 * The online LeadForge can't start Hermes (Hermes lives on this Mac). This helper asks the
 * online site every few seconds whether someone pressed "Find leads now". When they have, it
 * runs Hermes here, exactly as the Mac copy of LeadForge would, and reports back. Hermes sends
 * its leads to the online site itself, through the Hermes API.
 *
 * Start it by hand:   npm run helper
 * Start with the Mac: npm run helper:install   (stop that with npm run helper:uninstall)
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findHermes, hermesArgs, spawnRunner, type HuntOptions } from '../server/services/hermesCommand.js';

const DEFAULT_URL = 'https://leadforgehq.au';
const SITE = (process.env.LEADFORGE_URL ?? DEFAULT_URL).replace(/\/$/, '');
const TOKEN_FILE = process.env.LEADFORGE_HELPER_TOKEN_FILE ?? path.join(os.homedir(), 'leadforge', 'hermes-token.txt');
const WORK_DIR = path.join(os.homedir(), '.leadforge-helper'); // outside the project, like the Mac copy does
const POLL_MS = 5_000;
const PROGRESS_MS = 10_000;
const MAX_TIMEOUT_MS = 30 * 60_000;

const log = (...a: unknown[]) => console.log(new Date().toLocaleString('en-AU'), ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function token(): string {
  const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
  if (t.length < 32) throw new Error(`The Hermes key in ${TOKEN_FILE} looks wrong.`);
  return t;
}

async function call<T>(p: string, body: unknown = {}): Promise<{ status: number; data: T }> {
  const res = await fetch(`${SITE}/api/hermes/helper${p}`, {
    method: 'POST',
    headers: { 'X-Hub-Token': token(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

interface Job {
  id: string;
  region: string | null;
  niche: string | null;
  maxLeads: number;
  timeoutMs: number;
}

/** Only plain names and a small number go into the Hermes prompt, whatever the site sends. */
function cleanJob(raw: unknown): (HuntOptions & { id: string; timeoutMs: number }) | null {
  const j = raw as Partial<Job> | null;
  const name = (v: unknown) => (typeof v === 'string' && /^[\p{L}\p{N} &'’.,-]{1,60}$/u.test(v.trim()) ? v.trim() : null);
  if (!j || typeof j.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(j.id)) return null;
  const maxLeads = Number(j.maxLeads);
  if (!Number.isInteger(maxLeads) || maxLeads < 1 || maxLeads > 15) return null;
  if (j.region != null && !name(j.region)) return null;
  if (j.niche != null && !name(j.niche)) return null;
  const timeoutMs = Math.min(Math.max(Number(j.timeoutMs) || MAX_TIMEOUT_MS, 60_000), MAX_TIMEOUT_MS);
  return { id: j.id, region: name(j.region), niche: name(j.niche), maxLeads, timeoutMs };
}

async function runJob(job: HuntOptions & { id: string; timeoutMs: number }) {
  const bin = findHermes();
  const where = [job.niche, job.region].filter(Boolean).join(' in ') || 'any niche, any region';
  if (!bin) {
    log('Asked to search, but Hermes isn’t installed on this Mac.');
    await call(`/jobs/${job.id}/done`, { code: null, stdout: '', stderr: 'Hermes isn’t installed on the Mac running the helper (the `hermes` command wasn’t found).' }).catch(() => {});
    return;
  }
  log(`Searching for up to ${job.maxLeads} leads (${where})…`);
  const controller = new AbortController();
  let latest = { stdout: '', stderr: '' };

  // Keep the Mac awake while Hermes works.
  const awake = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
  awake.on('error', () => {});

  const reporter = setInterval(async () => {
    try {
      const r = await call<{ stop?: boolean }>(`/jobs/${job.id}/progress`, latest);
      if (r.status === 404 || r.data.stop) {
        if (!controller.signal.aborted) log('Stopped from LeadForge.');
        controller.abort();
      }
    } catch {
      // Internet hiccup: keep going, report again next time.
    }
  }, PROGRESS_MS);

  const result = await spawnRunner({
    bin,
    args: hermesArgs(job),
    opts: job,
    signal: controller.signal,
    timeoutMs: job.timeoutMs,
    cwd: WORK_DIR,
    onOutput: (stdout, stderr) => (latest = { stdout, stderr }),
  });
  clearInterval(reporter);
  awake.kill();

  // Tell the site, trying a few times in case the internet dropped.
  for (let i = 0; i < 6; i++) {
    try {
      const r = await call(`/jobs/${job.id}/done`, result);
      if (r.status < 500) break;
    } catch {
      // try again
    }
    await sleep(10_000);
  }
  log(`Search finished (${result.code === 0 ? 'ok' : controller.signal.aborted ? 'stopped' : `problem, code ${result.code}`}).`);
}

async function main() {
  fs.mkdirSync(WORK_DIR, { recursive: true });
  token(); // fail early with a clear message
  log(`LeadForge helper started. Watching ${SITE} for “Find leads now”.`);
  if (!findHermes()) log('Warning: Hermes isn’t installed on this Mac, so searches will fail until it is.');
  let quietErrors = 0;
  for (;;) {
    try {
      const r = await call<{ job?: unknown; error?: string }>('/poll');
      if (r.status === 401) {
        log('The online site rejected the Hermes key. Has it been changed in Settings? Retrying in a minute.');
        await sleep(60_000);
        continue;
      }
      if (r.status !== 200) throw new Error(r.data.error ?? `HTTP ${r.status}`);
      if (quietErrors) log('Connected again.');
      quietErrors = 0;
      const job = cleanJob(r.data.job);
      if (r.data.job && !job) log('Ignored a search request that didn’t look right.');
      if (job) await runJob(job);
    } catch (err) {
      if (quietErrors++ % 60 === 0) log(`Can’t reach LeadForge right now (${err instanceof Error ? err.message : err}). Will keep trying.`);
      await sleep(quietErrors > 3 ? 30_000 : POLL_MS);
      continue;
    }
    await sleep(POLL_MS);
  }
}

main().catch((err) => {
  log('Helper stopped:', err instanceof Error ? err.message : err);
  process.exit(1);
});
