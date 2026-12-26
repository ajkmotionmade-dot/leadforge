import crypto from 'node:crypto';
import fs from 'node:fs';
import { config } from '../config.js';

let token: string | null = null;

function writeToken(value: string) {
  fs.writeFileSync(config.tokenPath, value + '\n', { mode: 0o600 });
  fs.chmodSync(config.tokenPath, 0o600);
  token = value;
}

/** Load the Hermes token from hermes-token.txt, creating it on first start. */
export function ensureToken(): string {
  if (token) return token;
  if (fs.existsSync(config.tokenPath)) {
    const value = fs.readFileSync(config.tokenPath, 'utf8').trim();
    if (value.length >= 32) {
      fs.chmodSync(config.tokenPath, 0o600);
      token = value;
      return token;
    }
  }
  writeToken(crypto.randomBytes(32).toString('hex'));
  return token!;
}

export function rotateToken(): string {
  writeToken(crypto.randomBytes(32).toString('hex'));
  return token!;
}

/** Timing-safe comparison (hashing first makes both sides the same length). */
export function tokenMatches(candidate: unknown): boolean {
  if (typeof candidate !== 'string' || !candidate) return false;
  const a = crypto.createHash('sha256').update(candidate.trim()).digest();
  const b = crypto.createHash('sha256').update(ensureToken()).digest();
  return crypto.timingSafeEqual(a, b);
}
