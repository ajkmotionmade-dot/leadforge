import { describe, it, expect, beforeAll } from 'vitest';
import type { Agent } from 'supertest';
import { loggedInAgent } from './helpers';
import { checkQueue } from '../server/services/checkQueue';
import { safeCell } from '../server/services/csv';

checkQueue.runner = async () => {};

let agent: Agent;
const send = (method: 'post' | 'patch' | 'delete', path: string, body?: object) =>
  agent[method](`/api${path}`).set('X-LeadForge', '1').send(body);

beforeAll(async () => {
  agent = await loggedInAgent();
});

describe('leads API', () => {
  let id: number;

  it('adds a lead by hand and refuses duplicates', async () => {
    const res = await send('post', '/leads', { name: 'Hand Made Cafe', region: 'Sunshine Coast', niche: 'Restaurants & Cafes', phone: '07 5400 0000' }).expect(201);
    id = res.body.id;
    expect(res.body).toMatchObject({ source: 'manual', status: 'New', websiteBucket: 'none', score: 40 });
    const dup = await send('post', '/leads', { name: 'hand made cafe', region: 'Brisbane' }).expect(409);
    expect(dup.body.error).toMatch(/Duplicate/);
    await send('post', '/leads', { name: 'Nowhere', region: 'Perth' }).expect(400);
  });

  it('updates status, follow-up, favourite and notes, and the score follows', async () => {
    const res = await send('patch', `/leads/${id}`, { status: 'Interested', followUpDate: '2020-01-01', isFavourite: true, notes: 'Owner is Sam' }).expect(200);
    expect(res.body).toMatchObject({ status: 'Interested', followUpDate: '2020-01-01', isFavourite: true, notes: 'Owner is Sam' });
    // 40 no site + 15 interested + 10 overdue + 5 favourite
    expect(res.body.score).toBe(70);
    expect(res.body.breakdown.map((p: { label: string }) => p.label)).toEqual(['No website', 'Interested', 'Follow-up overdue', 'Favourite']);
    await send('patch', `/leads/${id}`, { followUpDate: 'tomorrow' }).expect(400);
  });

  it('logs outreach, and a first call moves a New lead to Contacted', async () => {
    const created = await send('post', '/leads', { name: 'Call Me Plumbing', region: 'Brisbane' }).expect(201);
    const res = await send('post', `/leads/${created.body.id}/outreach`, { type: 'call', outcome: 'No answer', notes: 'Try after 2pm' }).expect(201);
    expect(res.body.status).toBe('Contacted');
    expect(res.body.outreach).toHaveLength(1);
    expect(res.body.outreach[0]).toMatchObject({ type: 'call', outcome: 'No answer', notes: 'Try after 2pm' });
    await send('post', `/leads/${created.body.id}/outreach`, { type: 'fax' }).expect(400);
  });

  it('changes status in bulk', async () => {
    const list = (await agent.get('/api/leads').expect(200)).body.leads;
    const ids = list.map((l: { id: number }) => l.id);
    const res = await send('post', '/leads/bulk-status', { ids, status: 'Proposal Sent' }).expect(200);
    expect(res.body.updated).toBe(ids.length);
    const after = (await agent.get('/api/leads').expect(200)).body.leads;
    expect(after.every((l: { status: string }) => l.status === 'Proposal Sent')).toBe(true);
  });

  it('returns 404 for unknown leads', async () => {
    await agent.get('/api/leads/99999').expect(404);
    await agent.get('/api/leads/abc').expect(404);
  });
});

describe('CSV import and export', () => {
  it('imports rows, maps headers, skips duplicates and bad regions', async () => {
    const csv = [
      'Business Name,Phone,Website,Suburb,Location,Category,Rating,Reviews,Status',
      'CSV Barbers,0411 222 333,,Southport,Gold Coast,Barbers & Hair,4.7,"1,050",interested',
      'Hand Made Cafe,,,,Sunshine Coast,,,,',
      'Perth Plumbing,,,,Perth,,,,',
      ',,,,Brisbane,,,,',
      'Social Car Wash,,https://facebook.com/carwash,Nundah,brisbane,Cash Flow,,,',
    ].join('\n');
    const res = await send('post', '/leads/import', { csv }).expect(200);
    expect(res.body.added_names).toEqual(['CSV Barbers', 'Social Car Wash']);
    expect(res.body.skipped_details).toEqual([
      { name: 'Perth Plumbing', reason: 'Unknown region "Perth"' },
      { name: 'Row 5', reason: 'Missing business name' },
      { name: 'Hand Made Cafe', reason: 'Duplicate: same name as "Hand Made Cafe"' },
    ]);
    const leads = (await agent.get('/api/leads').expect(200)).body.leads;
    const barbers = leads.find((l: { name: string }) => l.name === 'CSV Barbers');
    expect(barbers).toMatchObject({ source: 'import', status: 'Interested', reviewCount: 1050, googleRating: 4.7, region: 'Gold Coast' });
  });

  it('rejects a file with no name column', async () => {
    const res = await send('post', '/leads/import', { csv: 'foo,bar\n1,2' }).expect(200);
    expect(res.body.added).toBe(0);
    expect(res.body.skipped_details[0].reason).toMatch(/name/);
  });

  it('exports every lead as CSV', async () => {
    const res = await agent.get('/api/leads/export.csv').expect(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="leadforge-\d{4}-\d{2}-\d{2}\.csv"/);
    const lines = res.text.replace(/^﻿/, '').trim().split(/\r?\n/);
    expect(lines[0]).toMatch(/^name,phone,email,website/);
    expect(lines.length).toBe(1 + 4);
    expect(res.text).toContain('CSV Barbers');
  });

  it('neutralises spreadsheet formulas in exported cells', () => {
    expect(safeCell('=HYPERLINK("http://evil")')).toBe(`'=HYPERLINK("http://evil")`);
    expect(safeCell('@SUM(1)')).toBe(`'@SUM(1)`);
    expect(safeCell('+61 7 3000 0000')).toBe('+61 7 3000 0000');
    expect(safeCell('-cmd|calc')).toBe(`'-cmd|calc`);
    expect(safeCell('Normal Cafe')).toBe('Normal Cafe');
  });

  it('deletes in bulk', async () => {
    const leads = (await agent.get('/api/leads').expect(200)).body.leads;
    const res = await send('post', '/leads/bulk-delete', { ids: [leads[0].id] }).expect(200);
    expect(res.body.deleted).toBe(1);
  });
});

describe('dashboard', () => {
  it('counts totals, wins this month and the best leads to call', async () => {
    const created = await send('post', '/leads', { name: 'Winner Electrical', region: 'Brisbane', niche: 'Construction' }).expect(201);
    await send('patch', `/leads/${created.body.id}`, { status: 'Won' }).expect(200);
    const res = await agent.get('/api/dashboard').expect(200);
    const d = res.body;
    expect(d.wonThisMonth).toBe(1);
    expect(d.totals.all).toBeGreaterThan(0);
    expect(d.best.every((l: { status: string }) => !['Won', 'Lost', 'Proposal Sent'].includes(l.status))).toBe(true);
    expect(d.addedByDay).toHaveLength(30);
    expect(d.addedByDay.at(-1).count).toBe(d.totals.all);
    expect(d.byRegion.map((r: { name: string }) => r.name).sort()).toEqual(['Brisbane', 'Gold Coast', 'Sunshine Coast']);
    expect(d.byStatus.find((s: { name: string }) => s.name === 'Won').count).toBe(1);
  });
});
