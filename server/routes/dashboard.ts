import { Router } from 'express';
import { desc } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { listLeads } from '../services/leads.js';
import { getSettings } from '../services/settings.js';
import { addDays, localDate } from '../../shared/dates.js';
import { STATUSES } from '../../shared/constants.js';
import type { DashboardData, ScorecardPeriod } from '../../shared/types.js';
import { buildScorecard, PERIODS } from '../services/scorecard.js';

export const dashboardRouter = Router();

function countBy<T>(items: T[], key: (t: T) => string, order: string[]) {
  const counts = new Map<string, number>(order.map((k) => [k, 0]));
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count }));
}

dashboardRouter.get('/', (_req, res) => {
  const leads = listLeads(); // already sorted best-first
  const settings = getSettings();
  const today = localDate();
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 86400_000).toISOString();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const open = leads.filter((l) => l.status !== 'Won' && l.status !== 'Lost');
  const due = open
    .filter((l) => l.followUpDate && l.followUpDate <= today)
    .sort((a, b) => a.followUpDate!.localeCompare(b.followUpDate!) || b.score - a.score);

  const start = addDays(today, -29);
  const addedByDay = Array.from({ length: 30 }, (_, i) => ({ day: addDays(start, i), count: 0 }));
  const dayIndex = new Map(addedByDay.map((d, i) => [d.day, i]));
  for (const l of leads) {
    const i = dayIndex.get(localDate(new Date(l.createdAt)));
    if (i !== undefined) addedByDay[i].count++;
  }

  const lastRun = db.select().from(schema.hermesRuns).orderBy(desc(schema.hermesRuns.id)).limit(1).get();

  const data: DashboardData = {
    totals: {
      all: leads.length,
      open: open.length,
      noWebsite: leads.filter((l) => l.websiteBucket === 'none').length,
      fromHermes: leads.filter((l) => l.source === 'hermes').length,
    },
    newThisWeek: leads.filter((l) => l.createdAt >= weekAgo).length,
    wonThisMonth: leads.filter((l) => l.status === 'Won' && l.statusChangedAt >= monthStart).length,
    followUpsDue: due.length,
    // Best to call today: open leads that aren't already waiting on a proposal
    best: open.filter((l) => l.status !== 'Proposal Sent').slice(0, 10),
    dueLeads: due.slice(0, 8),
    byNiche: countBy(leads, (l) => l.niche, settings.niches).sort((a, b) => b.count - a.count),
    byRegion: countBy(leads, (l) => l.region, settings.regions).sort((a, b) => b.count - a.count),
    byStatus: countBy(leads, (l) => l.status, [...STATUSES]),
    addedByDay,
    lastHermesRun: lastRun ? { receivedAt: lastRun.receivedAt, added: lastRun.added, skipped: lastRun.skipped } : null,
  };
  res.json(data);
});

dashboardRouter.get('/scorecard', (req, res) => {
  const period = String(req.query.period ?? 'week');
  if (!(period in PERIODS)) {
    res.status(400).json({ error: 'period must be week, month or quarter' });
    return;
  }
  res.json(buildScorecard(period as ScorecardPeriod));
});
