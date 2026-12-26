import path from 'node:path';
import { eq } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { config } from '../config.js';
import { checkWebsite } from '../checker/check.js';
import { getSettings } from './settings.js';

type Runner = (businessId: number) => Promise<void>;

/** Runs a website check for one business and saves the result. */
export async function runCheck(businessId: number) {
  const business = db.select().from(schema.businesses).where(eq(schema.businesses.id, businessId)).get();
  if (!business) return;
  const result = await checkWebsite(business.website, {
    pagespeedKey: getSettings().pagespeedKey || undefined,
    screenshotFile: business.website ? path.join(config.dataDir, 'screenshots', `${businessId}.png`) : undefined,
  });
  // The business may have been deleted while we were checking.
  const still = db.select({ id: schema.businesses.id }).from(schema.businesses).where(eq(schema.businesses.id, businessId)).get();
  if (!still) return;
  db.insert(schema.siteChecks)
    .values({
      businessId,
      score: result.score,
      hasWebsite: result.hasWebsite,
      issues: result.issues,
      loadMs: result.loadMs,
      isHttps: result.isHttps,
      isMobileFriendly: result.isMobileFriendly,
      copyrightYear: result.copyrightYear,
      pagespeedMobile: result.pagespeedMobile,
      screenshotPath: result.screenshotPath ? path.relative(config.dataDir, result.screenshotPath) : null,
    })
    .run();
}

/** Background queue: checks one or two websites at a time. */
class CheckQueue {
  private waiting: number[] = [];
  private running = new Set<number>();
  private idleResolvers: (() => void)[] = [];
  concurrency = 2;
  runner: Runner = runCheck;
  /** Called after each check finishes (used to tell Zapier about new leads). */
  onChecked: ((businessId: number) => void)[] = [];

  enqueue(...ids: number[]) {
    for (const id of ids) {
      if (!this.running.has(id) && !this.waiting.includes(id)) this.waiting.push(id);
    }
    this.pump();
  }

  has(id: number) {
    return this.running.has(id) || this.waiting.includes(id);
  }

  get size() {
    return this.waiting.length + this.running.size;
  }

  /** Resolves once nothing is queued or running (used by tests). */
  idle(): Promise<void> {
    if (this.size === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleResolvers.push(resolve));
  }

  private pump() {
    while (this.running.size < this.concurrency && this.waiting.length) {
      const id = this.waiting.shift()!;
      this.running.add(id);
      this.runner(id)
        .then(() => {
          for (const fn of this.onChecked) {
            try {
              fn(id);
            } catch (err) {
              console.error('After-check hook failed:', err);
            }
          }
        })
        .catch((err) => console.error(`Website check failed for lead ${id}:`, err))
        .finally(() => {
          this.running.delete(id);
          this.pump();
          if (this.size === 0) this.idleResolvers.splice(0).forEach((r) => r());
        });
    }
  }
}

export const checkQueue = new CheckQueue();
