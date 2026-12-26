# LeadForge

A lead-finding CRM for AJ's website design business (Brisbane, Gold Coast, Sunshine Coast).
Hermes Agent finds local businesses that need a website and sends them in through an API.
LeadForge checks each business's website, scores the lead, and helps AJ call and pitch them.

The full spec is in `docs/BUILD_BRIEF.md`. Read it before starting.

## How to work
- Build in the order of the milestones in the brief. Finish one, check it works, then move on.
- Keep it simple to run: `npm install` then `npm run dev` must start everything.
- Start with an EMPTY database. No sample or seed businesses.
- Write tests for scoring, the website checker and the Hermes API. Run them before saying a milestone is done.
- Open the app in a browser and check each page renders before finishing.
- Never put API keys or the Hermes token in frontend code or in git.

## Talking to AJ
AJ prefers short, plain-language explanations. When finished, say what was built and the one command to run it.
