import * as cheerio from 'cheerio';

const SOCIAL_HOSTS = ['facebook.com', 'fb.com', 'fb.me', 'instagram.com', 'linktr.ee', 'tiktok.com', 'linkin.bio'];

const DIY_BUILDERS: { name: string; test: RegExp }[] = [
  { name: 'Wix', test: /static\.wixstatic\.com|wix\.com website builder|_wixCssImports|wix-warmup-data/i },
  { name: 'Weebly', test: /weebly\.com|editmysite\.com|weebly-footer/i },
  { name: 'GoDaddy', test: /img1\.wsimg\.com|go daddy website builder|godaddy website builder|websites\.godaddy\.com/i },
  { name: 'Jimdo', test: /jimdo(cdn)?\.com|jimdo website/i },
  { name: 'Site123', test: /site123\.(com|me)|cdn-cms\.f-static/i },
  { name: 'Webnode', test: /webnode\.(com|page)/i },
];

/** Adds https:// if there's no scheme. Returns null for anything that isn't a valid http(s) URL. */
export function normalizeUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let s = raw.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s.replace(/^\/+/, '')}`;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname.includes('.') && u.hostname !== 'localhost') return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Hostname without "www.", lower-case. */
export function hostOf(raw: string | null | undefined): string | null {
  const url = normalizeUrl(raw);
  if (!url) return null;
  return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
}

export function isSocialUrl(raw: string | null | undefined): boolean {
  const host = hostOf(raw);
  if (!host) return false;
  return SOCIAL_HOSTS.some((s) => host === s || host.endsWith(`.${s}`));
}

export interface AnalyzeInput {
  html: string;
  finalUrl: string;
  loadMs: number;
  now?: Date;
}

export interface AnalyzeResult {
  score: number;
  issues: string[];
  isHttps: boolean;
  isMobileFriendly: boolean;
  copyrightYear: number | null;
  builder: string | null;
}

/** Each problem found takes points off a perfect 100. */
export const PENALTIES = {
  notHttps: 15,
  notMobile: 25,
  verySlow: 20,
  slow: 10,
  noTitle: 10,
  noDescription: 5,
  noContact: 10,
  littleContent: 10,
  outdated: 15,
  diyBuilder: 10,
  poorPagespeed: 10,
};

export function findCopyrightYear(text: string, now = new Date()): number | null {
  const re = /(?:©|\(c\)|copyright)[^0-9]{0,25}((?:19|20)\d{2})(?:\s*[-–—]\s*((?:19|20)\d{2}))?/gi;
  let best: number | null = null;
  for (const m of text.matchAll(re)) {
    const year = Number(m[2] ?? m[1]);
    if (year > now.getFullYear() + 1) continue;
    if (best === null || year > best) best = year;
  }
  return best;
}

export function detectBuilder(html: string): string | null {
  return DIY_BUILDERS.find((b) => b.test.test(html))?.name ?? null;
}

export function analyzeHtml({ html, finalUrl, loadMs, now = new Date() }: AnalyzeInput): AnalyzeResult {
  const $ = cheerio.load(html);
  const issues: string[] = [];
  let score = 100;
  const penalise = (issue: string, points: number) => {
    issues.push(issue);
    score -= points;
  };

  const isHttps = finalUrl.startsWith('https:');
  if (!isHttps) penalise('Not secure (no https)', PENALTIES.notHttps);

  const viewport = $('meta[name="viewport" i]').attr('content') ?? '';
  const isMobileFriendly = /width\s*=/i.test(viewport) || /initial-scale/i.test(viewport);
  if (!isMobileFriendly) penalise('Not mobile-friendly', PENALTIES.notMobile);

  const secs = (loadMs / 1000).toFixed(1);
  if (loadMs > 4000) penalise(`Slow to load (${secs}s)`, PENALTIES.verySlow);
  else if (loadMs > 2500) penalise(`A bit slow (${secs}s)`, PENALTIES.slow);

  if (!$('title').first().text().trim()) penalise('No page title', PENALTIES.noTitle);
  if (!($('meta[name="description" i]').attr('content') ?? '').trim()) {
    penalise('No meta description (hurts Google results)', PENALTIES.noDescription);
  }

  const hasContact =
    $('a[href^="tel:" i], a[href^="mailto:" i], form').length > 0 ||
    $('a')
      .toArray()
      .some((a) => /contact|enquir|book/i.test(`${$(a).attr('href') ?? ''} ${$(a).text()}`));
  if (!hasContact) penalise('No phone number or contact link', PENALTIES.noContact);

  // Copyright is usually in the footer, so read the text before stripping anything.
  const fullText = $('body').text();
  const copyrightYear = findCopyrightYear(fullText, now);
  if (copyrightYear !== null && copyrightYear < now.getFullYear() - 2) {
    penalise(`Looks outdated (copyright ${copyrightYear})`, PENALTIES.outdated);
  }

  $('script, style, noscript, template, svg').remove();
  const words = $('body').text().split(/\s+/).filter((w) => /[a-z]{2,}/i.test(w)).length;
  if (words < 120) penalise('Very little content on the page', PENALTIES.littleContent);

  const builder = detectBuilder(html);
  if (builder) penalise(`Built with a basic DIY builder (${builder})`, PENALTIES.diyBuilder);

  return { score: Math.max(0, score), issues, isHttps, isMobileFriendly, copyrightYear, builder };
}
