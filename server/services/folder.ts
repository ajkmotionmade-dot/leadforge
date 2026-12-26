import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { DEFAULT_CHECKLIST, type Status } from '../../shared/constants.js';
import type { ChecklistItem, ClientLink, ClientNote, NextStep, Task } from '../../shared/types.js';

/**
 * A lead's checklist and client folder (dated notes, labelled links), plus Atlas's "next step" rules.
 * The six built-in checklist items are added to a lead the first time anything reads its checklist.
 */

const HINTS = new Map(DEFAULT_CHECKLIST.map((d) => [d.key, d.hint]));

/** Makes sure every lead (or just these) has the built-in checklist items. Safe to run any time. */
export function ensureChecklist(ids?: number[]) {
  if (ids && !ids.length) return;
  const at = new Date().toISOString();
  const only = ids ? sql` where b.id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})` : sql``;
  DEFAULT_CHECKLIST.forEach((d, position) => {
    db.run(
      sql`insert or ignore into checklist_items (business_id, key, label, position, created_at)
          select b.id, ${d.key}, ${d.label}, ${position}, ${at} from businesses b${only}`,
    );
  });
}

const toItem = (r: typeof schema.checklistItems.$inferSelect): ChecklistItem => ({
  id: r.id,
  key: r.key,
  label: r.label,
  ...(r.key && HINTS.get(r.key) ? { hint: HINTS.get(r.key) } : {}),
  doneAt: r.doneAt,
});

/** Checklists for many leads at once: built-in items first (in order), then your own, oldest first. */
export function checklistsFor(ids?: number[]): Map<number, ChecklistItem[]> {
  ensureChecklist(ids);
  const rows = db
    .select()
    .from(schema.checklistItems)
    .where(ids ? inArray(schema.checklistItems.businessId, ids) : undefined)
    .orderBy(asc(schema.checklistItems.position), asc(schema.checklistItems.id))
    .all();
  const out = new Map<number, ChecklistItem[]>();
  for (const r of rows) {
    if (!out.has(r.businessId)) out.set(r.businessId, []);
    out.get(r.businessId)!.push(toItem(r));
  }
  return out;
}

export function checklistFor(id: number) {
  return checklistsFor([id]).get(id) ?? [];
}

export function addChecklistItem(id: number, label: string) {
  const max = db
    .select({ p: sql<number>`coalesce(max(${schema.checklistItems.position}), 0)` })
    .from(schema.checklistItems)
    .where(eq(schema.checklistItems.businessId, id))
    .get();
  db.insert(schema.checklistItems)
    .values({ businessId: id, key: null, label, position: Math.max(DEFAULT_CHECKLIST.length, (max?.p ?? 0) + 1) })
    .run();
}

/** Ticks or unticks one item. Returns false if the item isn't on this lead. */
export function setChecklistItem(id: number, itemId: number, done: boolean) {
  const result = db
    .update(schema.checklistItems)
    .set({ doneAt: done ? new Date().toISOString() : null })
    .where(and(eq(schema.checklistItems.id, itemId), eq(schema.checklistItems.businessId, id)))
    .run();
  return result.changes > 0;
}

/** Only items you added can be deleted; the six built-in ones stay. */
export function deleteChecklistItem(id: number, itemId: number): 'ok' | 'missing' | 'builtin' {
  const row = db
    .select()
    .from(schema.checklistItems)
    .where(and(eq(schema.checklistItems.id, itemId), eq(schema.checklistItems.businessId, id)))
    .get();
  if (!row) return 'missing';
  if (row.key) return 'builtin';
  db.delete(schema.checklistItems).where(eq(schema.checklistItems.id, itemId)).run();
  return 'ok';
}

/** Ticks a built-in item if it isn't ticked yet (used when you log a call or an email). */
export function autoTick(id: number, key: string) {
  ensureChecklist([id]);
  db.update(schema.checklistItems)
    .set({ doneAt: new Date().toISOString() })
    .where(and(eq(schema.checklistItems.businessId, id), eq(schema.checklistItems.key, key), isNull(schema.checklistItems.doneAt)))
    .run();
}

// ---------- Client folder ----------

export function notesFor(id: number): ClientNote[] {
  return db
    .select({ id: schema.clientNotes.id, body: schema.clientNotes.body, createdAt: schema.clientNotes.createdAt })
    .from(schema.clientNotes)
    .where(eq(schema.clientNotes.businessId, id))
    .orderBy(desc(schema.clientNotes.createdAt), desc(schema.clientNotes.id))
    .all();
}

export function linksFor(id: number): ClientLink[] {
  return db
    .select({ id: schema.clientLinks.id, label: schema.clientLinks.label, url: schema.clientLinks.url })
    .from(schema.clientLinks)
    .where(eq(schema.clientLinks.businessId, id))
    .orderBy(asc(schema.clientLinks.id))
    .all();
}

export function tasksForLead(id: number): Task[] {
  return taskRows(eq(schema.tasks.businessId, id));
}

/** Tasks joined with their lead's name. */
export function taskRows(where?: SQL): Task[] {
  return db
    .select({
      id: schema.tasks.id,
      businessId: schema.tasks.businessId,
      leadName: schema.businesses.name,
      title: schema.tasks.title,
      assignee: schema.tasks.assignee,
      dueDate: schema.tasks.dueDate,
      doneAt: schema.tasks.doneAt,
      createdBy: schema.tasks.createdBy,
      createdAt: schema.tasks.createdAt,
    })
    .from(schema.tasks)
    .leftJoin(schema.businesses, eq(schema.businesses.id, schema.tasks.businessId))
    .where(where)
    .orderBy(sql`${schema.tasks.dueDate} is null`, asc(schema.tasks.dueDate), asc(schema.tasks.id))
    .all();
}

// ---------- Next step ----------

export interface NextStepInput {
  status: Status;
  phone: string | null;
  email: string | null;
  followUpDate: string | null;
  preferredContact: string | null;
  checklist: ChecklistItem[];
}

function shortDay(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
}

/**
 * What to do next with a lead, worked out from its stage and checklist. No AI, so it's instant and free.
 * "Ask Atlas" on the lead page gives a fuller answer that also reads the notes.
 */
export function nextStepFor(l: NextStepInput, today: string): NextStep {
  const done = (key: string) => l.checklist.some((c) => c.key === key && c.doneAt);
  const own = l.checklist.filter((c) => !c.key && !c.doneAt);
  const due = l.followUpDate ? (l.followUpDate < today ? `overdue since ${shortDay(l.followUpDate)}` : l.followUpDate === today ? 'due today' : `due ${shortDay(l.followUpDate)}`) : null;
  const prefersEmail = l.preferredContact === 'email' || (!l.phone && !!l.email);
  const prefersText = l.preferredContact === 'text';

  switch (l.status) {
    case 'Lost':
      return { action: 'none', text: 'Nothing to do', why: 'This lead is Lost. Move it back on the Pipeline if they get in touch.' };
    case 'Won':
      if (!done('deposit')) return { action: 'chase', text: 'Collect the deposit', why: 'They said yes, but "Deposit received" isn’t ticked.' };
      if (!done('website_ready')) return { action: 'build', text: 'Build their website', why: 'Deposit is in. Tick "Website ready" when it’s live.' };
      if (own.length) return { action: 'build', text: own[0].label, why: 'Your own checklist item, not ticked yet.' };
      return { action: 'none', text: 'All done', why: 'Website delivered and every checklist item ticked.' };
    case 'Proposal Sent':
      if (!done('quote_sent')) return { action: 'quote', text: 'Send the quote (or tick "Quote sent")', why: 'The stage is Proposal Sent but the checklist says no quote yet.' };
      return { action: 'chase', text: `Chase the quote${due ? ` (${due})` : ''}`, why: 'Quote sent, no deposit yet.' };
    case 'Interested':
      if (!done('discovery_call')) return { action: 'book', text: 'Book a discovery call', why: 'They’re interested. Find out what they need and their budget.' };
      if (!done('quote_sent')) return { action: 'quote', text: 'Send a quote', why: 'Discovery call is booked. Next is the quote.' };
      return { action: 'chase', text: `Chase the quote${due ? ` (${due})` : ''}`, why: 'Quote sent. Move them to Proposal Sent on the Pipeline.' };
    default: {
      // New and Contacted: get in touch, the way they like
      if (!l.phone && !l.email) return { action: 'wait', text: 'Find a phone number or email', why: 'There’s no way to contact them yet.' };
      if (prefersEmail && !done('cold_email') && l.email) return { action: 'email', text: 'Send a cold email', why: l.preferredContact === 'email' ? 'They prefer email.' : 'No phone number, but there’s an email.' };
      if (!done('cold_call') && l.phone) return { action: 'call', text: prefersText ? 'Send a text, then call' : 'Give them a cold call', why: 'No call made yet.' };
      if (!done('cold_email') && l.email) return { action: 'email', text: 'Send a cold email', why: 'Called already. An email gives them something to read.' };
      const how = prefersEmail ? 'email' : 'call';
      return {
        action: how,
        text: `Follow up by ${how === 'email' ? 'email' : prefersText ? 'text' : 'phone'}${due ? ` (${due})` : ''}`,
        why: 'Called and emailed. Ask if they’d like a quick chat or a quote.',
      };
    }
  }
}

