import { describe, it, expect, beforeAll, vi, afterEach } from 'vitest';
import type { Agent } from 'supertest';
import request from 'supertest';
import { app, loggedInAgent } from './helpers';
import { checkQueue } from '../server/services/checkQueue';
import { db, schema } from '../server/db';

checkQueue.runner = async (id) => {
  db.insert(schema.siteChecks).values({ businessId: id, score: 30, hasWebsite: true, issues: ['Not mobile-friendly', 'Looks outdated (copyright 2018)'] }).run();
};

let agent: Agent;
const send = (method: 'post' | 'put', path: string, body?: object) => agent[method](`/api${path}`).set('X-LeadForge', '1').send(body);

beforeAll(async () => {
  agent = await loggedInAgent();
});
afterEach(() => vi.unstubAllGlobals());

describe('settings', () => {
  it('saves regions, niches and weights, and always keeps "Other"', async () => {
    const res = await send('put', '/settings', {
      regions: ['Brisbane', 'Gold Coast', 'Sunshine Coast', 'Toowoomba', 'brisbane'],
      niches: ['Construction', 'Pet Care'],
      highValueNiches: ['Construction', 'Not A Niche'],
      weights: { noWebsite: 50, siteBelow50: 30, siteBelow70: 15, strongReviews: 10, someReviews: 5, highValueNiche: 10, statusInterested: 15, statusProposalSent: 10, statusContacted: 5, followUpDue: 10, favourite: 5 },
    }).expect(200);
    expect(res.body.regions).toEqual(['Brisbane', 'Gold Coast', 'Sunshine Coast', 'Toowoomba']);
    expect(res.body.niches).toEqual(['Construction', 'Pet Care', 'Other']);
    expect(res.body.highValueNiches).toEqual(['Construction']);
    expect(res.body.weights.noWebsite).toBe(50);
    await send('put', '/settings', { regions: [] }).expect(400);
    await send('put', '/settings', { weights: { noWebsite: 500 } }).expect(400);
    // Hermes sees the new lists
    await send('post', '/settings/reset-lists').expect(200);
    await send('post', '/settings/reset-scoring').expect(200);
  });

  it('never sends API keys back to the browser', async () => {
    const secret = 'sk-test-abcdefghijklmnop1234';
    const res = await send('put', '/settings/keys', { openaiKey: secret, pagespeedKey: 'AIza-test-key-9876' }).expect(200);
    expect(JSON.stringify(res.body)).not.toContain(secret);
    expect(res.body).toMatchObject({ hasOpenaiKey: true, openaiKeyHint: '••••1234', hasPagespeedKey: true, pagespeedKeyHint: '••••9876' });
    const get = await agent.get('/api/settings').expect(200);
    expect(JSON.stringify(get.body)).not.toContain(secret);
  });

  it('requires login', async () => {
    await request(app).get('/api/settings').expect(401);
    await request(app).get('/api/hermes-admin/token').expect(401);
  });
});

describe('Hermes page', () => {
  it('shows run history and can make a new token', async () => {
    const before = (await agent.get('/api/hermes-admin/token').expect(200)).body.token;
    await request(app).get('/api/hermes/status').set('X-Hub-Token', before).expect(200);
    const info = (await agent.get('/api/hermes-admin').expect(200)).body;
    expect(info.tokenHint).toBe(`••••${before.slice(-4)}`);
    expect(info).not.toHaveProperty('token');

    const after = (await send('post', '/hermes-admin/token/rotate').expect(200)).body.token;
    expect(after).not.toBe(before);
    await request(app).get('/api/hermes/status').set('X-Hub-Token', before).expect(401);
    await request(app).get('/api/hermes/status').set('X-Hub-Token', after).expect(200);
  });
});

describe('AI pitch', () => {
  it('calls OpenAI server-side with the lead’s real website problems', async () => {
    const lead = (await send('post', '/leads', { name: 'Pitch Me Plumbing', region: 'Brisbane', niche: 'Construction', website: 'pitchme.com.au' }).expect(201)).body;
    await checkQueue.idle();

    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      const facts = JSON.parse(body.messages[1].content);
      expect(facts.business_name).toBe('Pitch Me Plumbing');
      expect(facts.website_problems).toEqual(['Not mobile-friendly', 'Looks outdated (copyright 2018)']);
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test-abcdefghijklmnop1234');
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ call_script: 'Hi, it’s AJ…', email_subject: 'Your website on phones', email_body: 'Hi there…\n\nAJ' }) } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await send('post', `/leads/${lead.id}/pitch`).expect(200);
    expect(res.body).toEqual({ call_script: 'Hi, it’s AJ…', email_subject: 'Your website on phones', email_body: 'Hi there…\n\nAJ' });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.openai.com/v1/chat/completions');
  });

  it('explains a bad key in plain English', async () => {
    const lead = (await agent.get('/api/leads').expect(200)).body.leads[0];
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
    const res = await send('post', `/leads/${lead.id}/pitch`).expect(502);
    expect(res.body.error).toMatch(/rejected the API key/);
  });

  it('asks for a key when none is set', async () => {
    await send('put', '/settings/keys', { openaiKey: '' }).expect(200);
    const lead = (await agent.get('/api/leads').expect(200)).body.leads[0];
    const res = await send('post', `/leads/${lead.id}/pitch`).expect(400);
    expect(res.body.error).toMatch(/Add your OpenAI API key/);
  });
});
