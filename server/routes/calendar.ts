import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, gte, lt, lte } from 'drizzle-orm';
import { taskRows } from '../services/folder.js';
import { db, schema } from '../db/index.js';
import { validate } from '../validate.js';
import { addDays, localDate } from '../../shared/dates.js';
import type { CalendarData } from '../../shared/types.js';

export const calendarRouter = Router();

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date');
/** YYYY-MM-DD (local) → the ISO moment that day starts, for comparing with stored timestamps. */
const startOf = (d: string) => {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(y, m - 1, dd).toISOString();
};

/** What happened between two dates: logged calls/emails/visits/notes, Find now searches and tasks. Follow-ups come from the lead list. */
calendarRouter.get('/', (req, res) => {
  const q = validate(z.object({ from: day, to: day }), req.query, res);
  if (!q) return;
  if (q.to < q.from) return res.status(400).json({ error: '“to” must be on or after “from”' });
  if (q.to > addDays(q.from, 62)) return res.status(400).json({ error: 'Ask for at most 62 days at a time' });
  const from = startOf(q.from);
  const until = startOf(addDays(q.to, 1));

  const activity = db
    .select({
      id: schema.outreach.id,
      businessId: schema.outreach.businessId,
      name: schema.businesses.name,
      status: schema.businesses.status,
      type: schema.outreach.type,
      outcome: schema.outreach.outcome,
      notes: schema.outreach.notes,
      createdAt: schema.outreach.createdAt,
    })
    .from(schema.outreach)
    .innerJoin(schema.businesses, eq(schema.businesses.id, schema.outreach.businessId))
    .where(and(gte(schema.outreach.createdAt, from), lt(schema.outreach.createdAt, until)))
    .orderBy(desc(schema.outreach.createdAt))
    .limit(2000)
    .all()
    .map((a) => ({ ...a, date: localDate(new Date(a.createdAt)) }));

  const hunts = db
    .select()
    .from(schema.hunts)
    .where(and(gte(schema.hunts.startedAt, from), lt(schema.hunts.startedAt, until)))
    .orderBy(desc(schema.hunts.id))
    .all()
    .map((h) => ({ id: h.id, date: localDate(new Date(h.startedAt)), status: h.status, added: h.added, region: h.region, niche: h.niche }));

  // Tasks sit on their due day, done or not.
  const tasks = taskRows(and(gte(schema.tasks.dueDate, q.from), lte(schema.tasks.dueDate, q.to)));

  const data: CalendarData = { from: q.from, to: q.to, activity, hunts, tasks };
  res.json(data);
});
