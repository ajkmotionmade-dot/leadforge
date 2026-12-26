import { Router } from 'express';
import { z } from 'zod';
import { and, eq, gte, isNotNull, isNull, lte } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { validate } from '../validate.js';
import { cleanText } from '../services/leads.js';
import { getSettings } from '../services/settings.js';
import { taskRows } from '../services/folder.js';
import { AtlasError, adviseToday, buildToday, chatStream, cleanChat } from '../services/atlas.js';

export const tasksRouter = Router();
export const atlasRouter = Router();

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date');
const idOf = (v: string) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** A task goes to one of the two names in Settings, or to nobody. */
const assignee = z
  .string()
  .trim()
  .max(50)
  .nullable()
  .optional()
  .refine((v) => v == null || v === '' || getSettings().team.includes(v), { message: 'Give the task to one of the names in Settings' })
  .transform((v) => (v ? v : null));

const leadId = z
  .number()
  .int()
  .positive()
  .nullable()
  .optional()
  .refine((v) => v == null || Boolean(db.select({ id: schema.businesses.id }).from(schema.businesses).where(eq(schema.businesses.id, v)).get()), {
    message: 'That lead no longer exists',
  });

const findTask = (id: number) => taskRows(eq(schema.tasks.id, id))[0];

tasksRouter.get('/', (req, res) => {
  const q = validate(z.object({ from: day.optional(), to: day.optional(), done: z.enum(['yes', 'no', 'all']).optional() }), req.query, res);
  if (!q) return;
  const where = and(
    q.from ? gte(schema.tasks.dueDate, q.from) : undefined,
    q.to ? lte(schema.tasks.dueDate, q.to) : undefined,
    q.done === 'yes' ? isNotNull(schema.tasks.doneAt) : q.done === 'all' ? undefined : isNull(schema.tasks.doneAt),
  );
  res.json({ tasks: taskRows(where) });
});

tasksRouter.post('/', (req, res) => {
  const body = validate(
    z.object({
      title: z.string().trim().min(1, 'Say what needs doing').max(200),
      assignee,
      dueDate: day.nullable().optional(),
      businessId: leadId,
      createdBy: z.enum(['you', 'atlas']).optional(),
    }),
    req.body,
    res,
  );
  if (!body) return;
  const row = db
    .insert(schema.tasks)
    .values({
      title: cleanText(body.title, 200)!,
      assignee: body.assignee ?? null,
      dueDate: body.dueDate ?? null,
      businessId: body.businessId ?? null,
      createdBy: body.createdBy ?? 'you',
    })
    .returning({ id: schema.tasks.id })
    .get();
  res.status(201).json(findTask(row.id));
});

tasksRouter.patch('/:id', (req, res) => {
  const id = idOf(req.params.id);
  if (!id || !findTask(id)) return res.status(404).json({ error: 'Task not found' });
  const body = validate(
    z.object({
      title: z.string().trim().min(1).max(200).optional(),
      assignee,
      dueDate: day.nullable().optional(),
      done: z.boolean().optional(),
    }),
    req.body,
    res,
  );
  if (!body) return;
  const set: Partial<typeof schema.tasks.$inferInsert> = {};
  if (body.title !== undefined) set.title = cleanText(body.title, 200)!;
  if ('assignee' in (req.body ?? {})) set.assignee = body.assignee ?? null;
  if (body.dueDate !== undefined) set.dueDate = body.dueDate;
  if (body.done !== undefined) set.doneAt = body.done ? new Date().toISOString() : null;
  if (Object.keys(set).length) db.update(schema.tasks).set(set).where(eq(schema.tasks.id, id)).run();
  res.json(findTask(id));
});

tasksRouter.delete('/:id', (req, res) => {
  const id = idOf(req.params.id);
  if (!id) return res.status(404).json({ error: 'Task not found' });
  db.delete(schema.tasks).where(eq(schema.tasks.id, id)).run();
  res.json({ ok: true });
});

// ---------- Atlas ----------

atlasRouter.get('/', (_req, res) => {
  res.json(buildToday());
});

atlasRouter.post('/chat', async (req, res) => {
  const stop = new AbortController();
  res.on('close', () => stop.abort());
  let pieces: AsyncGenerator<string>;
  try {
    pieces = await chatStream(cleanChat(req.body?.messages), stop.signal);
  } catch (err) {
    if (err instanceof AtlasError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
  res.status(200).set({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  let wrote = false;
  try {
    for await (const piece of pieces) {
      wrote = true;
      res.write(piece);
    }
    if (!wrote) res.write("Sorry, I didn't get an answer back from OpenAI. Try asking again.");
  } catch {
    if (!stop.signal.aborted) res.write(`${wrote ? '\n\n' : ''}(Atlas lost the connection to OpenAI part-way. Try asking again.)`);
  }
  res.end();
});

atlasRouter.post('/advice', async (_req, res) => {
  try {
    res.json(await adviseToday());
  } catch (err) {
    if (err instanceof AtlasError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

