import dns from 'node:dns/promises';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { analyzeHtml, isSocialUrl, normalizeUrl, PENALTIES } from './analyze.js';

export const TIMEOUT_MS = 12_000;
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 LeadForgeSiteCheck/1.0';

export interface SiteCheckResult {
  score: number;
  hasWebsite: boolean;
  issues: string[];
  loadMs: number | null;
  isHttps: boolean | null;
  isMobileFriendly: boolean | null;
  copyrightYear: number | null;
  pagespeedMobile: number | null;
  screenshotPath: string | null;
  finalUrl: string | null;
}

export interface CheckOptions {
  /** Tests run a local web server; real checks never fetch private/local addresses. */
  allowPrivate?: boolean;
  pagespeedKey?: string;
  screenshotFile?: string;
  timeoutMs?: number;
  now?: Date;
}

const blank = (partial: Partial<SiteCheckResult>): SiteCheckResult => ({
  score: 0,
  hasWebsite: true,
  issues: [],
  loadMs: null,
  isHttps: null,
  isMobileFriendly: null,
  copyrightYear: null,
  pagespeedMobile: null,
  screenshotPath: null,
  finalUrl: null,
  ...partial,
});

const privateRanges = new net.BlockList();
for (const [addr, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
] as const) privateRanges.addSubnet(addr, prefix, 'ipv4');
for (const [addr, prefix] of [['::1', 128], ['::', 128], ['fc00::', 7], ['fe80::', 10]] as const) {
  privateRanges.addSubnet(addr, prefix, 'ipv6');
}

function isPrivateAddress(ip: string): boolean {
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return privateRanges.check(mapped[1], 'ipv4');
  return privateRanges.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');
}

/** Business websites come from Hermes (untrusted), so never let them point the checker at this Mac or the local network. */
async function assertPublicHost(url: URL) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((a) => a.address);
  if (addrs.length === 0 || addrs.some(isPrivateAddress)) throw new PrivateAddressError();
}

class PrivateAddressError extends Error {}

async function readBody(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    chunks.push(value);
    if (total > MAX_BYTES) {
      await reader.cancel();
      break;
    }
  }
  return Buffer.concat(chunks).toString('utf8');
}

interface FetchOutcome {
  status: number;
  finalUrl: string;
  html: string;
  contentType: string;
  loadMs: number;
}

async function fetchPage(startUrl: string, opts: CheckOptions): Promise<FetchOutcome> {
  const signal = AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS);
  const started = performance.now();
  let url = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const parsed = new URL(url);
    if (!opts.allowPrivate) await assertPublicHost(parsed);
    const res = await fetch(url, {
      redirect: 'manual',
      signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' },
    });
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      const next = new URL(location, url);
      if (next.protocol !== 'http:' && next.protocol !== 'https:') throw new Error('Bad redirect');
      url = next.href;
      continue;
    }
    const html = await readBody(res);
    return {
      status: res.status,
      finalUrl: url,
      html,
      contentType: res.headers.get('content-type') ?? '',
      loadMs: Math.round(performance.now() - started),
    };
  }
  throw new Error('Too many redirects');
}

async function pagespeedScore(url: string, key: string): Promise<number | null> {
  try {
    const api = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');
    api.searchParams.set('url', url);
    api.searchParams.set('strategy', 'mobile');
    api.searchParams.set('category', 'performance');
    api.searchParams.set('key', key);
    const res = await fetch(api, { signal: AbortSignal.timeout(90_000) });
    if (!res.ok) return null;
    const data = (await res.json()) as { lighthouseResult?: { categories?: { performance?: { score?: number } } } };
    const s = data.lighthouseResult?.categories?.performance?.score;
    return typeof s === 'number' ? Math.round(s * 100) : null;
  } catch {
    return null;
  }
}

let playwrightMissing = false;

/** Optional: homepage screenshot with Playwright. Quietly does nothing if Playwright isn't installed. */
async function takeScreenshot(url: string, file: string): Promise<string | null> {
  if (playwrightMissing) return null;
  let chromium: { launch: (o?: object) => Promise<any> };
  try {
    const name = 'playwright';
    ({ chromium } = await import(/* @vite-ignore */ name));
  } catch {
    playwrightMissing = true;
    return null;
  }
  let browser: any;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(url, { timeout: 20_000, waitUntil: 'load' });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await page.screenshot({ path: file });
    return file;
  } catch {
    return null;
  } finally {
    await browser?.close().catch(() => {});
  }
}

/** Check a business website and return a 0–100 score plus plain-English problems. */
export async function checkWebsite(website: string | null | undefined, opts: CheckOptions = {}): Promise<SiteCheckResult> {
  const raw = website?.trim();
  if (!raw) return blank({ hasWebsite: false, issues: ['No website'] });
  if (isSocialUrl(raw)) return blank({ hasWebsite: false, issues: ['Only a social media page'] });

  const url = normalizeUrl(raw);
  if (!url) return blank({ issues: ['Website does not load (address is not valid)'] });

  const hadScheme = /^https?:\/\//i.test(raw);
  const attempts = hadScheme ? [url] : [url, url.replace(/^https:/, 'http:')];

  let page: FetchOutcome | null = null;
  let failure = 'Website does not load';
  for (const attempt of attempts) {
    try {
      page = await fetchPage(attempt, opts);
      break;
    } catch (err) {
      if (err instanceof PrivateAddressError) return blank({ issues: ['Website does not load (points to a private address)'] });
      const name = (err as Error)?.name;
      failure =
        name === 'TimeoutError' || name === 'AbortError'
          ? `Website does not load (took longer than ${+((opts.timeoutMs ?? TIMEOUT_MS) / 1000).toFixed(1)}s)`
          : 'Website does not load';
    }
  }

  if (!page) return blank({ issues: [failure] });
  if (isSocialUrl(page.finalUrl)) return blank({ hasWebsite: false, issues: ['Only a social media page'] });
  if (page.status >= 400) {
    return blank({ issues: [`Website does not load (error ${page.status})`], loadMs: page.loadMs, finalUrl: page.finalUrl, isHttps: page.finalUrl.startsWith('https:') });
  }

  const html = /html|xml|text\/plain/i.test(page.contentType) || !page.contentType ? page.html : '';
  const analysis = analyzeHtml({ html, finalUrl: page.finalUrl, loadMs: page.loadMs, now: opts.now });
  const result = blank({
    score: analysis.score,
    issues: analysis.issues,
    loadMs: page.loadMs,
    isHttps: analysis.isHttps,
    isMobileFriendly: analysis.isMobileFriendly,
    copyrightYear: analysis.copyrightYear,
    finalUrl: page.finalUrl,
  });

  if (opts.pagespeedKey) {
    const ps = await pagespeedScore(page.finalUrl, opts.pagespeedKey);
    result.pagespeedMobile = ps;
    if (ps !== null && ps < 50) {
      result.issues.push(`Poor Google mobile speed score (${ps}/100)`);
      result.score = Math.max(0, result.score - PENALTIES.poorPagespeed);
    }
  }

  if (opts.screenshotFile) result.screenshotPath = await takeScreenshot(page.finalUrl, opts.screenshotFile);

  return result;
}
