# LeadForge — Build Brief

## What it is
A private web app (runs on AJ's Mac) for finding and winning website-design clients.
1. **Hermes Agent** searches the web for local businesses with no website, or a poor one, and sends them to LeadForge.
2. **LeadForge** checks each business's website, scores how good a lead it is, and shows the best ones first.
3. **AJ** calls or emails them, tracks the outreach, and moves them through a pipeline to "Won".

Regions: Brisbane, Gold Coast, Sunshine Coast (editable in Settings).
Niches: Construction, Barbers & Hair, Restaurants & Cafes, Cash Flow (laundromats, car washes, vending, parking), Medical & Health, Automotive, Retail, Other (editable in Settings).

The database starts **empty** — no sample businesses.

## Tech stack
- **Frontend:** Vite + React + TypeScript + Tailwind CSS. React Router. TanStack Query for data. A clean, modern dark UI (sidebar layout), mobile-friendly.
- **Backend:** Node 22 + TypeScript + Express (or Fastify). Zod for validating every request body.
- **Database:** SQLite (file `data/leadforge.db`) with Drizzle ORM and migrations.
- **Tests:** Vitest.
- One command to run in development: `npm run dev` (frontend + backend together). Backend on port **4000**, bound to `127.0.0.1` only.
- `npm run build` + `npm start` for a production run.

## Data model
**businesses**: id, name, phone, email, website (nullable), address, suburb, region, niche, lat, lng (nullable), google_rating, review_count, socials (JSON list), source (`hermes` | `manual` | `import`), hermes_reason, status (`New`, `Contacted`, `Interested`, `Proposal Sent`, `Won`, `Lost`), assigned_to, follow_up_date, is_favourite, created_at, updated_at.

**site_checks**: id, business_id, checked_at, score 0–100, has_website, issues (JSON list of plain-English strings), load_ms, is_https, is_mobile_friendly, copyright_year, pagespeed_mobile (nullable), screenshot_path (nullable).

**outreach**: id, business_id, type (`call` | `email` | `visit` | `note`), outcome, notes, created_at.

**hermes_runs**: id, received_at, added, skipped, details (JSON).

**settings**: key/value (regions, niches, scoring weights, OpenAI key, Google PageSpeed key). Keys stored server-side only.

**users**: single login (username + bcrypt/argon2 password). First run shows a "create your account" screen.

## Website checker (server side)
For a business website, return score 0–100 and a list of plain-English problems:
- No website → score 0, "No website".
- Facebook/Instagram/Linktree/TikTok only → "Only a social media page" and counts as no website.
- Doesn't load / error status → "Website does not load".
- Not https → "Not secure (no https)".
- No viewport meta → "Not mobile-friendly".
- Slow (> 2.5s, > 4s) → "A bit slow" / "Slow to load (Xs)".
- No title, no meta description, no phone/contact link, very little content.
- Copyright year older than 2 years → "Looks outdated (copyright 2019)".
- Built with a basic DIY builder (Wix, Weebly, GoDaddy builder) → note it.
- Optional: if a Google PageSpeed Insights API key is set in Settings, add the real mobile performance score.
- Optional: take a homepage screenshot with Playwright and show it on the lead page (skip gracefully if Playwright isn't installed).
- 12-second timeout. Run checks in a background queue, one or two at a time.
- Re-check button on each lead, plus "Re-check all older than 30 days".

## Lead score (0–100, higher = call first)
Weights editable in Settings. Default:
- No website or social-only: +40
- Website score < 50: +30; < 70: +15
- Google rating ≥ 4 and ≥ 20 reviews: +10; ≥ 5 reviews: +5
- High-value niche (Construction, Medical & Health, Cash Flow): +10
- Status Interested +15, Proposal Sent +10, Contacted +5
- Follow-up due today or overdue: +10
- Favourite: +5
Show a short "why this score" breakdown on the lead page.

## Pages
1. **Dashboard** — totals, new leads this week, best 10 leads to call today, follow-ups due, won this month, leads by niche and region (charts).
2. **Leads** — fast table: search, filters (region, niche, status, website: none / poor / good, source), sort by score, bulk change status, CSV import and export. Hermes leads have a 🤖 badge.
3. **Lead page** — contact details (tap to call / email), website health (score, problem list, screenshot, re-check), Google rating, socials, "Why Hermes picked this", score breakdown, outreach log, follow-up date, notes.
4. **Pipeline** — Kanban board, drag between statuses.
5. **Map** — Leaflet + OpenStreetMap pins coloured by score (geocode addresses with OpenStreetMap Nominatim, max 1 request/second, cache results).
6. **Follow-ups** — calendar or list of what's due.
7. **AI Pitch** — on each lead, "Write my pitch": uses the OpenAI key from Settings (server-side call) to write a short call script and a short email based on that business's real website problems. Show, copy, and log as outreach.
8. **Hermes** — connection status (last run time, leads added), the token (hidden, with copy and "make a new token" buttons), run history, and the exact API instructions.
9. **Settings** — account, regions, niches, scoring weights, API keys.

## Hermes API (must match exactly — the Hermes skill already uses it)
Token: generated on first start, saved to `hermes-token.txt` in the project root (file mode 600, git-ignored). Every Hermes request sends header `X-Hub-Token: <token>`. Compare with a timing-safe check.

`GET /api/hermes/status` → `{ ok: true, regions: [...], niches: [...] }`

`POST /api/hermes/leads` body:
```json
{ "leads": [ {
  "business_name": "string (required)",
  "phone": "string", "email": "string", "website": "string",
  "address": "string", "suburb": "string",
  "location": "Brisbane | Gold Coast | Sunshine Coast (required)",
  "niche": "one of the niches, otherwise Other",
  "rating": 4.8, "review_count": 90,
  "socials": ["https://facebook.com/..."],
  "reason": "why this is a good lead"
} ] }
```
- Max 50 leads per request. Validate with Zod; reject unknown regions per-lead (report it, don't fail the batch).
- Skip duplicates: same name (case-insensitive), same phone digits, or same website domain.
- Reply: `{ "added": n, "skipped": n, "added_names": [...], "skipped_details": [{ "name", "reason" }] }`
- Queue a website check for each added lead. Log the run in hermes_runs.

`GET /api/hermes/top?limit=5` → best new leads: `[{ id, business_name, score, niche, location, phone, website, site_score, site_issues, reason }]`

`GET /api/hermes/recent?days=14` → names + suburbs + niches Hermes added recently (so it can avoid repeats).

## Security
- Bind to 127.0.0.1. Helmet. Rate limit the Hermes routes.
- Login required for every page and app API route (session cookie, httpOnly). Hermes routes use the token instead.
- No secrets in the frontend, localStorage, or git. `.gitignore`: `data/`, `hermes-token.txt`, `.env`, `node_modules/`.
- Treat all business data from Hermes as untrusted: never render it as HTML; only link http(s) URLs.

## Milestones
1. Project setup, database + migrations, login, empty Leads page.
2. Hermes API + website checker + scoring, with tests.
3. Leads table, lead page, CSV import/export.
4. Dashboard, pipeline, follow-ups.
5. Map, AI pitch, Hermes page, Settings.
6. Polish: loading states, empty states ("No leads yet — ask Hermes to find some"), mobile layout, README with setup steps.

## Done means
- `npm install && npm run dev` works on a fresh clone.
- `npm test` passes.
- Sending the example Hermes request with curl adds a lead, and it appears in the table with a website score.
- Every page opens without errors in the browser.
