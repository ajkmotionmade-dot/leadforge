import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import type { Agent } from 'supertest';
import { loggedInAgent } from './helpers';
import { checkQueue } from '../server/services/checkQueue';
import { eq } from 'drizzle-orm';
import { db, schema } from '../server/db';
import { getSettings, saveSettings } from '../server/services/settings';
import { outcomeFor, pollCalls, toE164 } from '../server/services/vapi';

checkQueue.runner = async (id) => {
  db.insert(schema.siteChecks).values({ businessId: id, score: 30, hasWebsite: true, issues: ['Not mobile-friendly'] }).run();
};

const HOOK = 'https://hooks.zapier.com/hooks/catch/123/abc/';
const VAPI_KEY = 'vapi-private-key-0000-1111-2222';

let agent: Agent;
const send = (method: 'post' | 'put' | 'patch', path: string, body?: object) => agent[method](`/api${path}`).set('X-LeadForge', '1').send(body);

type Sent = { url: string; body: Record<string, any> };
let sent: Sent[] = [];
let vapiCall: Record<string, unknown> = {};

function mockFetch() {
  sent = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      sent.push({ url, body });
      if (url.startsWith('https://hooks.zapier.com')) return new Response('{"status":"success"}', { status: 200 });
      if (url === 'https://api.vapi.ai/call' && init.method === 'POST') {
        expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${VAPI_KEY}`);
        return Response.json({ id: 'call-1', status: 'queued' }, { status: 201 });
      }
      if (url === 'https://api.vapi.ai/call/call-1') return Response.json(vapiCall);
      return new Response('{}', { status: 404 });
    }),
  );
}

const zapierEvents = () => sent.filter((s) => s.url === HOOK).map((s) => s.body);
const flush = () => new Promise((r) => setTimeout(r, 20));

beforeAll(async () => {
  agent = await loggedInAgent();
});
afterEach(() => vi.unstubAllGlobals());

describe('Zapier', () => {
  it('only accepts an https webhook and never sends it back to the browser', async () => {
    await send('put', '/settings/keys', { zapierWebhookUrl: 'http://hooks.zapier.com/x' }).expect(400);
    const res = await send('put', '/settings/keys', { zapierWebhookUrl: HOOK }).expect(200);
    expect(JSON.stringify(res.body)).not.toContain('hooks.zapier.com');
    expect(res.body).toMatchObject({ hasZapierWebhook: true, zapierEvents: { leadAdded: true, statusChanged: false, callFinished: true } });
    await send('put', '/settings/integrations', { zapierEvents: { leadAdded: true, statusChanged: true, callFinished: true } }).expect(200);
  });

  it('sends a test event', async () => {
    mockFetch();
    await send('post', '/settings/zapier/test').expect(200);
    expect(zapierEvents()[0]).toMatchObject({ event: 'test', lead: { business_name: 'Test Plumbing Co' } });
  });

  it('sends a new lead once its website has been checked, and stage changes', async () => {
    mockFetch();
    const lead = (await send('post', '/leads', { name: 'Hook Me Roofing', region: 'Brisbane', niche: 'Construction', website: 'hookme.com.au', phone: '07 3000 1234' }).expect(201)).body;
    await checkQueue.idle();
    await flush();
    const added = zapierEvents().filter((e) => e.event === 'lead.added');
    expect(added).toHaveLength(1);
    expect(added[0].lead).toMatchObject({ business_name: 'Hook Me Roofing', site_score: 30, site_issues: 'Not mobile-friendly', status: 'New' });
    expect(added[0].lead.score).toBeGreaterThan(0);

    // A recheck is not a new lead.
    await send('post', `/leads/${lead.id}/recheck`).expect(200);
    await checkQueue.idle();
    await flush();
    expect(zapierEvents().filter((e) => e.event === 'lead.added')).toHaveLength(1);

    await send('patch', `/leads/${lead.id}`, { status: 'Interested' }).expect(200);
    await flush();
    expect(zapierEvents().find((e) => e.event === 'lead.stage_changed')).toMatchObject({ previous_status: 'New', lead: { status: 'Interested' } });
  });

  it('always sends the email and every lead field the Zaps use', async () => {
    mockFetch();
    await send('post', '/leads', { name: 'Mail Me Plumbing', region: 'Gold Coast', niche: 'Construction', email: 'hello@mailme.com.au', website: 'mailme.com.au' }).expect(201);
    await send('post', '/leads', { name: 'No Mail Cafe', region: 'Brisbane', website: 'nomail.com.au' }).expect(201);
    await checkQueue.idle();
    await flush();
    const added = zapierEvents().filter((e) => e.event === 'lead.added');
    const withMail = added.find((e) => e.lead.business_name === 'Mail Me Plumbing')!;
    expect(withMail.lead.email).toBe('hello@mailme.com.au');
    expect(typeof withMail.sent_at).toBe('string');
    for (const key of ['business_name', 'score', 'niche', 'suburb', 'region', 'phone', 'email', 'website', 'has_website', 'site_score', 'site_issues', 'google_rating', 'review_count', 'why_this_lead', 'status', 'link']) {
      expect(withMail.lead).toHaveProperty(key);
    }
    expect(withMail).not.toHaveProperty('call'); // only call events have it
    expect(added.find((e) => e.lead.business_name === 'No Mail Cafe')!.lead).toHaveProperty('email', null);
  });

  it('sends lead.stage_changed when Autopilot moves a quiet lead to Lost', async () => {
    const { closeStaleLeads } = await import('../server/services/autopilot');
    saveSettings({ autopilot: { ...getSettings().autopilot, enabled: true, closeAfterDays: 30 } });
    const lead = (await send('post', '/leads', { name: 'Gone Quiet Glazing', region: 'Brisbane' }).expect(201)).body;
    await send('patch', `/leads/${lead.id}`, { status: 'Contacted' }).expect(200);
    const longAgo = new Date(Date.now() - 60 * 86400_000).toISOString();
    db.update(schema.businesses).set({ statusChangedAt: longAgo, followUpDate: null }).where(eq(schema.businesses.id, lead.id)).run();
    db.delete(schema.outreach).where(eq(schema.outreach.businessId, lead.id)).run();
    mockFetch();
    closeStaleLeads();
    await flush();
    expect(zapierEvents().find((e) => e.event === 'lead.stage_changed' && e.lead.business_name === 'Gone Quiet Glazing')).toMatchObject({
      previous_status: 'Contacted',
      lead: { status: 'Lost' },
    });
  });

  it('skips new leads under the minimum score and respects switched-off events', async () => {
    await send('put', '/settings/integrations', { zapierMinScore: 100, zapierEvents: { leadAdded: true, statusChanged: false, callFinished: true } }).expect(200);
    mockFetch();
    const lead = (await send('post', '/leads', { name: 'Low Score Cafe', region: 'Brisbane', website: 'lowscore.com.au' }).expect(201)).body;
    await checkQueue.idle();
    await send('patch', `/leads/${lead.id}`, { status: 'Contacted' }).expect(200);
    await flush();
    expect(zapierEvents()).toHaveLength(0);
    await send('put', '/settings/integrations', { zapierMinScore: 0, zapierEvents: { leadAdded: true, statusChanged: true, callFinished: true } }).expect(200);
  });
});

describe('Vapi (Riley)', () => {
  it('turns Australian numbers into +61 format', () => {
    expect(toE164('07 3000 1234')).toBe('+61730001234');
    expect(toE164('+61 412 345 678')).toBe('+61412345678');
    expect(toE164('0412 345 678')).toBe('+61412345678');
    expect(toE164('+1 415 555 0100')).toBe('+14155550100');
    expect(toE164('1234')).toBeNull();
    expect(toE164(null)).toBeNull();
  });

  it('explains ended reasons in plain words', () => {
    expect(outcomeFor('customer-did-not-answer')).toBe('No answer');
    expect(outcomeFor('voicemail')).toBe('Voicemail');
    expect(outcomeFor('customer-ended-call')).toBe('Answered (Riley)');
    expect(outcomeFor('assistant-ended-call')).toBe('Answered (Riley)');
  });

  it('asks for setup first', async () => {
    const lead = (await agent.get('/api/leads').expect(200)).body.leads[0];
    const res = await send('post', `/leads/${lead.id}/vapi-call`).expect(400);
    expect(res.body.error).toMatch(/Finish the Vapi setup/);
  });

  it('starts a call, then logs it when it ends', async () => {
    const res = await send('put', '/settings/keys', { vapiApiKey: VAPI_KEY }).expect(200);
    expect(JSON.stringify(res.body)).not.toContain(VAPI_KEY);
    const ready = await send('put', '/settings/integrations', { vapiAssistantId: 'asst-1', vapiPhoneNumberId: 'phone-1' }).expect(200);
    expect(ready.body.vapiReady).toBe(true);

    const lead = (await send('post', '/leads', { name: 'Ring Me Electrical', region: 'Gold Coast', website: 'ringme.com.au', phone: '0412 345 678' }).expect(201)).body;
    await checkQueue.idle();

    mockFetch();
    const started = await send('post', `/leads/${lead.id}/vapi-call`).expect(201);
    expect(started.body).toMatchObject({ callId: 'call-1', number: '+61412345678' });
    const create = sent.find((s) => s.url === 'https://api.vapi.ai/call')!.body;
    expect(create).toMatchObject({
      assistantId: 'asst-1',
      phoneNumberId: 'phone-1',
      customer: { number: '+61412345678' },
      assistantOverrides: { variableValues: { business_name: 'Ring Me Electrical', website_problems: 'Not mobile-friendly', has_website: 'yes' } },
    });
    expect(getSettings().vapiPendingCalls).toHaveLength(1);
    // Can't double-call
    await send('post', `/leads/${lead.id}/vapi-call`).expect(409);

    // Still ringing: nothing logged yet
    vapiCall = { id: 'call-1', status: 'in-progress' };
    expect((await pollCalls()).logged).toBe(0);

    vapiCall = {
      id: 'call-1',
      status: 'ended',
      endedReason: 'customer-ended-call',
      startedAt: '2026-12-15T00:00:00.000Z',
      endedAt: '2026-12-15T00:02:05.000Z',
      analysis: { summary: 'Owner is interested, call back Thursday.' },
      artifact: { transcript: 'AI: Hi…\nUser: Sure…', recordingUrl: 'https://storage.vapi.ai/rec.wav' },
    };
    expect((await pollCalls()).logged).toBe(1);
    await flush();
    expect(getSettings().vapiPendingCalls).toHaveLength(0);

    const detail = (await agent.get(`/api/leads/${lead.id}`).expect(200)).body;
    expect(detail.status).toBe('Contacted');
    const callEntry = detail.outreach.find((o: { type: string }) => o.type === 'call');
    expect(callEntry.outcome).toBe('Answered (Riley)');
    expect(callEntry.notes).toContain('Owner is interested');
    expect(callEntry.notes).toContain('Length: 2m 5s');

    const finished = zapierEvents().find((e) => e.event === 'call.finished');
    expect(finished).toMatchObject({ call: { outcome: 'Answered (Riley)', summary: 'Owner is interested, call back Thursday.' }, lead: { business_name: 'Ring Me Electrical' } });
    expect(finished!.call).toHaveProperty('recording_url');
    expect(zapierEvents().find((e) => e.event === 'lead.stage_changed')).toMatchObject({ previous_status: 'New' });
  });

  it('gives up on a call it cannot read after a day', async () => {
    saveSettings({ vapiPendingCalls: [{ callId: 'gone', leadId: 1, startedAt: new Date(Date.now() - 2 * 86400_000).toISOString() }] });
    mockFetch();
    await pollCalls();
    expect(getSettings().vapiPendingCalls).toHaveLength(0);
  });
});
