import { sqliteTable, text, integer, real, index, uniqueIndex } from 'drizzle-orm/sqlite-core';

const now = () => new Date().toISOString();

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: text('created_at').notNull().$defaultFn(now),
});

export const sessions = sqliteTable('sessions', {
  // sha256 of the cookie value — the raw token is never stored
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: integer('expires_at').notNull(),
});

export const businesses = sqliteTable(
  'businesses',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    phone: text('phone'),
    email: text('email'),
    website: text('website'),
    address: text('address'),
    suburb: text('suburb'),
    region: text('region').notNull(),
    niche: text('niche').notNull().default('Other'),
    lat: real('lat'),
    lng: real('lng'),
    googleRating: real('google_rating'),
    reviewCount: integer('review_count'),
    socials: text('socials', { mode: 'json' }).$type<string[]>().notNull().default([]),
    source: text('source', { enum: ['hermes', 'manual', 'import'] }).notNull(),
    hermesReason: text('hermes_reason'),
    status: text('status', {
      enum: ['New', 'Contacted', 'Interested', 'Proposal Sent', 'Won', 'Lost'],
    })
      .notNull()
      .default('New'),
    assignedTo: text('assigned_to'),
    followUpDate: text('follow_up_date'), // YYYY-MM-DD
    isFavourite: integer('is_favourite', { mode: 'boolean' }).notNull().default(false),
    /** Old single notes box. New notes go in client_notes; this is kept for CSV import/export. */
    notes: text('notes'),
    // Client folder: who to talk to and how
    contactName: text('contact_name'),
    contactRole: text('contact_role'),
    bestTimeToCall: text('best_time_to_call'),
    preferredContact: text('preferred_contact', { enum: ['phone', 'email', 'text'] }),
    geocodedAt: text('geocoded_at'),
    statusChangedAt: text('status_changed_at').notNull().$defaultFn(now),
    createdAt: text('created_at').notNull().$defaultFn(now),
    updatedAt: text('updated_at').notNull().$defaultFn(now),
  },
  (t) => [index('businesses_status_idx').on(t.status), index('businesses_created_idx').on(t.createdAt)],
);

export const siteChecks = sqliteTable(
  'site_checks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    businessId: integer('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    checkedAt: text('checked_at').notNull().$defaultFn(now),
    score: integer('score').notNull(),
    hasWebsite: integer('has_website', { mode: 'boolean' }).notNull(),
    issues: text('issues', { mode: 'json' }).$type<string[]>().notNull().default([]),
    loadMs: integer('load_ms'),
    isHttps: integer('is_https', { mode: 'boolean' }),
    isMobileFriendly: integer('is_mobile_friendly', { mode: 'boolean' }),
    copyrightYear: integer('copyright_year'),
    pagespeedMobile: integer('pagespeed_mobile'),
    screenshotPath: text('screenshot_path'),
  },
  (t) => [index('site_checks_business_idx').on(t.businessId, t.checkedAt)],
);

export const outreach = sqliteTable(
  'outreach',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    businessId: integer('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    type: text('type', { enum: ['call', 'email', 'visit', 'note'] }).notNull(),
    outcome: text('outcome'),
    notes: text('notes'),
    createdAt: text('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('outreach_business_idx').on(t.businessId)],
);

/** One tick box on a lead's checklist. Built-in items have a `key`; your own items don't. */
export const checklistItems = sqliteTable(
  'checklist_items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    businessId: integer('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    key: text('key'),
    label: text('label').notNull(),
    position: integer('position').notNull().default(0),
    doneAt: text('done_at'),
    createdAt: text('created_at').notNull().$defaultFn(now),
  },
  (t) => [uniqueIndex('checklist_business_key_idx').on(t.businessId, t.key)],
);

/** Dated notes in a lead's client folder. */
export const clientNotes = sqliteTable(
  'client_notes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    businessId: integer('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    createdAt: text('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('client_notes_business_idx').on(t.businessId)],
);

/** Labelled links in a lead's client folder: their site, our draft, anything else. */
export const clientLinks = sqliteTable(
  'client_links',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    businessId: integer('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    url: text('url').notNull(),
    createdAt: text('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('client_links_business_idx').on(t.businessId)],
);

/** A to-do for AJ or the partner, optionally about one lead. Shown on Atlas and the Calendar. */
export const tasks = sqliteTable(
  'tasks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    businessId: integer('business_id').references(() => businesses.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    assignee: text('assignee'),
    dueDate: text('due_date'), // YYYY-MM-DD
    doneAt: text('done_at'),
    createdBy: text('created_by', { enum: ['you', 'atlas'] }).notNull().default('you'),
    createdAt: text('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('tasks_due_idx').on(t.dueDate), index('tasks_business_idx').on(t.businessId)],
);

export const hermesRuns = sqliteTable('hermes_runs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  receivedAt: text('received_at').notNull().$defaultFn(now),
  added: integer('added').notNull(),
  skipped: integer('skipped').notNull(),
  details: text('details', { mode: 'json' }).$type<unknown>().notNull(),
});

/** A "Find now" run: LeadForge starts Hermes, Hermes sends leads in through the API as usual. */
export const hunts = sqliteTable('hunts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  startedAt: text('started_at').notNull().$defaultFn(now),
  finishedAt: text('finished_at'),
  status: text('status', { enum: ['running', 'done', 'failed', 'cancelled'] }).notNull().default('running'),
  region: text('region'),
  niche: text('niche'),
  maxLeads: integer('max_leads').notNull(),
  added: integer('added').notNull().default(0),
  summary: text('summary'),
  error: text('error'),
});

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>().notNull(),
});

/** Cache of OpenStreetMap Nominatim lookups, so each address is only looked up once. */
export const geocodeCache = sqliteTable('geocode_cache', {
  query: text('query').primaryKey(),
  lat: real('lat'),
  lng: real('lng'),
  fetchedAt: text('fetched_at').notNull().$defaultFn(now),
});

export type Business = typeof businesses.$inferSelect;
export type NewBusiness = typeof businesses.$inferInsert;
export type SiteCheck = typeof siteChecks.$inferSelect;
export type Outreach = typeof outreach.$inferSelect;
