import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { getSettings, saveSettings } from './settings.js';
import { notifyStatusChanged } from './zapier.js';
import { addDays, localDate } from '../../shared/dates.js';
import { OPEN_STATUSES, type Status } from '../../shared/constants.js';

/**
 * Autopilot keeps every open lead on the calendar:
 * - a new lead gets its first follow-up date
 * - moving a lead to a new stage sets the next follow-up for that stage (Won/Lost clears it)
 * - logging a call, email or visit pushes the next follow-up out again
 * - a lead nobody has heard from in a long time moves to Lost (with a note saying why)
 */

/** The follow-up date for a lead that just entered `status` (or was just contacted). `undefined` = autopilot is off, leave it alone. */
export function followUpFor(status: Status, from = localDate()): string | null | undefined {
  const { autopilot } = getSettings();
  if (!autopilot.enabled) return undefined;
  if (status === 'Won' || status === 'Lost') return null;
  return addDays(from, autopilot.days[status]);
}

/** Called after a call, email or visit is logged. */
export function rescheduleAfterContact(id: number, status: Status) {
  const date = followUpFor(status);
  if (date === undefined) return;
  db.update(schema.businesses).set({ followUpDate: date }).where(eq(schema.businesses.id, id)).run();
}

/** Open leads with no follow-up date get one (only done once, so clearing a date later sticks). */
export function backfillFollowUps(): number {
  const s = getSettings();
  if (!s.autopilot.enabled || s.autopilotBackfilled) return 0;
  let changed = 0;
  db.transaction((tx) => {
    for (const status of OPEN_STATUSES) {
      changed += tx
        .update(schema.businesses)
        .set({ followUpDate: followUpFor(status, localDate()) as string })
        .where(and(eq(schema.businesses.status, status), isNull(schema.businesses.followUpDate)))
        .run().changes;
    }
  });
  saveSettings({ autopilotBackfilled: true });
  return changed;
}

const CHASED: Status[] = ['Contacted', 'Interested', 'Proposal Sent'];

/**
 * Leads that have gone quiet: in a chased stage, no stage change and nothing logged for `closeAfterDays`,
 * and no follow-up booked for today or later. They move to Lost with a note.
 */
export function closeStaleLeads(now = new Date()): { id: number; name: string }[] {
  const { autopilot } = getSettings();
  if (!autopilot.enabled || autopilot.closeAfterDays <= 0) return [];
  const cutoff = new Date(now.getTime() - autopilot.closeAfterDays * 86400_000).toISOString();
  const today = localDate(now);
  // Table names spelled out: drizzle leaves columns unqualified here, and a bare "id" would mean outreach.id.
  const lastOutreach = sql<string | null>`(select max(o.created_at) from outreach o where o.business_id = businesses.id)`;

  const stale = db
    .select({ id: schema.businesses.id, name: schema.businesses.name, status: schema.businesses.status, followUpDate: schema.businesses.followUpDate, statusChangedAt: schema.businesses.statusChangedAt, lastOutreach })
    .from(schema.businesses)
    .where(inArray(schema.businesses.status, CHASED))
    .all()
    .filter((b) => {
      const last = [b.statusChangedAt, b.lastOutreach].filter(Boolean).sort().at(-1) ?? '';
      return last < cutoff && !(b.followUpDate && b.followUpDate >= today);
    });
  if (!stale.length) return [];

  const at = now.toISOString();
  db.transaction((tx) => {
    for (const b of stale) {
      tx.update(schema.businesses)
        .set({ status: 'Lost', statusChangedAt: at, updatedAt: at, followUpDate: null })
        .where(eq(schema.businesses.id, b.id))
        .run();
      tx.insert(schema.outreach)
        .values({
          businessId: b.id,
          type: 'note',
          outcome: 'Closed automatically',
          notes: `No reply in ${autopilot.closeAfterDays} days, so Autopilot moved this lead to Lost. Drag it back on the Pipeline if that's wrong.`,
          createdAt: at,
        })
        .run();
    }
  });
  // Tell Zapier too (capped, like bulk moves, so a first run on old data can't flood it).
  for (const b of stale.slice(0, 50)) notifyStatusChanged(b.id, b.status as Status, 'Lost');
  return stale.map(({ id, name }) => ({ id, name }));
}

/** Runs at start-up and every hour. */
export function runAutopilot() {
  const filled = backfillFollowUps();
  const closed = closeStaleLeads();
  if (filled) console.log(`Autopilot: gave ${filled} lead(s) a follow-up date.`);
  if (closed.length) console.log(`Autopilot: moved ${closed.length} quiet lead(s) to Lost.`);
  return { filled, closed };
}
