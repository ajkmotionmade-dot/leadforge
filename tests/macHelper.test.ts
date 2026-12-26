import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import request from 'supertest';
import { app, loggedInAgent } from './helpers';
import { ensureToken } from '../server/services/token';
import { checkQueue } from '../server/services/checkQueue';
import { hunter, spawnRunner } from '../server/services/hunt';
import { macHelper, WAIT_FOR_MAC_MS } from '../server/services/macHelper';
import type { HuntInfo } from '../shared/types';

checkQueue.runner = async () => {};

const H = { 'X-LeadForge': '1' };
let agent: Awaited<ReturnType<typeof loggedInAgent>>;
let token = '';
const helper = (p: string, body: object = {}) => request(app).post(`/api/hermes/helper${p}`).set('X-Hub-Token', token).send(body);
const info = async () => (await agent.get('/api/hunt').expect(200)).body as HuntInfo;
const waitFor = async (fn: () => Promise<boolean>) => {
  for (let i = 0; i < 50; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out');
};

beforeAll(async () => {
  token = ensureToken();
  agent = await loggedInAgent();
});

afterEach(async () => {
  hunter.cancel();
  await hunter.idle();
  macHelper.reset();
  macHelper.now = () => Date.now();
  hunter.runner = spawnRunner;
});

describe('Find leads now online (the helper on your Mac runs Hermes)', () => {
  it('only lets in callers with the Hermes key', async () => {
    await request(app).post('/api/hermes/helper/poll').send({}).expect(401);
    await request(app).post('/api/hermes/helper/poll').set('X-Hub-Token', 'wrong').send({}).expect(401);
  });

  it('queues the search, hands it to the Mac once, and records the result', async () => {
    hunter.runner = macHelper.runner;
    let i = await info();
    expect(i.available).toBe(true);
    expect(i.helper).toMatchObject({ connected: false, waiting: false });

    const hunt = (await agent.post('/api/hunt').set(H).send({ region: 'Brisbane', niche: 'Construction', maxLeads: 5 }).expect(202)).body;
    i = await info();
    expect(i.running).toBe(true);
    expect(i.helper).toMatchObject({ waiting: true, connected: false });

    // The Mac asks for work and gets only the plain choices, not a command to run.
    const job = (await helper('/poll').expect(200)).body.job;
    expect(job).toMatchObject({ region: 'Brisbane', niche: 'Construction', maxLeads: 5 });
    expect(Object.keys(job).sort()).toEqual(['id', 'maxLeads', 'niche', 'region', 'timeoutMs']);
    expect((await helper('/poll').expect(200)).body.job).toBeNull(); // only handed out once
    i = await info();
    expect(i.helper).toMatchObject({ waiting: false, connected: true });

    expect((await helper(`/jobs/${job.id}/progress`, { stdout: 'searching…', stderr: '' }).expect(200)).body).toEqual({ stop: false });

    // Hermes sends its leads through the normal API while it works.
    await request(app)
      .post('/api/hermes/leads')
      .set('X-Hub-Token', token)
      .send({ leads: [{ business_name: 'Helper Roofing', location: 'Brisbane', niche: 'Construction', phone: '07 3999 1234' }] })
      .expect(200);

    await helper(`/jobs/${job.id}/done`, { code: 0, stdout: 'Added 1. Call Helper Roofing first.', stderr: '' }).expect(200);
    await hunter.idle();
    const last = (await info()).hunts.find((h) => h.id === hunt.id)!;
    expect(last).toMatchObject({ status: 'done', added: 1 });
    expect(last.summary).toMatch(/Helper Roofing/);
    await helper(`/jobs/${job.id}/done`, { code: 0 }).expect(404); // already finished
  });

  it('cancelling before the Mac picks it up stops it straight away', async () => {
    hunter.runner = macHelper.runner;
    const hunt = (await agent.post('/api/hunt').set(H).send({}).expect(202)).body;
    await agent.post('/api/hunt/cancel').set(H).expect(200);
    await hunter.idle();
    expect((await info()).hunts.find((h) => h.id === hunt.id)!.status).toBe('cancelled');
    expect((await helper('/poll').expect(200)).body.job).toBeNull();
  });

  it('cancelling while Hermes runs tells the Mac to stop it', async () => {
    hunter.runner = macHelper.runner;
    const hunt = (await agent.post('/api/hunt').set(H).send({}).expect(202)).body;
    const job = (await helper('/poll')).body.job;
    await agent.post('/api/hunt/cancel').set(H).expect(200);
    expect((await helper(`/jobs/${job.id}/progress`, {}).expect(200)).body).toEqual({ stop: true });
    await helper(`/jobs/${job.id}/done`, { code: null, stdout: '', stderr: 'stopped' }).expect(200);
    await hunter.idle();
    expect((await info()).hunts.find((h) => h.id === hunt.id)!.status).toBe('cancelled');
  });

  it('gives up if the Mac goes quiet, and if it never turns up', async () => {
    hunter.runner = macHelper.runner;
    let now = Date.now();
    macHelper.now = () => now;

    const first = (await agent.post('/api/hunt').set(H).send({}).expect(202)).body;
    await helper('/poll');
    now += 4 * 60_000; // no progress for 4 minutes
    (macHelper as unknown as { check: (j: unknown) => void }).check((macHelper as unknown as { job: unknown }).job);
    await hunter.idle();
    const a = (await info()).hunts.find((h) => h.id === first.id)!;
    expect(a.status).toBe('failed');
    expect(a.error).toMatch(/stopped answering/);

    const second = (await agent.post('/api/hunt').set(H).send({}).expect(202)).body;
    now += WAIT_FOR_MAC_MS + 1;
    (macHelper as unknown as { check: (j: unknown) => void }).check((macHelper as unknown as { job: unknown }).job);
    await hunter.idle();
    await waitFor(async () => (await info()).hunts.find((h) => h.id === second.id)!.status === 'failed');
    expect((await info()).hunts.find((h) => h.id === second.id)!.error).toMatch(/within 12 hours/);
  });
});
