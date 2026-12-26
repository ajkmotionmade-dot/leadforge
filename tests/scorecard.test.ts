import { describe, it, expect, beforeAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { loggedInAgent } from './helpers';
import { checkQueue } from '../server/services/checkQueue';
import { buildScorecard } from '../server/services/scorecard';
import { saveSettings } from '../server/services/settings';
import { db, schema } from '../server/db';
import { DEFAULT_GOALS } from '../shared/constants';
import { addDays, localDate } from '../shared/dates';
import type { ScorecardData } from '../shared/types';

checkQueue.runner = async () => {};

const H = { 'X-LeadForge': '1' };
let agent: Awaited<ReturnType<typeof loggedInAgent>>;
let n = 0;

async function newLead(extra: Record<string, unknown> = {}) {
  n += 1;
  const res = await agent.post('/api/leads').set(H).send({ name: `Scorecard Test ${n}`, region: 'Brisbane', niche: 'Automotive', ...extra }).expect(201);
  return res.body as { id: number };
}
const daysAgoIso = (days: number) => new Date(Date.now() - days * 86400_000).toISOString();
const kpi = (d: ScorecardData, key: string) => d.kpis.find((k) => k.key === key)!;
const trend = (d: ScorecardData, key: string) => d.trends.find((t) => t.key === key)!;
const sum = (xs: (number | null)[]) => xs.reduce<number>((s, x) => s + (x ?? 0), 0);

beforeAll(async () => {
  agent = await loggedInAgent();
  saveSettings({ autopilot: { ...(await agent.get('/api/settings')).body.autopilot, enabled: false } });
});

describe('Dashboard scorecard', () => {
  it('works for each period and rejects unknown ones', async () => {
    for (const [period, points] of [['week', 7], ['month', 30], ['quarter', 12]] as const) {
      const d = (await agent.get(`/api/dashboard/scorecard?period=${period}`).expect(200)).body as ScorecardData;
      expect(d.kpis).toHaveLength(6);
      expect(d.trends.map((t) => t.key)).toEqual(['found', 'hermes', 'noSite', 'contacts', 'reached', 'won', 'lost', 'score']);
      expect(d.trends.every((t) => t.points.length === points)).toBe(true);
      expect(d.range.to).toBe(localDate());
      expect(d.range.priorTo).toBe(addDays(d.range.from, -1));
    }
    await agent.get('/api/dashboard/scorecard?period=year').expect(400);
  });

  it('counts this period and the one before from real leads and outreach', async () => {
    const before = buildScorecard('week');
    const now = await newLead();
    const old = await newLead();
    db.update(schema.businesses).set({ createdAt: daysAgoIso(9) }).where(eq(schema.businesses.id, old.id)).run();
    await agent.post(`/api/leads/${now.id}/outreach`).set(H).send({ type: 'call', outcome: 'Answered' }).expect(201);
    await agent.post(`/api/leads/${now.id}/outreach`).set(H).send({ type: 'email' }).expect(201);
    await agent.post(`/api/leads/${now.id}/outreach`).set(H).send({ type: 'note', notes: 'not a contact' }).expect(201);

    const after = buildScorecard('week');
    expect(kpi(after, 'found').value).toBe(kpi(before, 'found').value + 1);
    expect(kpi(after, 'found').prior).toBe(kpi(before, 'found').prior + 1);
    expect(kpi(after, 'contacts').value).toBe(kpi(before, 'contacts').value + 2); // notes don't count
    expect(kpi(after, 'reached').value).toBe(kpi(before, 'reached').value + 1);
    // The charts add up to the tiles
    expect(sum(trend(after, 'found').points.map((p) => p.current))).toBe(kpi(after, 'found').value);
    expect(sum(trend(after, 'found').points.map((p) => p.prior))).toBe(kpi(after, 'found').prior);
    expect(trend(after, 'found').points.at(-1)!.label).toBe(localDate());
  });

  it('counts wins and losses by when the lead moved stage', async () => {
    const before = buildScorecard('month');
    const a = await newLead();
    const b = await newLead();
    await agent.patch(`/api/leads/${a.id}`).set(H).send({ status: 'Won' }).expect(200);
    await agent.patch(`/api/leads/${b.id}`).set(H).send({ status: 'Lost' }).expect(200);
    const after = buildScorecard('month');
    expect(kpi(after, 'won').value).toBe(kpi(before, 'won').value + 1);
    expect(kpi(after, 'lost').value).toBe(kpi(before, 'lost').value + 1);
    expect(kpi(after, 'lost').higherIsBetter).toBe(false);
    // Every count chart adds up to its scorecard tile
    for (const key of ['found', 'noSite', 'contacts', 'won', 'lost']) {
      expect(sum(trend(after, key).points.map((p) => p.current))).toBe(kpi(after, key).value);
      expect(trend(after, key).total).toBe(kpi(after, key).value);
    }
    expect(trend(after, 'reached').total).toBe(kpi(after, 'reached').value);
    expect(after.callouts.some((c) => c.tone === 'good' && c.title.startsWith('Won'))).toBe(true);
  });

  it('uses your goals and how far through the week or month you are', async () => {
    const res = await agent.put('/api/settings').set(H).send({ goals: { leadsPerWeek: 10, contactsPerWeek: 5, winsPerMonth: 1 } }).expect(200);
    expect(res.body.goals).toEqual({ leadsPerWeek: 10, contactsPerWeek: 5, winsPerMonth: 1 });
    await agent.put('/api/settings').set(H).send({ goals: { leadsPerWeek: -1, contactsPerWeek: 5, winsPerMonth: 1 } }).expect(400);

    const d = buildScorecard('week');
    const leads = d.goals.find((g) => g.key === 'leads')!;
    expect(leads.target).toBe(10);
    expect(leads.expected).toBeGreaterThan(0);
    expect(leads.expected).toBeLessThanOrEqual(10);
    expect(d.goals.find((g) => g.key === 'wins')!.span).toBe('this month');
    saveSettings({ goals: DEFAULT_GOALS });
  });

  it('flags overdue follow-ups in "What changed"', async () => {
    const late = await newLead({ name: 'Overdue Panel Beaters' });
    db.update(schema.businesses).set({ followUpDate: addDays(localDate(), -3) }).where(eq(schema.businesses.id, late.id)).run();
    const d = buildScorecard('week');
    const warning = d.callouts.find((c) => c.title.includes('overdue'))!;
    expect(warning.tone).toBe('warning');
    expect(warning.link).toBe('/calendar?view=list');
    const onTime = d.goals.find((g) => g.key === 'onTime')!;
    expect(onTime.actual).toBeLessThan(onTime.target);
  });

  it('notices when Autopilot closed quiet leads', async () => {
    const quiet = await newLead();
    db.insert(schema.outreach).values({ businessId: quiet.id, type: 'note', outcome: 'Closed automatically' }).run();
    expect(buildScorecard('week').callouts.some((c) => c.title.startsWith('Autopilot moved'))).toBe(true);
  });
});
