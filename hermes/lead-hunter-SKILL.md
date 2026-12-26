---
name: lead-hunter
description: "Find local businesses in Brisbane, Gold Coast and Sunshine Coast that most need a new website, and send them to AJ's LeadForge app."
version: 2.0.0
author: AJ
platforms: [macos]
metadata:
  hermes:
    tags: [Leads, Sales, Web Design, CRM, Local Business]
---

# Lead Hunter

Find small local businesses that would most likely pay for a new website, and add them to LeadForge
(AJ's app, online at https://leadforgehq.au). LeadForge checks each website itself and scores every lead.

## Where and who

- **Regions (only these three):** `Brisbane`, `Gold Coast`, `Sunshine Coast`
- **Niches (use these exact names):** `Construction`, `Barbers & Hair`, `Restaurants & Cafes`,
  `Cash Flow` (laundromats, car washes, vending, parking), `Medical & Health`, `Automotive`, `Retail`.
  Anything else → `Other`.
- If the task names a niche or region, stick to it. Otherwise pick one niche + one suburb you have
  not covered lately and rotate across runs. Check what you added recently:
  `curl -s -H "X-Hub-Token: $(cat ~/leadforge/hermes-token.txt)" 'https://leadforgehq.au/api/hermes/recent?days=14'`

## What makes a good lead (best first)

1. No website at all, or only a Facebook/Instagram page
2. A website that is old, broken, slow, or not mobile-friendly
3. Busy and established: plenty of good Google reviews (e.g. 4+ stars, 20+ reviews)

Skip: big chains and franchises, businesses with a modern site, government, and anything that is
clearly closed.

## Steps

1. **Check LeadForge is running:**
   `curl -s -o /dev/null -w '%{http_code}' -H "X-Hub-Token: $(cat ~/leadforge/hermes-token.txt)" https://leadforgehq.au/api/hermes/status`
   If it isn't `200`, stop and tell AJ: "LeadForge online isn't answering. Check it in Railway."
2. **Search** with `web_search`, e.g. `plumber Chermside QLD`, `barber Southport reviews`,
   `cafe Maroochydore`. Use business directories and search results — do not scrape Google Maps
   pages directly.
3. **For each promising business** gather what is publicly listed:
   name, business phone, business email (only one published for enquiries), street address,
   website URL (empty if none), Google rating and review count if shown, social page links.
   Open their website with `web_extract` only to confirm it exists and grab contact details.
   Never collect personal details of staff (home addresses, personal mobiles, private emails).
4. **Write a one-line reason** why this is a good lead, e.g.
   "4.8 stars from 90 reviews but only a Facebook page."
5. **Send them in one batch** (up to 15 per run):

```bash
TOKEN=$(cat ~/leadforge/hermes-token.txt)
curl -s -X POST https://leadforgehq.au/api/hermes/leads \
  -H "X-Hub-Token: $TOKEN" -H 'Content-Type: application/json' \
  -d '{"leads":[
    {"business_name":"Example Plumbing","phone":"07 3000 0000","email":"info@example.com.au",
     "website":"example.com.au","address":"1 Main St, Chermside QLD 4032","suburb":"Chermside",
     "location":"Brisbane","niche":"Construction","rating":4.8,"review_count":90,
     "socials":["https://facebook.com/exampleplumbing"],
     "reason":"4.8 stars from 90 reviews, site is not mobile-friendly"}
  ]}'
```

   The reply says how many were added and which were skipped (duplicates are skipped automatically).
   Never print the token in your reply.
6. **Report back**, short and plain:
   - how many added / skipped
   - the top 5 to call first:
     `curl -s -H "X-Hub-Token: $TOKEN" 'https://leadforgehq.au/api/hermes/top?limit=5'`
     (LeadForge may take a minute to finish its website checks)

## Rules

- Only business information the business itself published.
- Don't contact any business — finding them is the whole job. AJ does the calling.
- Max 15 new leads per run; quality over quantity.
