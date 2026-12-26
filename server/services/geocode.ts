import { and, eq, isNull, or, isNotNull, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import type { Business } from '../db/schema.js';
import { config } from '../config.js';

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const MIN_GAP_MS = 1100; // Nominatim policy: max 1 request per second
const USER_AGENT = 'LeadForge/1.0 (self-hosted lead tracker)';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function geocodeQueries(b: Pick<Business, 'address' | 'suburb' | 'region'>): string[] {
  const queries: string[] = [];
  if (b.address) {
    queries.push(/\b(qld|queensland|australia)\b/i.test(b.address) ? `${b.address}, Australia` : `${b.address}, ${b.suburb ?? b.region}, Queensland, Australia`);
  }
  if (b.suburb) queries.push(`${b.suburb}, Queensland, Australia`);
  return queries.map((q) => q.replace(/\s+/g, ' ').trim());
}

const needsGeocode = and(
  isNull(schema.businesses.geocodedAt),
  or(isNotNull(schema.businesses.address), isNotNull(schema.businesses.suburb)),
);

/** Background worker: looks up map pins for leads, one request per second, caching every answer. */
class Geocoder {
  private running = false;
  private lastRequest = 0;

  get pending(): number {
    return db.select({ n: sql<number>`count(*)` }).from(schema.businesses).where(needsGeocode).get()?.n ?? 0;
  }

  kick() {
    if (config.isTest || this.running) return;
    this.running = true;
    this.loop()
      .catch((err) => console.error('Geocoding paused:', (err as Error).message))
      .finally(() => {
        this.running = false;
      });
  }

  private async lookup(query: string): Promise<{ lat: number | null; lng: number | null }> {
    const cached = db.select().from(schema.geocodeCache).where(eq(schema.geocodeCache.query, query)).get();
    if (cached) return { lat: cached.lat, lng: cached.lng };

    const wait = this.lastRequest + MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastRequest = Date.now();

    const url = new URL(NOMINATIM);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('limit', '1');
    url.searchParams.set('countrycodes', 'au');
    url.searchParams.set('q', query);
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Nominatim answered ${res.status}`);
    const data = (await res.json()) as { lat: string; lon: string }[];
    const hit = data[0] ? { lat: Number(data[0].lat), lng: Number(data[0].lon) } : { lat: null, lng: null };
    db.insert(schema.geocodeCache).values({ query, ...hit }).onConflictDoNothing().run();
    return hit;
  }

  private async loop() {
    while (true) {
      const b = db.select().from(schema.businesses).where(needsGeocode).limit(1).get();
      if (!b) return;
      let point: { lat: number | null; lng: number | null } = { lat: null, lng: null };
      for (const q of geocodeQueries(b)) {
        point = await this.lookup(q);
        if (point.lat !== null) break;
      }
      db.update(schema.businesses)
        .set({ lat: point.lat, lng: point.lng, geocodedAt: new Date().toISOString() })
        .where(eq(schema.businesses.id, b.id))
        .run();
    }
  }
}

export const geocoder = new Geocoder();
