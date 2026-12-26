import { gte } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { listLeads } from './leads.js';
import { getSettings } from './settings.js';
import { addDays, localDate } from '../../shared/dates.js';
import { OPEN_STATUSES } from '../../shared/constants.js';
import type {
  LeadSummary,
  ScorecardCallout,
  ScorecardData,
  ScorecardGoal,
  ScorecardKpi,
  ScorecardPeriod,
  ScorecardTrend,
} from '../../shared/types.js';

/** How many days each period covers, and how many days go in one chart point. */
export const PERIODS: Record<ScorecardPeriod, { days: number; bucket: number; words: string }> = {
  week: { days: 7, bucket: 1, words: '7 days' },
  month: { days: 30, bucket: 1, words: '30 days' },
  quarter: { days: 84, bucket: 7, words: '12 weeks' },
};

const CONTACT_TYPES = new Set(['call', 'email', 'visit']);
const CLOSED_AUTOMATICALLY = 'Closed automatically';

function midnightIso(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toISOString();
}

function shortDay(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
}

function avg(nums: number[]) {
  return nums.length ? Math.round(nums.reduce((s, n) => s + n, 0) / nums.length) : null;
}

function plural(n: number, word: string, many = `${word}s`) {
  return `${n} ${n === 1 ? word : many}`;
}

function topOf(values: string[]) {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** "up 4 on the previous 7 days" / "down 2 …" / "the same as the previous 7 days" */
function change(cur: number, prior: number, words: string) {
  if (cur === prior) return `the same as the previous ${words}`;
  return `${cur > prior ? 'up' : 'down'} ${Math.abs(cur - prior)} on the previous ${words}`;
}

export function buildScorecard(period: ScorecardPeriod, now = new Date()): ScorecardData {
  const { days, bucket, words } = PERIODS[period];
  const today = localDate(now);
  const from = addDays(today, -(days - 1));
  const priorFrom = addDays(from, -days);
  const priorTo = addDays(from, -1);

  // Every date in both windows → its position: 0..days-1 is the prior window, days..2*days-1 the current one.
  const pos = new Map<string, number>();
  for (let i = 0; i < days * 2; i++) pos.set(addDays(priorFrom, i), i);
  const where = (iso: string) => {
    const i = pos.get(localDate(new Date(iso)));
    if (i === undefined) return null;
    return { current: i >= days, slot: Math.floor((i % days) / bucket) };
  };

  const leads = listLeads();
  const outreach = db
    .select()
    .from(schema.outreach)
    .where(gte(schema.outreach.createdAt, midnightIso(priorFrom)))
    .all();
  const hunts = db.select().from(schema.hunts).where(gte(schema.hunts.startedAt, midnightIso(from))).all();

  // ---- Split everything into "this period" and "the period before" ----
  const added = { current: [] as LeadSummary[], prior: [] as LeadSummary[] };
  const won = { current: [] as LeadSummary[], prior: [] as LeadSummary[] };
  const lost = { current: [] as LeadSummary[], prior: [] as LeadSummary[] };
  for (const l of leads) {
    const a = where(l.createdAt);
    if (a) added[a.current ? 'current' : 'prior'].push(l);
    const s = where(l.statusChangedAt);
    if (s && l.status === 'Won') won[s.current ? 'current' : 'prior'].push(l);
    if (s && l.status === 'Lost') lost[s.current ? 'current' : 'prior'].push(l);
  }
  const contacts = { current: [] as typeof outreach, prior: [] as typeof outreach };
  let autoClosed = 0;
  for (const o of outreach) {
    const w = where(o.createdAt);
    if (!w) continue;
    if (CONTACT_TYPES.has(o.type)) contacts[w.current ? 'current' : 'prior'].push(o);
    if (w.current && o.type === 'note' && o.outcome === CLOSED_AUTOMATICALLY) autoClosed++;
  }
  const reached = (rows: typeof outreach) => new Set(rows.map((o) => o.businessId)).size;
  const noSite = (ls: LeadSummary[]) => ls.filter((l) => l.websiteBucket === 'none').length;
  const avgScore = (ls: LeadSummary[]) => avg(ls.map((l) => l.score));

  // ---- Scorecard tiles ----
  const kpis: ScorecardKpi[] = [
    { key: 'found', label: 'Leads found', value: added.current.length, prior: added.prior.length, higherIsBetter: true, hint: 'Added by Hermes or by you' },
    { key: 'noSite', label: 'Need a website', value: noSite(added.current), prior: noSite(added.prior), higherIsBetter: true, hint: 'New leads with no website' },
    { key: 'contacts', label: 'Calls, emails & visits', value: contacts.current.length, prior: contacts.prior.length, higherIsBetter: true, hint: 'Logged on leads' },
    { key: 'reached', label: 'Businesses contacted', value: reached(contacts.current), prior: reached(contacts.prior), higherIsBetter: true, hint: 'Different businesses you spoke to' },
    { key: 'won', label: 'Websites won', value: won.current.length, prior: won.prior.length, higherIsBetter: true, hint: 'Moved to Won' },
    { key: 'lost', label: 'Leads lost', value: lost.current.length, prior: lost.prior.length, higherIsBetter: false, hint: 'Moved to Lost, by you or Autopilot' },
  ];

  // ---- Trends: one point per day (or per week for 12 weeks), current vs the period before ----
  const slots = days / bucket;
  const series = () => ({ current: Array<number>(slots).fill(0), prior: Array<number>(slots).fill(0) });
  const found = series();
  const hermes = series();
  const noSiteSeries = series();
  const contactSeries = series();
  const wonSeries = series();
  const lostSeries = series();
  const reachedSets = { current: Array.from({ length: slots }, () => new Set<number>()), prior: Array.from({ length: slots }, () => new Set<number>()) };
  const scoreLists = { current: Array.from({ length: slots }, () => [] as number[]), prior: Array.from({ length: slots }, () => [] as number[]) };
  for (const l of leads) {
    const a = where(l.createdAt);
    if (a) {
      const k = a.current ? 'current' : 'prior';
      found[k][a.slot]++;
      if (l.source === 'hermes') hermes[k][a.slot]++;
      if (l.websiteBucket === 'none') noSiteSeries[k][a.slot]++;
      scoreLists[k][a.slot].push(l.score);
    }
    const s = where(l.statusChangedAt);
    if (s && l.status === 'Won') wonSeries[s.current ? 'current' : 'prior'][s.slot]++;
    if (s && l.status === 'Lost') lostSeries[s.current ? 'current' : 'prior'][s.slot]++;
  }
  for (const o of [...contacts.current, ...contacts.prior]) {
    const w = where(o.createdAt)!;
    const k = w.current ? 'current' : 'prior';
    contactSeries[k][w.slot]++;
    reachedSets[k][w.slot].add(o.businessId);
  }
  const label = (i: number) => addDays(from, i * bucket);
  const toPoints = (s: { current: (number | null)[]; prior: (number | null)[] }) =>
    s.current.map((c, i) => ({ label: label(i), current: c, prior: s.prior[i] }));
  const reachedPoints = { current: reachedSets.current.map((x) => x.size), prior: reachedSets.prior.map((x) => x.size) };
  const scorePoints = {
    current: scoreLists.current.map((xs) => avg(xs)),
    prior: scoreLists.prior.map((xs) => avg(xs)),
  };
  const fromHermes = (ls: LeadSummary[]) => ls.filter((l) => l.source === 'hermes').length;
  const count = (key: string, title: string, s: { current: number[]; prior: number[] }, total: number, priorTotal: number): ScorecardTrend => ({
    key,
    title,
    kind: 'area',
    total,
    priorTotal,
    points: toPoints(s),
  });
  const trends: ScorecardTrend[] = [
    count('found', 'Leads found', found, added.current.length, added.prior.length),
    count('hermes', 'Found by Hermes', hermes, fromHermes(added.current), fromHermes(added.prior)),
    count('noSite', 'Need a website', noSiteSeries, noSite(added.current), noSite(added.prior)),
    count('contacts', 'Calls, emails & visits', contactSeries, contacts.current.length, contacts.prior.length),
    // A business contacted on two days counts on both days, but only once in the total.
    count('reached', 'Businesses contacted', reachedPoints, reached(contacts.current), reached(contacts.prior)),
    count('won', 'Websites won', wonSeries, won.current.length, won.prior.length),
    count('lost', 'Leads lost', lostSeries, lost.current.length, lost.prior.length),
    { key: 'score', title: 'Average lead score', kind: 'line', total: avgScore(added.current), priorTotal: avgScore(added.prior), points: toPoints(scorePoints) },
  ];

  // ---- Goals: weekly ones count from Monday, monthly ones from the 1st ----
  const settings = getSettings();
  const weekStart = addDays(today, -((now.getDay() + 6) % 7));
  const monthStart = `${today.slice(0, 8)}01`;
  const since = (iso: string, date: string) => localDate(new Date(iso)) >= date;
  const weekPace = ((now.getDay() + 6) % 7 + 1) / 7;
  const monthPace = now.getDate() / new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const { leadsPerWeek, contactsPerWeek, winsPerMonth } = settings.goals;
  const open = leads.filter((l) => OPEN_STATUSES.includes(l.status));
  const booked = open.filter((l) => l.followUpDate);
  const overdue = booked.filter((l) => l.followUpDate! < today).sort((a, b) => a.followUpDate!.localeCompare(b.followUpDate!));
  const goals: ScorecardGoal[] = [
    { key: 'leads', label: 'Find new leads', actual: leads.filter((l) => since(l.createdAt, weekStart)).length, target: leadsPerWeek, span: 'this week', expected: leadsPerWeek * weekPace },
    {
      key: 'contacts',
      label: 'Calls, emails & visits',
      actual: outreach.filter((o) => CONTACT_TYPES.has(o.type) && since(o.createdAt, weekStart)).length,
      target: contactsPerWeek,
      span: 'this week',
      expected: contactsPerWeek * weekPace,
    },
    {
      key: 'wins',
      label: 'Win websites',
      actual: leads.filter((l) => l.status === 'Won' && since(l.statusChangedAt, monthStart)).length,
      target: winsPerMonth,
      span: 'this month',
      expected: winsPerMonth * monthPace,
    },
  ];
  if (booked.length) {
    goals.push({ key: 'onTime', label: 'Follow-ups on time', actual: booked.length - overdue.length, target: booked.length, span: 'right now', expected: booked.length });
  }

  // ---- "What changed": plain sentences built from the numbers above ----
  const callouts: ScorecardCallout[] = [];
  if (overdue.length) {
    const first = overdue[0];
    callouts.push({
      tone: 'warning',
      title: `${plural(overdue.length, 'follow-up')} overdue`,
      detail: `The oldest is ${first.name}, due ${shortDay(first.followUpDate!)}. Call, email or move the date on the Calendar.`,
      link: '/calendar?view=list',
    });
  } else if (booked.length) {
    const soon = booked.filter((l) => l.followUpDate! <= addDays(today, 7)).length;
    callouts.push({ tone: 'good', title: 'All follow-ups are on time', detail: `${plural(soon, 'follow-up')} booked in the next 7 days.`, link: '/calendar' });
  }

  const nFound = added.current.length;
  if (nFound) {
    const nHermes = fromHermes(added.current);
    const niche = topOf(added.current.map((l) => l.niche));
    const region = topOf(added.current.map((l) => l.region));
    callouts.push({
      tone: nFound >= added.prior.length ? 'good' : 'info',
      title: `${plural(nFound, 'new lead')}, ${change(nFound, added.prior.length, words)}`,
      detail:
        `Most were ${niche} in ${region}. ${noSite(added.current)} of them have no website` +
        (nHermes ? `, and ${nHermes} came from Hermes.` : '.'),
      link: '/leads',
    });
  } else {
    callouts.push({
      tone: 'warning',
      title: `No new leads in the last ${words}`,
      detail: 'Press Find leads now and Hermes will search for businesses that need a website.',
      link: '/hermes',
    });
  }

  const nContacts = contacts.current.length;
  if (nContacts) {
    const reachedIds = new Set(contacts.current.map((o) => o.businessId));
    const warm = leads.filter((l) => reachedIds.has(l.id) && ['Interested', 'Proposal Sent', 'Won'].includes(l.status)).length;
    callouts.push({
      tone: nContacts >= contacts.prior.length ? 'good' : 'info',
      title: `${plural(nContacts, 'call, email or visit', 'calls, emails and visits')}, ${change(nContacts, contacts.prior.length, words)}`,
      detail: `You reached ${plural(reachedIds.size, 'business', 'businesses')}. ${warm} of them ${warm === 1 ? 'is' : 'are'} now Interested or further along.`,
    });
  } else if (open.length) {
    const best = open.filter((l) => l.status !== 'Proposal Sent')[0] ?? open[0];
    callouts.push({
      tone: 'warning',
      title: 'No calls, emails or visits logged',
      detail: `${plural(open.length, 'open lead')} waiting. Start with ${best.name} (score ${best.score}).`,
      link: `/leads/${best.id}`,
    });
  }

  if (won.current.length) {
    const names = won.current.slice(0, 3).map((l) => l.name).join(', ');
    callouts.push({ tone: 'good', title: `Won ${plural(won.current.length, 'website')}`, detail: `${names}${won.current.length > 3 ? ' and more' : ''}.` });
  }

  if (autoClosed) {
    callouts.push({
      tone: 'info',
      title: `Autopilot moved ${plural(autoClosed, 'quiet lead')} to Lost`,
      detail: `Nobody had heard from them in ${settings.autopilot.closeAfterDays} days. You can move any of them back on the Pipeline.`,
      link: '/pipeline',
    });
  }

  const finished = hunts.filter((h) => h.status === 'done');
  const failed = hunts.filter((h) => h.status === 'failed');
  if (hunts.length) {
    const huntAdded = finished.reduce((s, h) => s + h.added, 0);
    callouts.push({
      tone: failed.length && !finished.length ? 'warning' : 'info',
      title: `Hermes ran ${plural(hunts.length, 'search', 'searches')}`,
      detail:
        `${finished.length ? `They added ${plural(huntAdded, 'lead')}.` : 'None finished yet.'}` +
        (failed.length ? ` ${failed.length} didn't finish — see the Hermes page.` : ''),
      link: '/hermes',
    });
  }

  return { period, days, range: { from, to: today, priorFrom, priorTo }, kpis, goals, trends, callouts };
}
