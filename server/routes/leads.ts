import { Router } from 'express';
import { z } from 'zod';
import { and, eq, inArray, ne, notExists, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { OUTREACH_TYPES, PREFERRED_CONTACT, STATUSES } from '../../shared/constants.js';
import { localDate } from '../../shared/dates.js';
import { validate } from '../validate.js';
import { matchNiche, matchRegion } from '../services/settings.js';
import { checkQueue } from '../services/checkQueue.js';
import {
  addLeads,
  cleanEmail,
  cleanText,
  cleanUrl,
  findDuplicate,
  getLead,
  listLeads,
  logOutreach,
  screenshotFile,
} from '../services/leads.js';
import { leadsToCsv, parseImportCsv } from '../services/csv.js';
import { geocoder } from '../services/geocode.js';
import { PitchError, writePitch } from '../services/pitch.js';
import { followUpFor } from '../services/autopilot.js';
import { notifyStatusChanged } from '../services/zapier.js';
import { startCall, VapiError } from '../services/vapi.js';
import { addChecklistItem, deleteChecklistItem, setChecklistItem } from '../services/folder.js';
import { AtlasError, adviseLead } from '../services/atlas.js';

export const leadsRouter = Router();

const idParam = (value: string) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const nullableText = (max: number) => z.string().max(max).nullable().optional();
const dateOrNull = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date')
  .nullable()
  .optional()
  .or(z.literal('').transform(() => null));

const leadFields = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200),
  phone: nullableText(50),
  email: nullableText(200),
  website: nullableText(500),
  address: nullableText(300),
  suburb: nullableText(100),
  region: z.string().max(100),
  niche: z.string().max(100).optional(),
  googleRating: z.number().min(0).max(5).nullable().optional(),
  reviewCount: z.number().int().min(0).nullable().optional(),
  socials: z.array(z.string().max(500)).max(20).optional(),
  status: z.enum(STATUSES).optional(),
  assignedTo: nullableText(100),
  followUpDate: dateOrNull,
  isFavourite: z.boolean().optional(),
  notes: nullableText(10_000),
  // Client folder
  contactName: nullableText(100),
  contactRole: nullableText(100),
  bestTimeToCall: nullableText(100),
  preferredContact: z.enum(PREFERRED_CONTACT).nullable().optional(),
});

// ---------- List / export / import ----------

leadsRouter.get('/', (_req, res) => {
  res.json({ leads: listLeads(), meta: { checking: checkQueue.size, geocodePending: geocoder.pending } });
});

leadsRouter.get('/export.csv', (_req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="leadforge-${localDate()}.csv"`);
  res.send('﻿' + leadsToCsv(listLeads()));
});

leadsRouter.post('/import', (req, res) => {
  const body = validate(z.object({ csv: z.string().min(1, 'The file is empty').max(4_000_000) }), req.body, res);
  if (!body) return;
  const { valid, rejected, tooMany } = parseImportCsv(body.csv);
  const { added, skipped } = addLeads(valid, 'import');
  geocoder.kick();
  const details = [...rejected, ...skipped];
  res.json({
    added: added.length,
    skipped: details.length,
    added_names: added.map((b) => b.name),
    skipped_details: details,
    note: tooMany ? 'Only the first 5000 rows were imported.' : undefined,
  });
});

// ---------- Create ----------

leadsRouter.post('/', (req, res) => {
  const body = validate(leadFields, req.body, res);
  if (!body) return;
  const region = matchRegion(body.region);
  if (!region) return res.status(400).json({ error: `Unknown region "${body.region}"` });
  const input = {
    name: body.name.trim(),
    region,
    niche: matchNiche(body.niche),
    phone: cleanText(body.phone, 50),
    email: cleanEmail(body.email),
    website: cleanUrl(body.website),
    address: cleanText(body.address, 300),
    suburb: cleanText(body.suburb, 100),
    googleRating: body.googleRating ?? null,
    reviewCount: body.reviewCount ?? null,
    socials: (body.socials ?? []).map(cleanUrl).filter((u): u is string => Boolean(u)),
    status: body.status,
    followUpDate: body.followUpDate ?? null,
    notes: cleanText(body.notes, 10_000),
    assignedTo: cleanText(body.assignedTo, 100),
    isFavourite: body.isFavourite,
  };
  const dup = findDuplicate(input);
  if (dup) return res.status(409).json({ error: dup });
  const { added } = addLeads([input], 'manual');
  geocoder.kick();
  res.status(201).json(getLead(added[0].id));
});

// ---------- Bulk ----------

const idsSchema = z.array(z.number().int().positive()).min(1).max(5000);

leadsRouter.post('/bulk-status', (req, res) => {
  const body = validate(z.object({ ids: idsSchema, status: z.enum(STATUSES) }), req.body, res);
  if (!body) return;
  const before = db
    .select({ id: schema.businesses.id, status: schema.businesses.status })
    .from(schema.businesses)
    .where(and(inArray(schema.businesses.id, body.ids), ne(schema.businesses.status, body.status)))
    .all();
  const result = db
    .update(schema.businesses)
    .set({
      status: body.status,
      statusChangedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...(followUpFor(body.status) !== undefined ? { followUpDate: followUpFor(body.status) } : {}),
    })
    .where(and(inArray(schema.businesses.id, body.ids), ne(schema.businesses.status, body.status)))
    .run();
  // Zapier hears about each one (capped, so a huge bulk change doesn't flood it).
  for (const b of before.slice(0, 50)) notifyStatusChanged(b.id, b.status, body.status);
  res.json({ updated: result.changes });
});

leadsRouter.post('/bulk-delete', (req, res) => {
  const body = validate(z.object({ ids: idsSchema }), req.body, res);
  if (!body) return;
  const result = db.delete(schema.businesses).where(inArray(schema.businesses.id, body.ids)).run();
  res.json({ deleted: result.changes });
});

leadsRouter.post('/recheck-old', (_req, res) => {
  const cutoff = new Date(Date.now() - 30 * 86400_000).toISOString();
  // Leads whose newest check is older than 30 days (or that were never checked)
  const rows = db
    .select({ id: schema.businesses.id })
    .from(schema.businesses)
    .where(
      notExists(
        db
          .select()
          .from(schema.siteChecks)
          .where(and(eq(schema.siteChecks.businessId, schema.businesses.id), sql`${schema.siteChecks.checkedAt} >= ${cutoff}`)),
      ),
    )
    .all();
  checkQueue.enqueue(...rows.map((r) => r.id));
  res.json({ queued: rows.length });
});

// ---------- One lead ----------

leadsRouter.get('/:id', (req, res) => {
  const id = idParam(req.params.id);
  const lead = id && getLead(id);
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  res.json(lead);
});

leadsRouter.patch('/:id', (req, res) => {
  const id = idParam(req.params.id);
  const current = id ? db.select().from(schema.businesses).where(eq(schema.businesses.id, id)).get() : undefined;
  if (!id || !current) return res.status(404).json({ error: 'Lead not found' });
  const body = validate(leadFields.partial(), req.body, res);
  if (!body) return;

  const set: Partial<typeof schema.businesses.$inferInsert> = { updatedAt: new Date().toISOString() };
  if (body.name !== undefined) set.name = body.name.trim();
  if (body.phone !== undefined) set.phone = cleanText(body.phone, 50);
  if (body.email !== undefined) set.email = cleanEmail(body.email);
  if (body.website !== undefined) set.website = cleanUrl(body.website);
  if (body.address !== undefined) set.address = cleanText(body.address, 300);
  if (body.suburb !== undefined) set.suburb = cleanText(body.suburb, 100);
  if (body.region !== undefined) {
    const region = matchRegion(body.region);
    if (!region) return res.status(400).json({ error: `Unknown region "${body.region}"` });
    set.region = region;
  }
  if (body.niche !== undefined) set.niche = matchNiche(body.niche);
  if (body.googleRating !== undefined) set.googleRating = body.googleRating;
  if (body.reviewCount !== undefined) set.reviewCount = body.reviewCount;
  if (body.socials !== undefined) set.socials = body.socials.map(cleanUrl).filter((u): u is string => Boolean(u));
  if (body.status !== undefined && body.status !== current.status) {
    set.status = body.status;
    set.statusChangedAt = set.updatedAt;
    // Autopilot: the new stage sets the next follow-up, unless a date was chosen in the same change.
    const next = followUpFor(body.status);
    if (next !== undefined && body.followUpDate === undefined) set.followUpDate = next;
  }
  if (body.assignedTo !== undefined) set.assignedTo = cleanText(body.assignedTo, 100);
  if (body.followUpDate !== undefined) set.followUpDate = body.followUpDate ?? null;
  if (body.isFavourite !== undefined) set.isFavourite = body.isFavourite;
  if (body.notes !== undefined) set.notes = cleanText(body.notes, 10_000);
  if (body.contactName !== undefined) set.contactName = cleanText(body.contactName, 100);
  if (body.contactRole !== undefined) set.contactRole = cleanText(body.contactRole, 100);
  if (body.bestTimeToCall !== undefined) set.bestTimeToCall = cleanText(body.bestTimeToCall, 100);
  if (body.preferredContact !== undefined) set.preferredContact = body.preferredContact ?? null;

  const addressChanged =
    (set.address !== undefined && set.address !== current.address) ||
    (set.suburb !== undefined && set.suburb !== current.suburb) ||
    (set.region !== undefined && set.region !== current.region);
  if (addressChanged) Object.assign(set, { lat: null, lng: null, geocodedAt: null });

  db.update(schema.businesses).set(set).where(eq(schema.businesses.id, id)).run();
  if (set.status) notifyStatusChanged(id, current.status, set.status);
  if (set.website !== undefined && set.website !== current.website) checkQueue.enqueue(id);
  if (addressChanged) geocoder.kick();
  res.json(getLead(id));
});

leadsRouter.delete('/:id', (req, res) => {
  const id = idParam(req.params.id);
  if (!id) return res.status(404).json({ error: 'Lead not found' });
  const result = db.delete(schema.businesses).where(eq(schema.businesses.id, id)).run();
  if (!result.changes) return res.status(404).json({ error: 'Lead not found' });
  res.json({ ok: true });
});

leadsRouter.post('/:id/recheck', (req, res) => {
  const id = idParam(req.params.id);
  if (!id || !getLead(id)) return res.status(404).json({ error: 'Lead not found' });
  checkQueue.enqueue(id);
  res.json({ queued: true });
});

leadsRouter.get('/:id/screenshot', (req, res) => {
  const id = idParam(req.params.id);
  const file = id ? screenshotFile(id) : null;
  if (!file) return res.status(404).json({ error: 'No screenshot' });
  res.setHeader('Cache-Control', 'private, max-age=60');
  res.sendFile(file);
});

// ---------- AI pitch ----------

leadsRouter.post('/:id/pitch', async (req, res) => {
  const id = idParam(req.params.id);
  const lead = id && getLead(id);
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  try {
    res.json(await writePitch(lead));
  } catch (err) {
    if (err instanceof PitchError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

// ---------- Outreach ----------

leadsRouter.post('/:id/outreach', (req, res) => {
  const id = idParam(req.params.id);
  const lead = id ? db.select().from(schema.businesses).where(eq(schema.businesses.id, id)).get() : undefined;
  if (!id || !lead) return res.status(404).json({ error: 'Lead not found' });
  const body = validate(
    z.object({
      type: z.enum(OUTREACH_TYPES),
      outcome: z.string().max(200).nullable().optional(),
      notes: z.string().max(10_000).nullable().optional(),
    }),
    req.body,
    res,
  );
  if (!body) return;
  // A first call, email or visit moves a New lead to Contacted, and Autopilot books the next follow-up.
  const change = logOutreach(id, body);
  if (change && change.from !== change.to) notifyStatusChanged(id, change.from, change.to);
  res.status(201).json(getLead(id));
});

// ---------- Riley (Vapi) ----------

leadsRouter.post('/:id/vapi-call', async (req, res) => {
  const id = idParam(req.params.id);
  if (!id || !getLead(id)) return res.status(404).json({ error: 'Lead not found' });
  try {
    const call = await startCall(id);
    res.status(201).json({ ...call, lead: getLead(id) });
  } catch (err) {
    if (err instanceof VapiError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

leadsRouter.delete('/:id/outreach/:entryId', (req, res) => {
  const id = idParam(req.params.id);
  const entryId = idParam(req.params.entryId);
  if (!id || !entryId) return res.status(404).json({ error: 'Not found' });
  db.delete(schema.outreach).where(and(eq(schema.outreach.id, entryId), eq(schema.outreach.businessId, id))).run();
  res.json(getLead(id));
});

// ---------- Checklist ----------

const leadOr404 = (req: { params: Record<string, string> }, res: import('express').Response) => {
  const id = idParam(req.params.id);
  const exists = id && db.select({ id: schema.businesses.id }).from(schema.businesses).where(eq(schema.businesses.id, id)).get();
  if (!id || !exists) {
    res.status(404).json({ error: 'Lead not found' });
    return null;
  }
  return id;
};

leadsRouter.post('/:id/checklist', (req, res) => {
  const id = leadOr404(req, res);
  if (!id) return;
  const body = validate(z.object({ label: z.string().trim().min(1, 'Type what the item is').max(120) }), req.body, res);
  if (!body) return;
  addChecklistItem(id, cleanText(body.label, 120)!);
  res.status(201).json(getLead(id));
});

leadsRouter.patch('/:id/checklist/:itemId', (req, res) => {
  const id = leadOr404(req, res);
  if (!id) return;
  const body = validate(z.object({ done: z.boolean() }), req.body, res);
  if (!body) return;
  if (!setChecklistItem(id, idParam(req.params.itemId) ?? 0, body.done)) return res.status(404).json({ error: 'Checklist item not found' });
  res.json(getLead(id));
});

leadsRouter.delete('/:id/checklist/:itemId', (req, res) => {
  const id = leadOr404(req, res);
  if (!id) return;
  const result = deleteChecklistItem(id, idParam(req.params.itemId) ?? 0);
  if (result === 'missing') return res.status(404).json({ error: 'Checklist item not found' });
  if (result === 'builtin') return res.status(400).json({ error: 'The six built-in items can’t be deleted, only ones you added.' });
  res.json(getLead(id));
});

// ---------- Client folder: notes and links ----------

leadsRouter.post('/:id/notes', (req, res) => {
  const id = leadOr404(req, res);
  if (!id) return;
  const body = validate(z.object({ body: z.string().trim().min(1, 'Write something first').max(10_000) }), req.body, res);
  if (!body) return;
  db.insert(schema.clientNotes).values({ businessId: id, body: cleanText(body.body, 10_000)! }).run();
  res.status(201).json(getLead(id));
});

leadsRouter.delete('/:id/notes/:noteId', (req, res) => {
  const id = leadOr404(req, res);
  if (!id) return;
  db.delete(schema.clientNotes)
    .where(and(eq(schema.clientNotes.id, idParam(req.params.noteId) ?? 0), eq(schema.clientNotes.businessId, id)))
    .run();
  res.json(getLead(id));
});

leadsRouter.post('/:id/links', (req, res) => {
  const id = leadOr404(req, res);
  if (!id) return;
  const body = validate(
    z.object({ label: z.string().trim().min(1, 'Give the link a label').max(80), url: z.string().trim().min(1, 'Paste the link').max(500) }),
    req.body,
    res,
  );
  if (!body) return;
  const url = cleanUrl(body.url);
  if (!url || !/^https?:\/\//i.test(url)) return res.status(400).json({ error: 'That doesn’t look like a web address' });
  db.insert(schema.clientLinks).values({ businessId: id, label: cleanText(body.label, 80)!, url }).run();
  res.status(201).json(getLead(id));
});

leadsRouter.delete('/:id/links/:linkId', (req, res) => {
  const id = leadOr404(req, res);
  if (!id) return;
  db.delete(schema.clientLinks)
    .where(and(eq(schema.clientLinks.id, idParam(req.params.linkId) ?? 0), eq(schema.clientLinks.businessId, id)))
    .run();
  res.json(getLead(id));
});

// ---------- Ask Atlas about one lead (uses the OpenAI key) ----------

leadsRouter.post('/:id/atlas', async (req, res) => {
  const id = leadOr404(req, res);
  if (!id) return;
  try {
    res.json(await adviseLead(getLead(id)!));
  } catch (err) {
    if (err instanceof AtlasError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});
