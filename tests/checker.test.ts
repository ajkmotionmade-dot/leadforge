import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { checkWebsite } from '../server/checker/check';
import { analyzeHtml, findCopyrightYear, isSocialUrl, normalizeUrl, hostOf } from '../server/checker/analyze';

const NOW = new Date('2026-12-10T10:00:00');
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i % 10 ? 'a' : 'b'}`).join(' ');

const GOOD_PAGE = `<!doctype html><html><head>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Smith Plumbing — Chermside</title>
  <meta name="description" content="Local plumbers in Chermside.">
</head><body>
  <h1>Smith Plumbing</h1><p>${words(200)}</p>
  <a href="tel:0730000000">Call us</a>
  <footer>© 2026 Smith Plumbing</footer>
</body></html>`;

const OLD_PAGE = `<html><head><link href="https://static.wixstatic.com/x.css"></head>
<body><p>Welcome to our site</p><footer>Copyright © 2015 - 2019 Old Mate Cafe</footer></body></html>`;

let server: http.Server;
let base = '';

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const send = (status: number, body: string, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'Content-Type': 'text/html', ...headers });
      res.end(body);
    };
    switch (req.url) {
      case '/good': return send(200, GOOD_PAGE);
      case '/old': return send(200, OLD_PAGE);
      case '/slow': return setTimeout(() => send(200, GOOD_PAGE), 2700);
      case '/broken': return send(500, 'oops');
      case '/missing': return send(404, 'not found');
      case '/to-good': return send(301, '', { Location: '/good' });
      case '/to-facebook': return send(302, '', { Location: 'https://www.facebook.com/oldmatecafe' });
      case '/hang': return; // never answers
      default: return send(404, '');
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const check = (path: string, extra = {}) => checkWebsite(`${base}${path}`, { allowPrivate: true, now: NOW, ...extra });

describe('website checker — no website', () => {
  it('scores 0 with "No website" when there is none', async () => {
    for (const w of [null, undefined, '', '   ']) {
      const r = await checkWebsite(w);
      expect(r).toMatchObject({ score: 0, hasWebsite: false, issues: ['No website'] });
    }
  });

  it('treats Facebook / Instagram / Linktree / TikTok as "Only a social media page"', async () => {
    for (const w of ['https://facebook.com/joes', 'www.instagram.com/joes', 'linktr.ee/joes', 'https://www.tiktok.com/@joes', 'm.facebook.com/joes']) {
      const r = await checkWebsite(w);
      expect(r.hasWebsite, w).toBe(false);
      expect(r.issues).toEqual(['Only a social media page']);
    }
  });
});

describe('website checker — real pages', () => {
  it('scores a modern site highly (only http is flagged on the local test server)', async () => {
    const r = await check('/good');
    expect(r.hasWebsite).toBe(true);
    expect(r.issues).toEqual(['Not secure (no https)']);
    expect(r.score).toBe(85);
    expect(r.isMobileFriendly).toBe(true);
    expect(r.isHttps).toBe(false);
    expect(r.copyrightYear).toBe(2026);
    expect(r.loadMs).toBeGreaterThanOrEqual(0);
  });

  it('lists every problem on an old DIY site in plain English', async () => {
    const r = await check('/old');
    expect(r.issues).toEqual(
      expect.arrayContaining([
        'Not secure (no https)',
        'Not mobile-friendly',
        'No page title',
        'No meta description (hurts Google results)',
        'No phone number or contact link',
        'Very little content on the page',
        'Looks outdated (copyright 2019)',
        'Built with a basic DIY builder (Wix)',
      ]),
    );
    expect(r.copyrightYear).toBe(2019);
    expect(r.isMobileFriendly).toBe(false);
    expect(r.score).toBeLessThan(20);
  });

  it('flags a slow site', async () => {
    const r = await check('/slow');
    expect(r.issues.some((i) => /^A bit slow \(2\.\ds\)$/.test(i))).toBe(true);
  });

  it('reports error pages as "Website does not load"', async () => {
    expect((await check('/broken')).issues).toEqual(['Website does not load (error 500)']);
    const missing = await check('/missing');
    expect(missing).toMatchObject({ score: 0, hasWebsite: true, issues: ['Website does not load (error 404)'] });
  });

  it('follows redirects', async () => {
    const r = await check('/to-good');
    expect(r.finalUrl).toBe(`${base}/good`);
    expect(r.score).toBe(85);
  });

  it('spots a website that just redirects to Facebook', async () => {
    const r = await check('/to-facebook');
    expect(r).toMatchObject({ hasWebsite: false, issues: ['Only a social media page'] });
  });

  it('gives up after the timeout', async () => {
    const r = await check('/hang', { timeoutMs: 400 });
    expect(r.issues).toEqual(['Website does not load (took longer than 0.4s)']);
  });

  it('reports sites that do not exist', async () => {
    const r = await checkWebsite('https://this-domain-does-not-exist-leadforge.invalid', { timeoutMs: 3000 });
    expect(r.issues[0]).toMatch(/^Website does not load/);
    expect(r.score).toBe(0);
  });

  it('refuses to fetch this computer or the local network (untrusted URLs from Hermes)', async () => {
    const r = await checkWebsite(`${base}/good`); // no allowPrivate
    expect(r.issues).toEqual(['Website does not load (points to a private address)']);
    const r2 = await checkWebsite('http://192.168.1.1/');
    expect(r2.issues).toEqual(['Website does not load (points to a private address)']);
  });

  it('rejects non-web addresses', async () => {
    const r = await checkWebsite('javascript:alert(1)');
    expect(r.issues).toEqual(['Website does not load (address is not valid)']);
  });
});

describe('website checker — helpers', () => {
  it('normalizes addresses', () => {
    expect(normalizeUrl('example.com.au')).toBe('https://example.com.au/');
    expect(normalizeUrl('http://example.com')).toBe('http://example.com/');
    expect(normalizeUrl('ftp://example.com')).toBeNull();
    expect(normalizeUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeUrl('not a url')).toBeNull();
    expect(hostOf('https://WWW.Example.com.au/page')).toBe('example.com.au');
  });

  it('knows social pages', () => {
    expect(isSocialUrl('facebook.com/x')).toBe(true);
    expect(isSocialUrl('https://notfacebook.com')).toBe(false);
    expect(isSocialUrl('https://smithplumbing.com.au')).toBe(false);
  });

  it('finds the latest copyright year', () => {
    expect(findCopyrightYear('© 2018', NOW)).toBe(2018);
    expect(findCopyrightYear('Copyright 2012-2020 Acme', NOW)).toBe(2020);
    expect(findCopyrightYear('(c) 2024', NOW)).toBe(2024);
    expect(findCopyrightYear('Founded in 1999', NOW)).toBeNull();
  });

  it('marks very slow sites and only flags copyright older than 2 years', () => {
    const r = analyzeHtml({ html: GOOD_PAGE.replace('2026', '2024'), finalUrl: 'https://x.com/', loadMs: 4600, now: NOW });
    expect(r.issues).toEqual(['Slow to load (4.6s)']);
    expect(r.score).toBe(80);
    const old = analyzeHtml({ html: GOOD_PAGE.replace('2026', '2023'), finalUrl: 'https://x.com/', loadMs: 100, now: NOW });
    expect(old.issues).toEqual(['Looks outdated (copyright 2023)']);
  });

  it('detects other DIY builders', () => {
    const r = analyzeHtml({ html: GOOD_PAGE.replace('</head>', '<script src="https://img1.wsimg.com/x.js"></script></head>'), finalUrl: 'https://x.com/', loadMs: 100, now: NOW });
    expect(r.issues).toEqual(['Built with a basic DIY builder (GoDaddy)']);
  });
});
