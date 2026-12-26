import crypto from 'node:crypto';
import type { HuntOptions, HuntRunner, RunResult } from './hermesCommand.js';

/**
 * Online, LeadForge can't start Hermes itself (Hermes lives on AJ's Mac). So a "Find leads now"
 * search waits here until the small helper on the Mac (scripts/hermes-helper.ts) asks for work,
 * runs Hermes there, and reports back. Hermes sends its leads through the normal Hermes API.
 */

/** How long a search waits for the Mac to be switched on before giving up. */
export const WAIT_FOR_MAC_MS = 12 * 3600_000;
/** The helper checks in every few seconds; this long without a word means it has gone. */
const HELPER_SILENT_MS = 3 * 60_000;
/** The helper asks for work every 5 seconds; this counts as "connected". */
const CONNECTED_MS = 45_000;
const OUTPUT_CAP = 64_000;

interface Job {
  id: string;
  opts: HuntOptions;
  timeoutMs: number;
  createdAt: number;
  claimedAt: number | null;
  lastSeen: number;
  stdout: string;
  stderr: string;
  stopRequested: boolean;
  finish: (r: RunResult) => void;
}

export interface HelperJob {
  id: string;
  region: string | null;
  niche: string | null;
  maxLeads: number;
  timeoutMs: number;
}

class MacHelper {
  private lastPoll = 0;
  private job: Job | null = null;
  /** For tests. */
  now = () => Date.now();

  status() {
    return {
      connected: this.lastPoll > 0 && this.now() - this.lastPoll < CONNECTED_MS,
      lastSeenAt: this.lastPoll ? new Date(this.lastPoll).toISOString() : null,
      waiting: Boolean(this.job && !this.job.claimedAt),
    };
  }

  /** Used by the hunt manager instead of starting Hermes here. */
  runner: HuntRunner = ({ opts, signal, timeoutMs }) =>
    new Promise<RunResult>((resolve) => {
      const job: Job = {
        id: crypto.randomUUID(),
        opts: { region: opts.region ?? null, niche: opts.niche ?? null, maxLeads: opts.maxLeads },
        timeoutMs,
        createdAt: this.now(),
        claimedAt: null,
        lastSeen: this.now(),
        stdout: '',
        stderr: '',
        stopRequested: false,
        finish: () => {},
      };
      let settled = false;
      const watch = setInterval(() => this.check(job), 15_000);
      watch.unref();
      job.finish = (r) => {
        if (settled) return;
        settled = true;
        clearInterval(watch);
        if (this.job === job) this.job = null;
        resolve(r);
      };
      signal.addEventListener(
        'abort',
        () => {
          job.stopRequested = true;
          if (!job.claimedAt) return job.finish({ code: null, stdout: '', stderr: 'Stopped before your Mac started it.' });
          // The helper stops Hermes the next time it checks in; don't wait for ever if it never does.
          setTimeout(() => job.finish({ code: null, stdout: job.stdout, stderr: job.stderr }), 30_000).unref();
        },
        { once: true },
      );
      this.job = job;
    });

  private check(job: Job) {
    const now = this.now();
    if (!job.claimedAt && now - job.createdAt > WAIT_FOR_MAC_MS)
      job.finish({
        code: null,
        stdout: '',
        stderr: 'Your Mac didn’t pick up this search within 12 hours. Check your Mac is on and the LeadForge helper is running.',
      });
    else if (job.claimedAt && now - job.lastSeen > HELPER_SILENT_MS)
      job.finish({
        code: null,
        stdout: job.stdout,
        stderr: `${job.stderr}\nYour Mac stopped answering during the search (it may have gone to sleep or lost its internet).`.trim(),
      });
    else if (job.claimedAt && now - job.claimedAt > job.timeoutMs + 2 * 60_000)
      job.finish({ code: null, stdout: job.stdout, stderr: `${job.stderr}\nThe search took too long and was stopped.`.trim() });
  }

  /** The helper asks for work. Hands over a waiting search, once. */
  poll(): HelperJob | null {
    this.lastPoll = this.now();
    const job = this.job;
    if (!job || job.claimedAt || job.stopRequested) return null;
    job.claimedAt = job.lastSeen = this.now();
    return { id: job.id, region: job.opts.region ?? null, niche: job.opts.niche ?? null, maxLeads: job.opts.maxLeads, timeoutMs: job.timeoutMs };
  }

  /** The helper reports what Hermes has printed so far. Returns null if the search no longer exists. */
  progress(id: string, stdout: string, stderr: string): { stop: boolean } | null {
    this.lastPoll = this.now();
    const job = this.job;
    if (!job || job.id !== id) return null;
    job.lastSeen = this.now();
    job.stdout = stdout.slice(-OUTPUT_CAP);
    job.stderr = stderr.slice(-OUTPUT_CAP);
    return { stop: job.stopRequested };
  }

  /** Hermes has finished on the Mac. */
  done(id: string, r: RunResult): boolean {
    this.lastPoll = this.now();
    const job = this.job;
    if (!job || job.id !== id) return false;
    job.finish({ code: r.code, stdout: r.stdout.slice(-OUTPUT_CAP), stderr: r.stderr.slice(-OUTPUT_CAP) });
    return true;
  }

  /** For tests. */
  reset() {
    this.job?.finish({ code: null, stdout: '', stderr: 'reset' });
    this.job = null;
    this.lastPoll = 0;
  }
}

export const macHelper = new MacHelper();
