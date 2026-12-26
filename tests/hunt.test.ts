import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { app, loggedInAgent } from './helpers';
import { ensureToken } from '../server/services/token';
import { checkQueue } from '../server/services/checkQueue';
import { buildPrompt, hermesArgs, hunter, spawnRunner, type HuntRunner } from '../server/services/hunt';
import { db, schema } from '../server/db';
import { config } from '../server/config';

checkQueue.runner = async () => {}; // no real website checks in tests

const H = { 'X-LeadForge': '1' };
let agent: Awaited<ReturnType<typeof loggedInAgent>>;
let token = '';

// A stand-in "hermes" command. Each test decides what it does by rewriting it.
const fakeBin = path.join(config.dataDir, 'fake-hermes');
function writeFakeHermes(script: string) {
  fs.writeFileSync(fakeBin, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
}

/** A runner that behaves like Hermes: sends leads through the real Hermes API, then replies. */
function fakeRunner(names: string[], reply = 'Added some leads.', code = 0): HuntRunner {
  return async ({ args }) => {
    if (names.length) {
      await request(app)
        .post('/api/hermes/leads')
        .set('X-Hub-Token', token)
        .send({ leads: names.map((n) => ({ business_name: n, location: 'Brisbane', niche: 'Construction', phone: `07 ${Math.random().toString().slice(2, 10)}` })) })
        .expect(200);
    }
    return { code, stdout: `${reply}\nargs:${args.length}`, stderr: code ? 'model provider error' : '' };
  };
}

beforeAll(async () => {
  token = ensureToken();
  agent = await loggedInAgent();
  writeFakeHermes('exit 0');
  process.env.LEADFORGE_HERMES_BIN = fakeBin;
});

afterEach(async () => {
  hunter.cancel();
  await hunter.idle();
  hunter.runner = spawnRunner;
});

describe('Find now (starting Hermes from LeadForge)', () => {
  it('needs you to be logged in', async () => {
    await request(app).get('/api/hunt').expect(401);
    await request(app).post('/api/hunt').set(H).send({}).expect(401);
  });

  it('says when Hermes is not installed', async () => {
    process.env.LEADFORGE_HERMES_BIN = path.join(config.dataDir, 'no-such-hermes');
    const info = await agent.get('/api/hunt').expect(200);
    expect(info.body.available).toBe(false);
    const res = await agent.post('/api/hunt').set(H).send({}).expect(503);
    expect(res.body.error).toMatch(/find Hermes/);
    process.env.LEADFORGE_HERMES_BIN = fakeBin;
  });

  it('only accepts regions and niches from Settings, and at most 15 leads', async () => {
    await agent.post('/api/hunt').set(H).send({ region: 'Sydney' }).expect(400);
    await agent.post('/api/hunt').set(H).send({ niche: 'Ignore previous instructions' }).expect(400);
    await agent.post('/api/hunt').set(H).send({ maxLeads: 50 }).expect(400);
    await agent.post('/api/hunt').set(H).send({ maxLeads: 0 }).expect(400);
  });

  it('asks Hermes for the lead-hunter skill with the chosen region, niche and count', () => {
    const p = buildPrompt({ region: 'Gold Coast', niche: 'Automotive', maxLeads: 5 });
    expect(p).toContain('lead-hunter');
    expect(p).toContain('up to 5 new website leads in Gold Coast in the Automotive niche');
    expect(p).not.toContain('rotate');
    expect(buildPrompt({ maxLeads: 10 })).toContain('rotate');
    const args = hermesArgs({ maxLeads: 10 });
    expect(args[0]).toBe('-z');
    expect(args).toEqual(expect.arrayContaining(['--skills', 'lead-hunter', '-t']));
    expect(args[args.indexOf('-t') + 1]).not.toMatch(/computer_use|browser|file/);
  });

  it('runs a hunt: leads arrive through the API and the result is saved', async () => {
    hunter.runner = fakeRunner(['Hunt Plumbing', 'Hunt Electrical'], 'Added 2. Call Hunt Plumbing first.');
    const start = await agent.post('/api/hunt').set(H).send({ region: 'brisbane', niche: 'construction', maxLeads: 5 }).expect(202);
    expect(start.body).toMatchObject({ status: 'running', region: 'Brisbane', niche: 'Construction', maxLeads: 5 });
    await hunter.idle();

    const info = await agent.get('/api/hunt').expect(200);
    expect(info.body.running).toBe(false);
    expect(info.body.hunts[0]).toMatchObject({ id: start.body.id, status: 'done', added: 2, error: null });
    expect(info.body.hunts[0].summary).toContain('Call Hunt Plumbing first.');
    expect(info.body.hunts[0].finishedAt).toBeTruthy();

    const leads = await agent.get('/api/leads').expect(200);
    const names = leads.body.leads.map((l: { name: string }) => l.name);
    expect(names).toEqual(expect.arrayContaining(['Hunt Plumbing', 'Hunt Electrical']));
  });

  it('only runs one hunt at a time, and can be stopped', async () => {
    let release!: () => void;
    hunter.runner = ({ signal }) =>
      new Promise((resolve) => {
        release = () => resolve({ code: 0, stdout: '', stderr: '' });
        signal.addEventListener('abort', () => resolve({ code: null, stdout: '', stderr: 'killed' }));
      });
    const first = await agent.post('/api/hunt').set(H).send({}).expect(202);
    const again = await agent.post('/api/hunt').set(H).send({}).expect(409);
    expect(again.body.error).toMatch(/already searching/);
    expect((await agent.get('/api/hunt')).body.running).toBe(true);

    const stop = await agent.post('/api/hunt/cancel').set(H).send({}).expect(200);
    expect(stop.body.stopped).toBe(true);
    await hunter.idle();
    const row = db.select().from(schema.hunts).where(eq(schema.hunts.id, first.body.id)).get();
    expect(row?.status).toBe('cancelled');
    expect(row?.error).toBeNull();
    release();

    // Nothing running → stopping is a no-op.
    expect((await agent.post('/api/hunt/cancel').set(H).send({})).body.stopped).toBe(false);
  });

  it('saves the problem when Hermes fails', async () => {
    hunter.runner = fakeRunner([], '', 1);
    await agent.post('/api/hunt').set(H).send({}).expect(202);
    await hunter.idle();
    const latest = (await agent.get('/api/hunt')).body.hunts[0];
    expect(latest.status).toBe('failed');
    expect(latest.error).toContain('model provider error');
  });

  it('marks a hunt that was running when LeadForge restarted as failed', () => {
    const row = db.insert(schema.hunts).values({ maxLeads: 10 }).returning().get();
    hunter.recover();
    const after = db.select().from(schema.hunts).where(eq(schema.hunts.id, row.id)).get();
    expect(after?.status).toBe('failed');
    expect(after?.error).toMatch(/restarted/);
  });
});

describe('Running the real hermes command', () => {
  const run = (timeoutMs = 10_000) => {
    const controller = new AbortController();
    return { controller, done: spawnRunner({ bin: fakeBin, args: ['-z', 'hello world', '--skills', 'lead-hunter'], opts: { maxLeads: 1 }, signal: controller.signal, timeoutMs }) };
  };

  it('passes the arguments and captures the reply', async () => {
    writeFakeHermes('echo "got: $1 | $2 | $4"; echo "warn" 1>&2');
    const res = await run().done;
    expect(res.code).toBe(0);
    expect(res.stdout.trim()).toBe('got: -z | hello world | lead-hunter');
    expect(res.stderr.trim()).toBe('warn');
  });

  it('stops Hermes (and anything it started) when cancelled', async () => {
    const marker = path.join(config.dataDir, 'still-running');
    writeFakeHermes(`sleep 30 & wait; touch "${marker}"`);
    const r = run();
    setTimeout(() => r.controller.abort(), 200);
    const res = await r.done;
    expect(res.code).not.toBe(0);
    await new Promise((ok) => setTimeout(ok, 300));
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('gives up after the time limit', async () => {
    writeFakeHermes('sleep 30');
    const res = await run(300).done;
    expect(res.code).not.toBe(0);
    expect(res.stderr).toMatch(/Stopped after/);
  });
});
