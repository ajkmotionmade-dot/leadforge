# LeadForge

A lead-finding CRM for a small website design business.

It finds local businesses that need a better website, checks and scores them, and helps you call, email and follow up until they're won.

## What it does

- **Finds leads.** Hermes, an AI agent on your computer, searches for local businesses and sends them in.
- **Checks websites.** Each lead's site is tested for problems such as no https, slow loading or not working on phones.
- **Scores leads** from 0 to 100, so you know who to call first.
- **Tracks the work** with a pipeline, calendar, map, checklists, client notes and automatic follow-up dates.
- **Helps you sell.** Atlas, the built-in AI helper, answers questions about your leads and suggests next steps. It can also write a pitch for each lead.
- **Connects** to Zapier for alerts and Vapi for AI phone calls. Both are optional.

## Run it

You need Node 22 or newer.

```bash
git clone https://github.com/ajkmotionmade-dot/leadforge.git
cd leadforge
npm install
npm run dev
```

Open **http://localhost:4000** and create your account. The database starts empty.

## Settings and keys

LeadForge works without any keys. To turn on the extras, open **Settings** in the app and paste in your own:

| Key | What it turns on |
|---|---|
| OpenAI | Atlas chat and AI pitches |
| Google PageSpeed | Google's mobile speed score |
| Zapier webhook URL | Alerts to your Zaps |
| Vapi | AI phone calls |

Keys are saved in LeadForge's database, not in the code. `.env.example` lists the optional server settings, such as the port and web address.

**Using Hermes or the Mac helper?** `hermes/lead-hunter-SKILL.md` and `scripts/hermes-helper.ts` point to the author's own site. Change the address in the skill, and set `LEADFORGE_URL` for the helper.

## Tests

```bash
npm test
```

## Built with

React, Tailwind, Express, SQLite and TypeScript.

The [full guide](docs/GUIDE.md) covers every feature, scoring, Hermes, Zapier, Vapi and running it online.
