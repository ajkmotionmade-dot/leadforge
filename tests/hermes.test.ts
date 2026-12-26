import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import request from 'supertest';
import { app, loggedInAgent } from './helpers';
import { ensureToken } from '../server/services/token';
import { checkQueue } from '../server/services/checkQueue';
import { db, schema } from '../server/db';
import { config } from '../server/config';

let token = '';
const checked: number[] = [];

// The real queue would fetch websites over the internet; record the ids and save a fake result instead.
checkQueue.runner = async (id) => {
  checked.push(id);
  db.insert(schema.siteChecks).values({ businessId: id, score: 35, hasWebsite: true, issues: ['Not mobile-friendly'] }).run();
};

const EXAMPLE = {
  business_name: 'Example Plumbing',
  phone: '07 3000 0000',
  email: 'info@example.com.au',
  website: 'example.com.au',
  address: '1 Main St, Chermside QLD 4032',
  suburb: 'Chermside',
  location: 'Brisbane',
  niche: 'Construction',
  rating: 4.8,
  review_count: 90,
  socials: ['https://facebook.com/exampleplumbing'],
  reason: '4.8 stars from 90 reviews, site is not mobile-friendly',
};

const hermes = () => ({
  get: (path: string) => request(app).get(`/api/hermes${path}`).set('X-Hub-Token', token),
  post: (path: string, body: unknown) => request(app).post(`/api/hermes${path}`).set('X-Hub-Token', token).send(body as object),
});

beforeAll(() => {
  token = ensureToken();
});

describe('Hermes token', () => {
  it('is created on first start in hermes-token.txt with mode 600', () => {
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(fs.readFileSync(config.tokenPath, 'utf8').trim()).toBe(token);
    expect(fs.statSync(config.tokenPath).mode & 0o777).toBe(0o600);
  });

  it('is required on every Hermes route', async () => {
    for (const path of ['/status', '/top', '/recent']) {
      await request(app).get(`/api/hermes${path}`).expect(401);
      await request(app).get(`/api/hermes${path}`).set('X-Hub-Token', 'wrong').expect(401);
    }
    await request(app).post('/api/hermes/leads').send({ leads: [EXAMPLE] }).expect(401);
  });
});

describe('GET /api/hermes/status', () => {
  it('returns ok with regions and niches', async () => {
    const res = await hermes().get('/status').expect(200);
    expect(res.body).toEqual({
      ok: true,
      regions: ['Brisbane', 'Gold Coast', 'Sunshine Coast'],
      niches: ['Construction', 'Barbers & Hair', 'Restaurants & Cafes', 'Cash Flow', 'Medical & Health', 'Automotive', 'Retail', 'Other'],
    });
  });
});

describe('POST /api/hermes/leads', () => {
  it('adds the example lead from the Hermes skill and queues a website check', async () => {
    const res = await hermes().post('/leads', { leads: [EXAMPLE] }).expect(200);
    expect(res.body).toEqual({ added: 1, skipped: 0, added_names: ['Example Plumbing'], skipped_details: [] });
    await checkQueue.idle();
    expect(checked).toHaveLength(1);

    // It appears in the app's Leads table with its website score
    const agent = await loggedInAgent();
    const leads = (await agent.get('/api/leads').expect(200)).body.leads;
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({
      name: 'Example Plumbing',
      source: 'hermes',
      status: 'New',
      region: 'Brisbane',
      niche: 'Construction',
      website: 'https://example.com.au/',
      siteScore: 35,
      siteIssues: ['Not mobile-friendly'],
      hermesReason: EXAMPLE.reason,
      googleRating: 4.8,
      reviewCount: 90,
      // site < 50 (+30), 4.8★/90 (+10), Construction (+10)
      score: 50,
    });
  });

  it('skips duplicates by name (any case), phone digits, or website domain', async () => {
    const res = await hermes()
      .post('/leads', {
        leads: [
          { ...EXAMPLE, business_name: 'EXAMPLE plumbing', phone: '', website: '' },
          { ...EXAMPLE, business_name: 'Example Plumbing Pty Ltd', phone: '+61 7 3000 0000', website: '' },
          { ...EXAMPLE, business_name: 'Another Name', phone: '', website: 'https://www.example.com.au/contact' },
          // Social pages are never treated as the same website
          { ...EXAMPLE, business_name: 'Joe’s Barber', phone: '0400 111 222', website: 'https://facebook.com/joes', niche: 'Barbers & Hair' },
          { ...EXAMPLE, business_name: 'Sue’s Salon', phone: '0400 333 444', website: 'https://facebook.com/sues', niche: 'Barbers & Hair' },
          // and the same business twice in one batch
          { ...EXAMPLE, business_name: 'Sue’s Salon', phone: '', website: '' },
        ],
      })
      .expect(200);
    expect(res.body.added).toBe(2);
    expect(res.body.added_names).toEqual(['Joe’s Barber', 'Sue’s Salon']);
    expect(res.body.skipped).toBe(4);
    expect(res.body.skipped_details.map((d: { reason: string }) => d.reason)).toEqual([
      'Duplicate: same name as "Example Plumbing"',
      'Duplicate: same phone as "Example Plumbing"',
      'Duplicate: same website (example.com.au) as "Example Plumbing"',
      'Duplicate: same name as "Sue’s Salon"',
    ]);
  });

  it('rejects unknown regions per lead without failing the batch, and maps unknown niches to Other', async () => {
    const res = await hermes()
      .post('/leads', {
        leads: [
          { business_name: 'Sydney Cafe', location: 'Sydney' },
          { business_name: 'Coast Laundromat', location: 'gold coast', niche: 'Laundromats' },
          { business_name: '', location: 'Brisbane' },
          { location: 'Brisbane' },
          { business_name: 'Bad Rating', location: 'Brisbane', rating: 9 },
        ],
      })
      .expect(200);
    expect(res.body.added_names).toEqual(['Coast Laundromat']);
    expect(res.body.skipped_details).toEqual([
      { name: 'Sydney Cafe', reason: 'Unknown location "Sydney" (use Brisbane, Gold Coast, Sunshine Coast)' },
      { name: 'Lead #3', reason: expect.stringMatching(/^Invalid: business_name/) },
      { name: 'Lead #4', reason: expect.stringMatching(/^Invalid: business_name/) },
      { name: 'Bad Rating', reason: expect.stringMatching(/^Invalid: rating/) },
    ]);
    const lead = db.select().from(schema.businesses).all().find((b) => b.name === 'Coast Laundromat')!;
    expect(lead.region).toBe('Gold Coast');
    expect(lead.niche).toBe('Other');
  });

  it('cleans untrusted data: only http(s) links are kept', async () => {
    const res = await hermes()
      .post('/leads', {
        leads: [
          {
            business_name: 'Sketchy <script>alert(1)</script>',
            location: 'Sunshine Coast',
            website: 'javascript:alert(1)',
            email: 'not-an-email',
            socials: ['https://instagram.com/ok', 'javascript:alert(1)', 'data:text/html,hi'],
            rating: '4.5',
            review_count: '1,200',
          },
        ],
      })
      .expect(200);
    expect(res.body.added).toBe(1);
    const lead = db.select().from(schema.businesses).all().find((b) => b.name.startsWith('Sketchy'))!;
    expect(lead.website).toBeNull();
    expect(lead.email).toBeNull();
    expect(lead.socials).toEqual(['https://instagram.com/ok']);
    expect(lead.googleRating).toBe(4.5);
    expect(lead.reviewCount).toBe(1200);
    // Stored as plain text — React renders it as text, never as HTML.
    expect(lead.name).toBe('Sketchy <script>alert(1)</script>');
  });

  it('accepts at most 50 leads per request', async () => {
    const leads = Array.from({ length: 51 }, (_, i) => ({ business_name: `Biz ${i}`, location: 'Brisbane' }));
    const res = await hermes().post('/leads', { leads }).expect(400);
    expect(res.body.error).toMatch(/50/);
    await hermes().post('/leads', { leads: [] }).expect(400);
    await hermes().post('/leads', { nope: true }).expect(400);
  });

  it('logs every run in hermes_runs', () => {
    const runs = db.select().from(schema.hermesRuns).all();
    expect(runs.length).toBe(4);
    expect(runs[0]).toMatchObject({ added: 1, skipped: 0 });
  });
});

describe('GET /api/hermes/top and /recent', () => {
  it('returns the best new leads first, in the agreed shape', async () => {
    await checkQueue.idle();
    const res = await hermes().get('/top?limit=2').expect(200);
    expect(res.body).toHaveLength(2);
    expect(res.body[0]).toEqual({
      id: expect.any(Number),
      business_name: 'Example Plumbing',
      score: 50,
      niche: 'Construction',
      location: 'Brisbane',
      phone: '07 3000 0000',
      website: 'https://example.com.au/',
      site_score: 35,
      site_issues: ['Not mobile-friendly'],
      reason: EXAMPLE.reason,
    });
    expect(res.body[0].score).toBeGreaterThanOrEqual(res.body[1].score);
  });

  it('lists recent Hermes leads so it can avoid repeats', async () => {
    const res = await hermes().get('/recent?days=14').expect(200);
    expect(res.body.map((r: { business_name: string }) => r.business_name)).toContain('Example Plumbing');
    expect(res.body[0]).toEqual({
      business_name: expect.any(String),
      suburb: expect.toBeOneOf([expect.any(String), null]),
      niche: expect.any(String),
      location: expect.any(String),
      added_at: expect.any(String),
    });
  });
});
