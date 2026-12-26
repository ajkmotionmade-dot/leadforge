/** Only ever link http(s) URLs — business data comes from the web and is untrusted. */
export function safeHref(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  const s = url.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : undefined;
  } catch {
    return undefined;
  }
}

export function telHref(phone: string | null | undefined) {
  if (!phone) return undefined;
  const digits = phone.replace(/[^\d+]/g, '');
  return digits.length >= 6 ? `tel:${digits}` : undefined;
}

export function mailHref(email: string | null | undefined, subject?: string, body?: string) {
  if (!email || !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email)) return undefined;
  const params = new URLSearchParams();
  if (subject) params.set('subject', subject);
  if (body) params.set('body', body);
  const qs = params.toString().replace(/\+/g, '%20');
  return `mailto:${email}${qs ? `?${qs}` : ''}`;
}

export function displayHost(url: string | null | undefined) {
  const href = safeHref(url);
  if (!href) return url ?? '';
  const u = new URL(href);
  return (u.hostname.replace(/^www\./, '') + (u.pathname !== '/' ? u.pathname : '')).replace(/\/$/, '');
}

export function mapsHref(address: string) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}

const dateFmt = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
const shortFmt = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short' });
const timeFmt = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** "2026-12-10" → "10 Dec 2026" (treated as a local date) */
export function formatDay(day: string | null | undefined, short = false) {
  if (!day) return '';
  const [y, m, d] = day.split('-').map(Number);
  return (short ? shortFmt : dateFmt).format(new Date(y, m - 1, d));
}

export function formatDateTime(iso: string) {
  return timeFmt.format(new Date(iso));
}

export function timeAgo(iso: string | null | undefined) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return dateFmt.format(new Date(iso));
}

export function plural(n: number, word: string, many = `${word}s`) {
  return `${n} ${n === 1 ? word : many}`;
}
