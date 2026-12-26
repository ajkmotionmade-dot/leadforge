import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { config } from '../config.js';
import * as schema from './schema.js';

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

// First start online: the saved disk is empty, so bring over the database and Hermes token from the upload.
if (config.seedDir && !fs.existsSync(config.dbPath)) {
  const seedDb = path.join(config.seedDir, 'leadforge.db');
  const seedToken = ['hermes-token.txt', 'token.txt'].map((f) => path.join(config.seedDir!, f)).find((f) => fs.existsSync(f)) ?? '';
  if (fs.existsSync(seedDb)) {
    fs.copyFileSync(seedDb, config.dbPath);
    console.log('Copied the starting database onto the saved disk.');
  }
  if (seedToken && !fs.existsSync(config.tokenPath)) {
    fs.copyFileSync(seedToken, config.tokenPath);
    fs.chmodSync(config.tokenPath, 0o600);
  }
}

export const sqlite = new Database(config.dbPath);
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');
sqlite.pragma('busy_timeout = 5000');

export const db = drizzle(sqlite, { schema });

migrate(db, { migrationsFolder: config.migrationsDir });

export { schema };
