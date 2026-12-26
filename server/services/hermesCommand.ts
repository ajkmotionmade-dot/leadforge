import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config.js';

/**
 * How Hermes is started for a "Find leads now" search. No database here, so the
 * helper on your Mac (scripts/hermes-helper.ts) can use exactly the same command.
 */

/** Only what the lead-hunter skill needs: web search, curl in a terminal, and skills. */
const TOOLSETS = 'web,terminal,skills,todo';

export interface HuntOptions {
  region?: string | null;
  niche?: string | null;
  maxLeads: number;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs the Hermes command. Swapped out in tests. */
export type HuntRunner = (cmd: {
  bin: string;
  args: string[];
  opts: HuntOptions;
  signal: AbortSignal;
  timeoutMs: number;
  cwd?: string;
  /** Called as Hermes prints, with everything so far (trimmed to the last 64k). */
  onOutput?: (stdout: string, stderr: string) => void;
}) => Promise<RunResult>;

// ---------- Finding the hermes command ----------


const isExecutable = (p: string) => {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

/** Where Hermes usually lives. `npm run dev` from a GUI app may not have ~/.local/bin on PATH. */
export function findHermes(): string | null {
  const override = process.env.LEADFORGE_HERMES_BIN;
  if (override) return isExecutable(override) ? override : null;
  if (config.isTest) return null;
  const dirs = [
    ...(process.env.PATH ?? '').split(path.delimiter),
    path.join(os.homedir(), '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ].filter(Boolean);
  for (const dir of dirs) {
    const p = path.join(dir, 'hermes');
    if (isExecutable(p)) return p;
  }
  return null;
}

export function buildPrompt(opts: HuntOptions): string {
  const where = opts.region ? ` in ${opts.region}` : '';
  const what = opts.niche ? ` in the ${opts.niche} niche` : '';
  const rotate = !opts.region || !opts.niche ? ' Pick whatever the skill says to rotate to for anything not named here.' : '';
  return (
    `Use the lead-hunter skill now. Find up to ${opts.maxLeads} new website leads${where}${what} and send them to LeadForge.` +
    rotate +
    ' This is an unattended run started from LeadForge’s “Find now” button: do not ask questions, just do the job.' +
    ' When finished, reply in 2–4 short plain sentences: how many were added or skipped, and the best one or two to call first.'
  );
}

export function hermesArgs(opts: HuntOptions): string[] {
  return ['-z', buildPrompt(opts), '--skills', 'lead-hunter', '-t', TOOLSETS];
}

// ---------- Default runner: spawn the process ----------

const CAP = 64_000;

export const spawnRunner: HuntRunner = ({ bin, args, signal, timeoutMs, cwd, onOutput }) =>
  new Promise((resolve) => {
    const dir = cwd ?? config.dataDir;
    fs.mkdirSync(dir, { recursive: true });
    const env = { ...process.env, PATH: [process.env.PATH, path.join(os.homedir(), '.local', 'bin')].filter(Boolean).join(path.delimiter) };
    const child = spawn(bin, args, {
      // Run outside the project, so Hermes doesn't pick up the app's own developer notes.
      cwd: dir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true, // own process group, so stopping it also stops anything it started
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (b: Buffer) => {
      stdout = (stdout + b.toString()).slice(-CAP);
      onOutput?.(stdout, stderr);
    });
    child.stderr.on('data', (b: Buffer) => {
      stderr = (stderr + b.toString()).slice(-CAP);
      onOutput?.(stdout, stderr);
    });

    let killTimer: NodeJS.Timeout | undefined;
    const stop = () => {
      const kill = (sig: NodeJS.Signals) => {
        try {
          process.kill(-child.pid!, sig);
        } catch {
          child.kill(sig);
        }
      };
      kill('SIGTERM');
      killTimer = setTimeout(() => kill('SIGKILL'), 5000);
      killTimer.unref();
    };
    const timer = setTimeout(() => {
      stderr += `\nStopped after ${Math.round(timeoutMs / 60_000)} minutes.`;
      stop();
    }, timeoutMs);
    timer.unref();
    signal.addEventListener('abort', stop, { once: true });

    const done = (code: number | null, extra = '') => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      signal.removeEventListener('abort', stop);
      resolve({ code, stdout, stderr: stderr + extra });
    };
    child.on('error', (err) => done(null, `\n${err.message}`));
    child.on('close', (code) => done(code));
  });

