import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { app, loggedInAgent } from './helpers';
import { ensureToken } from '../server/services/token';
import { checkQueue } from '../server/services/checkQueue';
import { backfillFollowUps, closeStaleLeads } from '../server/services/autopilot';
import { saveSettings, getSettings } from '../server/services/settings';
import { db, schema } from '../server/db';
import { DEFAULT_AUTOPILOT } from '../shared/constants';
import { addDays, localDate } from '../shared/dates';

checkQueue.runner = async () => {};

const H = { 'X-LeadForge': '1' };
let agent: Awaited<ReturnType<typeof loggedInAgent>>;
let token = '';
let n = 0;
const today = () => localDate();

async function newLead(extra: Record<string, unknown> = {}) {
  n += 1;
  const res = await agent
    .post('/api/leads')
    .set(H)
    .send({ name: `Autopilot Test ${n}`, region: 'Brisbane', phone: `07 3100 ${String(1000 + n)}`, ...extra })
    .expect(201);
  return res.body as { id: number; followUpDate: string | null; status: string };
}
const row = (id: number) => db.select().from(schema.businesses).where(eq(schema.businesses.id, id)).get()!;

beforeAll(async () => {
  token = ensureToken();
  agent = await loggedInAgent();
});
beforeEach(() => {
  saveSettings({ autopilot: DEFAULT_AUTOPILOT, autopilotBackfilled: true });
});

describe('Autopilot follow-up dates', () => {
  it('books the first follow-up for a new lead (and keeps a date you chose)', async () => {
    expect((await newLead()).followUpDate).toBe(addDays(today(), 1));
    expect((await newLead({ followUpDate: '2027-02-01' })).followUpDate).toBe('2027-02-01');
  });

  it('books a follow-up for leads Hermes sends in', async () => {
    const res = await request(app)
      .post('/api/hermes/leads')
      .set('X-Hub-Token', token)
      .send({ leads: [{ business_name: 'Autopilot Hermes Cafe', location: 'Gold Coast', niche: 'Restaurants & Cafes', phone: '07 5500 9999' }] })
      .expect(200);
    expect(res.body.added).toBe(1);
    const lead = db.select().from(schema.businesses).where(eq(schema.businesses.name, 'Autopilot Hermes Cafe')).get()!;
    expect(lead.followUpDate).toBe(addDays(today(), 1));
  });

  it('sets the next date when a lead changes stage, and clears it when Won or Lost', async () => {
    const lead = await newLead();
    let res = await agent.patch(`/api/leads/${lead.id}`).set(H).send({ status: 'Contacted' }).expect(200);
    expect(res.body.followUpDate).toBe(addDays(today(), 3));
    res = await agent.patch(`/api/leads/${lead.id}`).set(H).send({ status: 'Proposal Sent' }).expect(200);
    expect(res.body.followUpDate).toBe(addDays(today(), 4));
    res = await agent.patch(`/api/leads/${lead.id}`).set(H).send({ status: 'Won' }).expect(200);
    expect(res.body.followUpDate).toBeNull();
    // A date given in the same change wins over Autopilot.
    res = await agent.patch(`/api/leads/${lead.id}`).set(H).send({ status: 'Interested', followUpDate: '2027-03-03' }).expect(200);
    expect(res.body.followUpDate).toBe('2027-03-03');
    // Changing something else doesn't move the date.
    res = await agent.patch(`/api/leads/${lead.id}`).set(H).send({ notes: 'hi' }).expect(200);
    expect(res.body.followUpDate).toBe('2027-03-03');
  });

  it('sets dates for bulk status changes', async () => {
    const a = await newLead();
    const b = await newLead();
    await agent.post('/api/leads/bulk-status').set(H).send({ ids: [a.id, b.id], status: 'Interested' }).expect(200);
    expect(row(a.id).followUpDate).toBe(addDays(today(), 2));
    expect(row(b.id).followUpDate).toBe(addDays(today(), 2));
  });

  it('books the next follow-up after a call, email or visit (not after a note)', async () => {
    const lead = await newLead({ followUpDate: '2027-05-05' });
    await agent.post(`/api/leads/${lead.id}/outreach`).set(H).send({ type: 'note', notes: 'just a note' }).expect(201);
    expect(row(lead.id).followUpDate).toBe('2027-05-05');
    const res = await agent.post(`/api/leads/${lead.id}/outreach`).set(H).send({ type: 'call', outcome: 'No answer' }).expect(201);
    expect(res.body.status).toBe('Contacted');
    expect(res.body.followUpDate).toBe(addDays(today(), 3));
  });

  it('does nothing when Autopilot is off', async () => {
    saveSettings({ autopilot: { ...DEFAULT_AUTOPILOT, enabled: false } });
    const lead = await newLead();
    expect(lead.followUpDate).toBeNull();
    const res = await agent.patch(`/api/leads/${lead.id}`).set(H).send({ status: 'Contacted' }).expect(200);
    expect(res.body.followUpDate).toBeNull();
    await agent.post(`/api/leads/${lead.id}/outreach`).set(H).send({ type: 'call' }).expect(201);
    expect(row(lead.id).followUpDate).toBeNull();
  });

  it('gives existing open leads a date once, so a date you clear later stays cleared', async () => {
    saveSettings({ autopilot: { ...DEFAULT_AUTOPILOT, enabled: false } });
    const open = await newLead({ status: 'Contacted' });
    const won = await newLead({ status: 'Won' });
    saveSettings({ autopilot: DEFAULT_AUTOPILOT, autopilotBackfilled: false });
    expect(backfillFollowUps()).toBeGreaterThanOrEqual(1);
    expect(row(open.id).followUpDate).toBe(addDays(today(), 3));
    expect(row(won.id).followUpDate).toBeNull();
    expect(getSettings().autopilotBackfilled).toBe(true);

    await agent.patch(`/api/leads/${open.id}`).set(H).send({ followUpDate: null }).expect(200);
    expect(backfillFollowUps()).toBe(0);
    expect(row(open.id).followUpDate).toBeNull();
  });
});

describe('Autopilot closing quiet leads', () => {
  const longAgo = new Date(Date.now() - 45 * 86400_000).toISOString();

  async function quietLead(extra: Record<string, unknown> = {}) {
    const lead = await newLead({ status: 'Proposal Sent' });
    db.update(schema.businesses).set({ statusChangedAt: longAgo, followUpDate: addDays(today(), -10), ...extra }).where(eq(schema.businesses.id, lead.id)).run();
    return lead.id;
  }

  it('moves a lead with no reply for 30 days to Lost, with a note saying why', async () => {
    const quiet = await quietLead();
    const booked = await quietLead({ followUpDate: addDays(today(), 2) });
    const recent = await quietLead();
    db.insert(schema.outreach).values({ businessId: recent, type: 'email' }).run();

    const closed = closeStaleLeads().map((c) => c.id);
    expect(closed).toContain(quiet);
    expect(closed).not.toContain(booked);
    expect(closed).not.toContain(recent);

    expect(row(quiet).status).toBe('Lost');
    expect(row(quiet).followUpDate).toBeNull();
    const note = db.select().from(schema.outreach).where(eq(schema.outreach.businessId, quiet)).all();
    expect(note).toHaveLength(1);
    expect(note[0]).toMatchObject({ type: 'note', outcome: 'Closed automatically' });
    expect(note[0].notes).toContain('30 days');

    // Already Lost → not touched again.
    expect(closeStaleLeads().map((c) => c.id)).not.toContain(quiet);
  });

  it('never closes New leads, and can be switched off', async () => {
    const lead = await newLead();
    db.update(schema.businesses).set({ statusChangedAt: longAgo, followUpDate: null }).where(eq(schema.businesses.id, lead.id)).run();
    expect(closeStaleLeads().map((c) => c.id)).not.toContain(lead.id);

    const quiet = await quietLead();
    saveSettings({ autopilot: { ...DEFAULT_AUTOPILOT, closeAfterDays: 0 } });
    expect(closeStaleLeads()).toEqual([]);
    expect(row(quiet).status).toBe('Proposal Sent');
  });
});

describe('Autopilot settings', () => {
  it('are shown in settings and can be changed', async () => {
    const got = await agent.get('/api/settings').expect(200);
    expect(got.body.autopilot).toEqual(DEFAULT_AUTOPILOT);
    const next = { enabled: true, days: { New: 0, Contacted: 5, Interested: 1, 'Proposal Sent': 7 }, closeAfterDays: 60 };
    const res = await agent.put('/api/settings').set(H).send({ autopilot: next }).expect(200);
    expect(res.body.autopilot).toEqual(next);
    expect((await newLead()).followUpDate).toBe(today());
  });

  it('rejects silly values', async () => {
    await agent.put('/api/settings').set(H).send({ autopilot: { ...DEFAULT_AUTOPILOT, closeAfterDays: -1 } }).expect(400);
    await agent.put('/api/settings').set(H).send({ autopilot: { ...DEFAULT_AUTOPILOT, days: { ...DEFAULT_AUTOPILOT.days, New: 500 } } }).expect(400);
  });
});

describe('Calendar', () => {
  it('lists what happened on each day', async () => {
    const lead = await newLead();
    await agent.post(`/api/leads/${lead.id}/outreach`).set(H).send({ type: 'visit', outcome: 'Met the owner' }).expect(201);
    const res = await agent.get(`/api/calendar?from=${addDays(today(), -3)}&to=${addDays(today(), 3)}`).expect(200);
    const visit = res.body.activity.find((a: { businessId: number }) => a.businessId === lead.id);
    expect(visit).toMatchObject({ type: 'visit', outcome: 'Met the owner', date: today(), name: lead.status ? expect.any(String) : '' });
    expect(Array.isArray(res.body.hunts)).toBe(true);

    const old = await agent.get(`/api/calendar?from=2020-01-01&to=2020-01-31`).expect(200);
    expect(old.body.activity).toEqual([]);
  });

  it('needs login and a sensible date range', async () => {
    await request(app).get('/api/calendar?from=2026-01-01&to=2026-01-31').expect(401);
    await agent.get('/api/calendar?from=2026-01-31&to=2026-01-01').expect(400);
    await agent.get('/api/calendar?from=2026-01-01&to=2026-06-01').expect(400);
    await agent.get('/api/calendar?from=jan&to=feb').expect(400);
  });
});
