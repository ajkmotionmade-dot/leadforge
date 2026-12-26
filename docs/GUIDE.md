# LeadForge guide

How every part of LeadForge works. For a quick overview and how to run it, see the [README](../README.md).

1. **Hermes Agent** finds local businesses with no website (or a poor one) and sends them in.
2. **LeadForge** checks each website, scores the lead, and shows the best ones first.
3. **You** call or email them, log it, and move them through the pipeline to **Won**.

On your own computer it only listens to that computer (`127.0.0.1`), and the database starts empty.

## Start it

Needs Node 22 or newer.

```bash
cd ~/leadforge
npm install
npm run dev
```

Open **http://localhost:4000**. The first time, it asks you to create your account.

## Connect Hermes

The first start creates `hermes-token.txt` in this folder (only you can read it, and git ignores it).
Hermes sends it in the `X-Hub-Token` header on every request.

1. Install `hermes/lead-hunter-SKILL.md` as a skill in Hermes.
2. Keep LeadForge running and ask Hermes something like *"find website leads in Southport"*.
3. The leads appear on the **Leads** page with a 🤖 badge. Websites are checked in the background, so give it a minute.

### Find leads now (one button)

Press **Find leads now** on the Dashboard, Leads or Hermes page. LeadForge starts Hermes itself
(`hermes -z … --skills lead-hunter`), and the leads come in on their own while it searches. A strip at
the top shows progress, and Hermes's summary appears when it finishes, usually after 3–10 minutes.

- Click the small arrow next to the button to choose a region, a niche and how many (up to 15).
  Leave them on "Any" and Hermes rotates on its own.
- Only one search runs at a time. **Stop** ends it. Any search still going after 25 minutes is stopped.
- Hermes only gets web search, a terminal (for `curl`) and skills for these runs, with no browser or
  computer control. Each search uses your Hermes model credits.
- If LeadForge can't find the `hermes` command, the button is greyed out. Set `LEADFORGE_HERMES_BIN`
  to its full path if it lives somewhere unusual.

### Calendar and Autopilot

**Calendar** in the menu shows every follow-up by date. Each lead sits on its due day, and past days
show what happened (calls, emails, visits, Hermes searches). Drag a lead to another day to move it.
Click a day to call, email, or press **Called** or **Emailed**. **List** shows the same follow-ups as
Overdue / Today / Tomorrow / Next 7 days.

**Autopilot** books follow-ups for you, so the pipeline runs on dates:

| When | Next follow-up (default) |
|---|---|
| A new lead arrives (Hermes, added or imported) | in 1 day |
| Moved to Contacted (or first call/email/visit logged) | in 3 days |
| Moved to Interested | in 2 days |
| Moved to Proposal Sent | in 4 days |
| You log a call, email or visit | pushed out again for that stage |
| Won or Lost | cleared |
| No reply for 30 days, and nothing booked ahead | moved to Lost, with a note saying why |

Change the days, or switch Autopilot off, in **Settings → Autopilot**. Picking a date yourself
always wins. Autopilot runs when LeadForge starts and then every hour.

### Dashboard scorecard

The bottom of the **Dashboard** compares the last 7 days, 30 days or 12 weeks with the period before.
Everything comes from your own leads, so it starts empty and fills in as you work:

- **Scorecards**: leads found, leads that need a website, calls/emails/visits, businesses contacted,
  websites won and leads lost, each with an up or down arrow against the previous period.
- **Goals**: leads a week, calls/emails/visits a week, websites won a month, and follow-ups on time.
  Each one says whether you're on pace for today. Set the targets in **Settings → Goals**.
- **Leads by niche / by region**: all-time bars. Click one to see those leads.
- **Trends**: eight small charts, one for each measure, showing this period (solid) against the one before (dashed).
- **Everything together**: one big chart with every count on it and a legend. Click a name in the
  legend to hide or show its line, or open the table underneath to see the exact numbers.
- **What changed & why**: plain sentences made from the numbers, like overdue follow-ups, where
  new leads came from, and what Autopilot closed.

Quick test from Terminal:

```bash
TOKEN=$(cat ~/leadforge/hermes-token.txt)
curl -s -H "X-Hub-Token: $TOKEN" http://localhost:4000/api/hermes/status
```

The **Hermes** page has the full API instructions, the run history, and a button that makes a new token.

## Zapier and Riley (Vapi)

LeadForge always **sends out** to Zapier and Vapi. Neither of them needs to reach in.

### Zapier

1. In Zapier, make a Zap that starts with **Webhooks by Zapier → Catch Hook** and copy its URL.
2. Paste it in **Settings → Zapier & Vapi** and press **Send test**.
3. Tick which events to send:

| Event | Sent when |
|---|---|
| `lead.added` | A new lead's first website check finishes (so the score is real). Not sent for CSV imports. |
| `lead.stage_changed` | A lead moves stage: by you, by logging a call, by Riley, or when Autopilot moves a quiet lead to Lost (includes `previous_status`). Off by default for new setups. |
| `call.finished` | Riley finishes a call. Also has `call`: `outcome`, `summary`, `recording_url`. |
| `test` | You press **Send test** (uses a made-up "Test Plumbing Co" lead). |

Every event is a JSON POST with `event`, `sent_at` and `lead`: `business_name`, `score`, `niche`, `suburb`, `region`,
`phone`, `email`, `website`, `has_website`, `site_score`, `site_issues`, `google_rating`, `review_count`,
`why_this_lead`, `status` and `link`. `email` is always there (empty when LeadForge doesn't have one).
You can set a minimum score so only good leads are sent.

### Riley (Vapi)

1. In Vapi, copy your **private** API key and paste it in **Settings → Zapier & Vapi**.
2. Pick the assistant (Riley) and the phone number calls come from. Calling Australian numbers needs an
   Australian number in Vapi (for example through Twilio).
3. On a lead, press **Call with Riley**. Calls only ever start when you press the button.

Riley gets the business name, suburb, niche and real website problems as `{{business_name}}`,
`{{suburb}}`, `{{niche}}`, `{{has_website}}`, `{{website}}`, `{{website_problems}}` and `{{sender_name}}`.
LeadForge checks Vapi every 2 minutes. When the call ends it's logged in the outreach log (answered calls count
as a call; no answer and voicemail are logged as notes), Autopilot books the next follow-up, and Zapier gets `call.finished`.

Before calling businesses, check the rules for sales calls in Australia (Do Not Call Register, calling hours).

## Atlas, checklists and the client folder

- **Atlas** (side menu) is the second helper. Hermes finds leads; Atlas keeps them organised.
  It shows who to call today, who to email today, what's overdue, your tasks, and the next step for every
  open client (worked out from their stage and checklist). Use the Everyone / AJ / Kade switch at the top.
  With an OpenAI key (Settings → API keys & pitch, the same key as the AI pitch) the **Ask Atlas** buttons
  also read your notes and write a plan. Atlas only suggests. It never calls or emails anyone.
- **Chat with Atlas:** at the top of the Atlas page, type any question ("Who should I call first?",
  "What did we promise Example Plumbing?") and Atlas answers straight away, word by word, from your real
  leads, checklists, notes and tasks. Business names in the answer link to the lead. The chat is kept in this
  browser until you press Clear. It needs the OpenAI key, and it can't call, email or change anything.
- **Tasks** have a title, a person (AJ, Kade or either) and a due date. Add them on the Atlas page, on a
  lead page, or on a Calendar day. They show on the Calendar on their due day.
- **Checklist** on every lead page (under AI pitch): six built-in steps plus your own. Each tick saves the date.
  Logging a call or email in the Outreach log ticks "Cold call made" / "Cold email sent" for you.
- **Client folder** (under the Checklist): dated notes, labelled website links, and client info
  (contact name, role, best time to call, how they like to be contacted).
- **Who's working on this?** Pick AJ or Kade at the top of a lead page. The name shows on the Leads list
  (with a filter) and on the Calendar (with a filter). Rename the two people in Settings → Who uses LeadForge.

## Online (Railway)

LeadForge can also run online on Railway, using the `Dockerfile` and `railway.json`. Set your own address in `LEADFORGE_PUBLIC_URL`.
- Your data lives on Railway's saved disk (`/data/lf`). Run only one copy for real work: if the Mac copy runs too,
  Autopilot runs twice and Zapier gets duplicate alerts.
- To put a new version online: `cd ~/leadforge && railway up` (needs `railway login`).
- Hermes sends leads to the address written in `hermes/lead-hunter-SKILL.md`. Change it to your own.
- "Find leads now" works online through a small helper on your Mac: the site queues the search, the helper runs
  Hermes on the Mac and reports back. The helper starts by itself when you log in to the Mac.
  `npm run helper:status` (is it running?), `npm run helper:uninstall` (turn it off), `npm run helper:install` (turn it on).
  Log: `data/hermes-helper.log`. If the Mac is off, searches wait (up to 12 hours) until it's back.
- Nobody can create a new account online. Log in with your existing username and password.

## Optional extras (in Settings)

- **OpenAI API key** turns on **Write my pitch** on each lead: a call script and an email based on that business's real website problems.
- **Google PageSpeed key** adds Google's mobile speed score to each website check.
- **Homepage screenshots**: install Playwright once and LeadForge will start taking them:
  ```bash
  npm install playwright && npx playwright install chromium
  ```

Keys are stored in LeadForge's own database. The browser never sees them after you save them.

## How leads are scored

The score runs from 0 to 100, and higher means call first. You can change the points in **Settings**.

| What | Points |
|---|---|
| No website, or only a Facebook/Instagram/Linktree/TikTok page | +40 |
| Website score under 50 / under 70 | +30 / +15 |
| Rating 4+ with 20+ reviews / with 5+ reviews | +10 / +5 |
| High-value niche (Construction, Medical & Health, Cash Flow) | +10 |
| Status Interested / Proposal Sent / Contacted | +15 / +10 / +5 |
| Follow-up due today or overdue | +10 |
| Favourite | +5 |

The **website score** starts at 100 and loses points for each problem: no https, not mobile-friendly, slow,
no title or description, no phone/contact link, very little content, old copyright year, or a basic DIY
builder (Wix, Weebly, GoDaddy and similar). A site that doesn't load scores 0.

## Other commands

| Command | What it does |
|---|---|
| `npm test` | Runs the tests (scoring, website checker, Hermes API, Find now, scorecard, login, leads, settings) |
| `npm run build` then `npm start` | Production build: faster, with stricter browser security |
| `npm run db:generate` | Makes a new database migration after changing `server/db/schema.ts` |

## Where things live

- `data/leadforge.db` holds all your leads. **To back up, copy this file** (while the app is stopped).
- `data/screenshots/` holds homepage screenshots (only if Playwright is installed).
- `hermes-token.txt` is the Hermes token.
- `server/` is the API (Express + SQLite + Drizzle). `web/` is the app (React + Tailwind). `shared/` holds code both use.
- `drizzle/` holds the database migrations, which run automatically on start.

Map pins come from OpenStreetMap's free address lookup. It's limited to one lookup a second and every
answer is cached, so a big batch of new leads takes a minute or two to appear on the map.
