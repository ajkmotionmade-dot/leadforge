import { notExists, eq } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { checkQueue } from './checkQueue.js';
import { geocoder } from './geocode.js';
import { hunter } from './hunt.js';
import { runAutopilot } from './autopilot.js';
import { pollCalls } from './vapi.js';

/** On start-up, check any lead whose website has never been checked (e.g. the app was stopped mid-queue). */
export function startBackgroundWork() {
  hunter.recover();
  // Follow-up dates and closing quiet leads: now, then every hour.
  runAutopilot();
  setInterval(runAutopilot, 60 * 60_000).unref();
  const unchecked = db
    .select({ id: schema.businesses.id })
    .from(schema.businesses)
    .where(
      notExists(db.select().from(schema.siteChecks).where(eq(schema.siteChecks.businessId, schema.businesses.id))),
    )
    .all();
  if (unchecked.length) {
    console.log(`Checking ${unchecked.length} website(s) in the background…`);
    checkQueue.enqueue(...unchecked.map((r) => r.id));
  }
  // Map pins: look up any addresses not done yet, and retry every 10 minutes if offline.
  geocoder.kick();
  setInterval(() => geocoder.kick(), 10 * 60_000).unref();
  // Riley's calls: log any that have ended, now and every 2 minutes.
  const poll = () => void pollCalls().catch((err) => console.error('Checking Vapi calls failed:', err));
  poll();
  setInterval(poll, 2 * 60_000).unref();
}
