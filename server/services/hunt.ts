import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { config } from '../config.js';
import { findHermes, hermesArgs, spawnRunner, type HuntOptions, type HuntRunner, type RunResult } from './hermesCommand.js';
import { macHelper } from './macHelper.js';

export { buildPrompt, findHermes, hermesArgs, spawnRunner } from './hermesCommand.js';
export type { HuntOptions, HuntRunner, RunResult } from './hermesCommand.js';

/**
 * "Find now": LeadForge starts Hermes in one-shot mode with the lead-hunter skill.
 * Hermes then sends its leads in through the normal Hermes API, so they arrive exactly
 * like a run AJ started from chat. Only one hunt runs at a time.
 */

export const MAX_LEADS_PER_HUNT = 15; // the skill's own limit
export const HUNT_TIMEOUT_MS = 25 * 60_000;

export type Hunt = typeof schema.hunts.$inferSelect;

export class HuntError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

// ---------- The hunt manager ----------

/** Leads Hermes added between two moments (counts every batch it sent during the hunt). */
function addedBetween(from: string, to?: string | null): number {
  const conds = [gte(schema.hermesRuns.receivedAt, from)];
  if (to) conds.push(lte(schema.hermesRuns.receivedAt, to));
  const row = db
    .select({ n: sql<number>`coalesce(sum(${schema.hermesRuns.added}), 0)` })
    .from(schema.hermesRuns)
    .where(and(...conds))
    .get();
  return row?.n ?? 0;
}

const lastLines = (s: string, max: number) => {
  const t = s.trim();
  return t.length > max ? '…' + t.slice(-max) : t;
};

class HuntManager {
  /** On your Mac LeadForge starts Hermes itself; online, the helper on your Mac does it. */
  runner: HuntRunner = config.online ? macHelper.runner : spawnRunner;
  timeoutMs = HUNT_TIMEOUT_MS;
  private current: { id: number; controller: AbortController; promise: Promise<void> } | null = null;

  /** Anything left "running" from before a restart can't still be running. */
  recover() {
    db.update(schema.hunts)
      .set({ status: 'failed', finishedAt: new Date().toISOString(), error: 'LeadForge was restarted while Hermes was searching.' })
      .where(eq(schema.hunts.status, 'running'))
      .run();
  }

  isRunning() {
    return this.current !== null;
  }

  /** Online: searches need the helper on your Mac. */
  usesMacHelper() {
    return this.runner === macHelper.runner;
  }

  start(opts: HuntOptions): Hunt {
    if (this.current) throw new HuntError('Hermes is already searching. Wait for it to finish or stop it first.', 409);
    const remote = this.runner === macHelper.runner;
    const bin = remote ? 'hermes (on your Mac)' : findHermes();
    if (!bin) throw new HuntError('Couldn’t find Hermes on this Mac. Check it is installed (the `hermes` command works in Terminal).', 503);

    const hunt = db
      .insert(schema.hunts)
      .values({ region: opts.region ?? null, niche: opts.niche ?? null, maxLeads: opts.maxLeads })
      .returning()
      .get();
    const controller = new AbortController();
    const promise = this.run(hunt, bin, opts, controller).finally(() => {
      this.current = null;
    });
    this.current = { id: hunt.id, controller, promise };
    return hunt;
  }

  private async run(hunt: Hunt, bin: string, opts: HuntOptions, controller: AbortController) {
    let result: RunResult;
    try {
      result = await this.runner({ bin, args: hermesArgs(opts), opts, signal: controller.signal, timeoutMs: this.timeoutMs });
    } catch (err) {
      result = { code: null, stdout: '', stderr: err instanceof Error ? err.message : String(err) };
    }
    const finishedAt = new Date().toISOString();
    const cancelled = controller.signal.aborted;
    const ok = !cancelled && result.code === 0;
    db.update(schema.hunts)
      .set({
        status: cancelled ? 'cancelled' : ok ? 'done' : 'failed',
        finishedAt,
        added: addedBetween(hunt.startedAt, finishedAt),
        summary: result.stdout.trim() ? lastLines(result.stdout, 4000) : null,
        error: ok || cancelled ? null : lastLines(result.stderr || `Hermes stopped with code ${result.code}.`, 1500),
      })
      .where(eq(schema.hunts.id, hunt.id))
      .run();
  }

  cancel(): boolean {
    if (!this.current) return false;
    this.current.controller.abort();
    return true;
  }

  /** For tests: wait for the current hunt to finish. */
  async idle() {
    await this.current?.promise;
  }

  /** Latest hunts, with a live "added so far" count for one that's still running. */
  list(limit = 10): Hunt[] {
    return db
      .select()
      .from(schema.hunts)
      .orderBy(desc(schema.hunts.id))
      .limit(limit)
      .all()
      .map((h) => (h.status === 'running' ? { ...h, added: addedBetween(h.startedAt) } : h));
  }
}

export const hunter = new HuntManager();
