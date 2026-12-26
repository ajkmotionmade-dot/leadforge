import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Every test file gets its own throwaway database and token file.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadforge-test-'));
process.env.LEADFORGE_TEST = '1';
process.env.LEADFORGE_DB = path.join(dir, 'test.db');
process.env.LEADFORGE_DATA_DIR = dir;
process.env.LEADFORGE_TOKEN_FILE = path.join(dir, 'hermes-token.txt');
