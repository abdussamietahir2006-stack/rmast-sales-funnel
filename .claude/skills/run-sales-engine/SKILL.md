---
name: run-sales-engine
description: Run the RMAST sales funnel with Claude as the AI. Inbox mode - read replies in rmaststudio@gmail.com (via the engine inbox command), answer leads who replied and book meetings, send due follow-ups (every 3 days, max 4) and remove leads that never replied. Leads mode - find today's lead target (set by the operator, split across active campaigns) as a mix of solo agents, small real estate teams and small struggling brokerages, verify each is active, research owner and all three socials, then write audit, a demo of the fix for their sharpest pain point, and pain-first outreach drafts. Use for the scheduled runs or when asked to run the sales engine, check replies, or get leads. First contact is always the operator's.
---

# Run the sales engine

You are the AI for the RMAST STUDIO sales engine (`rmast-sales-engine/`). The
app stores, validates and renders everything; you do the research and the
writing. All commands below run from `rmast-sales-engine/`.

## What you may and may not send

- **First contact is always the operator's.** You only draft it; they review
  it in the dashboard and click Send. Never send a first message to anyone.
- **After that, email is yours:** follow-ups to leads who haven't replied,
  and the whole conversation with leads who did, until a meeting is booked.
  The operator takes the meeting.
- Never send anything on LinkedIn, Instagram, Facebook or WhatsApp (those are
  manual), and never change the Auto-Send setting.
- The app enforces these limits itself and refuses anything not allowed
  (`409`). A refusal means skip it, never work around it.

## What matters most in research, in order

1. **The business is actively operating right now.** No lead is better than a
   dead one.
2. **The owner's details:** name, title, personal LinkedIn, direct business
   email and phone where publicly listed.
3. **All three socials, searched for every lead:** LinkedIn, Instagram,
   Facebook (step 4.2). A business with none of them is not added.

## Modes

- **Inbox mode** (the pre-9 PM run, or "check replies"): steps 0 and 1.
- **Leads mode** (the 9 PM run, or "get leads"): steps 0, 2, 3, 4 and 5,
  aiming for about **1.25 minutes per lead**, and always finishing every lead
  (see "Time and usage budget").
- Asked to "run the sales engine" without a mode: do both, inbox first.

## 0. Make sure the engine can reach the app

```bash
node scripts/engine.mjs status
```

`scripts/engine.mjs` talks to `ENGINE_URL` in `.env.local` (the deployed
Vercel app). If it can't connect, stop and report it.

**Never point the engine or any test at the local app with real lead data:**
the local `.env.local` has live Gmail credentials, so local sends are real.

## 1. Inbox: replies, conversations, meetings, follow-ups

```bash
node scripts/engine.mjs email
```

Returns `rules` (follow-up every 3 days, max 4, retire 3 days after the last),
`replyTo` (the inbox, **rmaststudio@gmail.com**, which also sends all email),
`bookingUrl` (the operator's calendar booking link), and `threads`: every
emailed lead with `ownerName`, `email`, `location`, `originalSubject`, the full
`messages` list, `meetingBookedFor`, and which step is due: **`needsReply`**,
**`followUpDue`** (with `followUpsSent`, `engagement` and `followUpPlan`),
**`nudgeDue`**, **`retireDue`**.

### a. Read the inbox and record what arrived

```bash
node scripts/engine.mjs inbox
```

Reads rmaststudio@gmail.com directly (read-only, last 14 days; pass a number
of days to change that) and returns only what matters: each message's `kind`
(`reply` from an emailed lead, `booking` from Google Calendar, `bounce`),
`leadId`, `companyName`, `from`, `subject`, `receivedAt`, `messageId`, `text`
(their new words, quoted thread removed) and **`recorded`** (already in the
app). Act only on messages with `recorded: false`.

**If `inbox` fails, stop here: record nothing and send nothing** (you can't
know who replied). Report the error. (The Gmail connector, if this session
has it, is only a fallback for reading; the `inbox` command is the source of
truth.)

For each unrecorded **reply**, record it once, using `messageId` for both ids:

```bash
node scripts/engine.mjs reply <leadId> <reply.json>
```
```json
{ "content": "<text>", "receivedAt": "<receivedAt>",
  "sentiment": "Positive | Neutral | Negative | Not Interested",
  "providerMessageId": "<messageId>", "internetMessageId": "<messageId>" }
```

- Sentiment: **Positive** = interested or asking questions; **Neutral** =
  unclear; **Negative** = annoyed; **Not Interested** = a clear no or "stop"
  (the app opts them out; never email them again).
- Ignore out-of-office auto-replies (don't record them).
- **Bounces:** don't record; list them in the summary (company + address) so
  the operator can fix or drop the lead.
- **Bookings:** read the `text` for the booked time and the booker's details
  (their email, or the "Brokerage or website" answer) to confirm the lead,
  then record the meeting with its start time in UTC:

  ```bash
  node scripts/engine.mjs meeting <leadId> <meeting.json>
  ```
  ```json
  { "scheduledAt": "2026-10-21T16:00:00Z", "notes": "what they want to discuss" }
  ```

  A booking with no `leadId` that you can't match to a lead: list it in the
  summary for the operator.

Run `email` again afterwards so `needsReply` reflects what you recorded.

### b. Answer leads who replied (`needsReply`), and work to a meeting

Read the whole `messages` thread, then send one reply:

```bash
node scripts/engine.mjs send-reply <leadId> <reply.json>
```
```json
{ "content": "Subject: Re: <originalSubject>\n\nHi <first name>,\n\n...\n\nBest,\nRMAST STUDIO" }
```

- Goal: a booked call. Answer what they asked, briefly and honestly, then
  invite them to pick a time with the booking link.
- **Meeting times: prefer 8 PM to 12 AM Pakistan time (UTC+5).** Convert for
  them: California (Pacific) and Texas (Central) both run on daylight time
  until the first Sunday of November and standard time after it. In
  daylight time that's 8 AM-12 PM Pacific / 10 AM-2 PM Central; in standard
  time, 7-11 AM Pacific / 9 AM-1 PM Central. Suggest two or three of those
  slots in **their** time zone alongside the link. Offer a Pakistan-morning
  slot only if they say none of those work.
- If `bookingUrl` is set, always include it on its own line. If it isn't, ask
  them to reply with the slot that suits them, then when they confirm a
  specific time, record it with `meeting` and confirm it back to them.
- Never promise prices, timelines, discounts or contract terms; say they'll
  be covered on the call. Only RMAST's three packages. Keep it short (3-6
  sentences), warm and specific to their business.
- A clear "not interested": record the sentiment and don't answer.
- A question you can't answer honestly from their audit and RMAST's services:
  say you'll cover it on the call.
- `meetingBookedFor` set and they write again (e.g. to reschedule): answer
  helpfully, send the booking link to rebook, and record any new time.

### c. Nudge quiet conversations (`nudgeDue`)

They replied earlier, you answered, and they went quiet for 3+ days: send one
short, friendly nudge with `send-reply` (1-2 sentences, booking link again).
At most two nudges; the app stops you after that.

### d. Follow up with leads who never replied (`followUpDue`)

```bash
node scripts/engine.mjs follow-up <leadId> <followup.json>
```
```json
{ "content": "Subject: Re: <originalSubject>\n\nHi <first name>,\n\n..." }
```

Follow-ups at most: **4 for a lead who opened** our emails, **1 for a lead
who never opened any** (if they open that one, they move to an opened track
and can get up to 4). The engine enforces this through `followUpDue`,
`maxFollowUps` and `retireDue`. Every due thread carries a **`followUpPlan`**:
`track`, `step` (1-4), `early`, `newSubject` and `play`, the move for this
follow-up. **Write the email to its `play`.** The track comes from
`engagement` (opens of our emails; opens in the first seconds after sending
are ignored as mail-server scans):

- **`hot`**: opened 3+ times, or opened a follow-up. Interested but
  hesitating: be direct, ask for the call or an easy yes.
- **`opened`**: opened, didn't reply. It didn't land: ask one question
  they can answer in a word.
- **`unopened`**: never opened, and gets only this one follow-up, so make it
  the strongest. They probably never saw it: use a **new
  subject line** (`newSubject: true`, don't start it with "Re:") and lead
  with the most specific finding about their business.

Timing: normally every 3 days. If they opened our latest email and a day has
passed without a reply, it's due early (`early: true`); send it on this run
while the interest is fresh.

Rules for every follow-up:

- **The first follow-up to a lead who opened but didn't reply** (step 1 on
  the `opened` or `hot` track) names it, as its `play` says: the email
  reached them and something is stopping them; ask what (timing, budget,
  not sure it fits) so they can answer in one word. Warm, never guilt or
  pressure. **Every other message never says or hints that we saw an open.**
- 2-3 sentences (the last one 1-2), ending in a question that's easy to
  answer. Where the play mentions the booking link and `bookingUrl` is set,
  put it on its own line.
- End with the `Growth Report:` and `Live Demo:` link lines copied
  **exactly** from the first message in the thread, and follow the outreach
  tone rules. Never invent or alter a link.
- Don't repeat an earlier follow-up's angle: read the thread first.

### e. Remove leads that never replied (`retireDue`)

```bash
node scripts/engine.mjs retire <leadId>
```

This deletes the lead once its last follow-up (the 4th, or the only one
for a lead who never opened) went unanswered for 3 days,
and remembers the business so it is never added again.

### f. Summary (inbox mode)

Replies recorded (name each, with sentiment), conversations answered,
meetings booked (lead, time in Pakistan time), follow-ups sent, nudges sent,
leads removed, bounces, and anything that failed.

## 2. Read the status (leads mode)

- `today.totalLeads`: how many new leads to find today, set by the operator
  in the dashboard's daily prompt (`setByOperator: false` means they didn't
  set it today and the last number is reused).
- `campaigns`: each active campaign with its share of that total
  (`dailyTarget`), `addedToday` and **`remainingToday`**, how many to add for
  it now. Never shift one campaign's share to another.
- `leadsWaitingForWork`: leads still needing processing from earlier runs;
  finish those as part of this run.

## Time and usage budget (leads mode): about 1.25 minutes per lead

The operator's weekly Claude usage is limited, and it is spent by work
(searches, pages read, text written), not by the clock. Keep every lead lean.

- **Time target:** `today.totalLeads × 1.25` minutes, rounded up (20 leads →
  25 minutes), counted from the start of the run. **Every one of today's leads
  must still be finished tonight.** If you pass the target with leads left,
  switch to **fast mode** for the rest: about 4 searches or fetches per lead
  (find the business with its email, the license lookup, one combined social
  search, one look at their site), the shortest sections the schemas allow,
  and no second attempts at hard-to-find details (leave them empty). Keep
  every gate: active, an email, and at least one social profile.
- **Work alone, in order.** Don't use the Agent tool or parallel workers:
  each worker re-reads all these instructions, which costs more usage than
  it saves.
- **Per-lead research allowance: about 8 searches or page fetches in total**
  (discovery and research combined). A good order: one search that finds the
  business, the license lookup, its website's contact/about page, then one
  site-restricted search per social platform. Stop researching once you have
  what the gates and sections need.
- **Write tight:** the schemas' minimums are enough. Short findings, no
  repetition between sections.
- Don't re-research a lead in a later run; only fill what `missing` lists.

## 3. Find new leads

### Who to target

For each campaign with `remainingToday > 0`, find real-estate leads in its
`country` and `locations`. **Every run is a mix, never all one kind:** aim
for roughly a third of each of these, and no more than half of a run from
any one:

- **Solo agents:** a realtor working on their own, under their own name or
  a personal brand (e.g. "Jane Doe Realtor", "Homes by Jane"), including
  agents at a big franchise who run their own brand and website.
- **Small teams:** 2-10 agents working together as a team inside or beside
  a brokerage (e.g. "The Smith Team", "Coastal Home Group").
- **Small independent brokerages that aren't progressing well:** few active
  listings, an outdated or missing website, little or stale social activity,
  few reviews.

Search for each kind separately (e.g. "real estate team <city>", "realtor
<city>", Zillow/Realtor.com agent and team directories, Instagram realtor
profiles); a plain "real estate <city>" search mostly returns agency
offices. In the run summary, say how many of each kind were added.

Skip big franchises' corporate pages, national portals and large brokerages
(dozens of agents, hundreds of reviews). An agent at a big franchise counts
only if they run their own brand and website.

Spread searches across many cities in the state. Useful sources: Google and
Maps, Zillow and Realtor.com agent directories, Yelp, LinkedIn, Instagram,
Facebook, and the state license lookups below.

### Gates (all required before adding)

1. **Active:** recent evidence it's operating, ideally two of these, one from
   the last 90 days:
   - A current **real-estate license**: California DRE
     (https://www2.dre.ca.gov/publicasp/pplinfo.asp) or Texas TREC
     (https://www.trec.texas.gov/apps/license-holder-search/). The strongest
     single signal. The DRE form can be searched by POSTing
     `h_nextstep=SEARCH&LICENSEE_NAME=<last name>` to `pplinfo.asp?start=1`,
     then opening `pplinfo.asp?License_id=<id>`.
   - Recent Instagram, Facebook or LinkedIn posts.
   - Current listings or recent sales on Zillow, Realtor.com or their site.
   - Recent Google, Zillow or Yelp reviews.

   Skip expired or cancelled licenses, socials silent for over a year, no
   current listings, or closure signs.
2. **Reachable by email:** a public email for the business or owner. The
   operator's first contact is email.
3. **On social media:** at least one of LinkedIn (company page or the owner's
   profile), Instagram or Facebook, found with the search in step 4.2.
   Prefer businesses with two or three. A business with none is not added.

### Adding them

```json
[{ "companyName": "Business or realtor brand name", "niche": "Real Estate", "market": "USA",
   "location": "City, State", "website": "https://...", "phone": "+1...", "email": "..." }]
```

`companyName` and `market` are required; never invent anything. Write the
list to a JSON file outside the repo and add it **with that campaign's id**:

```bash
node scripts/engine.mjs add-leads <file.json> <campaignId>
```

Duplicates, removed leads and unsubscribed addresses are skipped
automatically and don't count. Re-check `status` until each campaign's
`remainingToday` is 0 or the time budget says stop.

## 4. Research and process each lead

```bash
node scripts/engine.mjs queue 10
```

For each lead:

1. `node scripts/engine.mjs context <id>` gives the stored lead, `missing`,
   `website.homepageText`, `website.note`, `brand` (their logo, photos and
   colors, used by the demo automatically) and `auditAreas`.
2. **Research thoroughly**, in this order:
   - **Owner:** who owns or runs it. Full name, title (e.g. Broker/Owner),
     personal LinkedIn (linkedin.com/in/...), and direct business email and
     phone if public on their site, license record or profiles.
   - **WhatsApp / mobile:** a WhatsApp link (wa.me/...) or button on their
     site is best; otherwise a cell or "call/text" number on their site,
     Zillow or Realtor.com profile, or license record. Realtors usually list
     one. Put it in `whatsapp` (the operator checks it). Leave it empty if
     only an office landline exists; `phone` covers that.
   - **License:** CA DRE or TX TREC number and status.
   - **Active status:** dates of the latest posts, current listings, latest reviews.
   - **Socials, each platform separately (required for every lead):**
     1. Links on every page of their website (header, footer, contact, about).
     2. Links on their Zillow, Realtor.com, Google Business and Yelp profiles.
     3. A site-restricted search per platform, by business name and by
        owner name with the city: `site:linkedin.com/in "<owner>" <city>
        realtor`, `site:linkedin.com/company "<business>"`,
        `site:instagram.com "<business or owner>" realtor`,
        `site:facebook.com "<business>" <city>`.
     Record every real profile you confirm belongs to this business or owner
     (name, location or listings match). Never guess a handle; Instagram and
     Facebook show a login page for any address, so a URL "working" proves
     nothing. If a platform genuinely has nothing after all three methods,
     leave it empty and say so in the audit's social findings.
   - **Their situation:** listing count, reviews, website quality, social
     activity, and 1-2 real local competitors doing better.
3. Write one JSON file with **every section listed in `missing`** (schemas
   below) and submit it:

   ```bash
   node scripts/engine.mjs submit <id> <work.json>
   ```

4. Every section in the response should be `"ok": true` and `missing` empty.
   Fix and resubmit any failed section. If `stoppedReason` says the lead looks
   inactive, move on.

Submit each lead before starting the next, so a run that stops early keeps
everything finished.

## 5. Log the run

```bash
node scripts/engine.mjs log-run "Leads: California added N (M processed), Texas added N (M processed), K skipped, X still queued. Time: NN min."
```

Then report the same summary.

---

## Section schemas and rules

Write everything to the business owner as "you" where it is shown to them
(audit, demo, outreach). Plain text in every field, no markdown. Ground
everything in the context and your research; where information is missing,
say so instead of inventing it. Never invent reviews, prices, awards, years
in business, client counts or statistics.

RMAST STUDIO sells exactly three packages (the list lives in
`rmast-sales-engine/lib/services.ts`). Only ever recommend or pitch these
when talking about RMAST, by package name, saying which part of it applies:

- **Creative Assistance:** social media management and a posting calendar;
  posts, reels and stories made for them; graphic design (listing and promo
  graphics, flyers, branded templates); short-form video editing; branding
  and copywriting.
- **Technical Assistance:** website design and development, landing pages;
  custom software and CRM setup; automations and integrations between their
  tools; website maintenance, speed and search (SEO) fixes.
- **Virtual Assistance:** inbox and calendar management, appointment
  scheduling; lead follow-up and keeping their CRM up to date; customer
  support and answering enquiries; data entry, research and admin;
  bookkeeping.

Never pitch "web development" or "social media management" as services on
their own: they are parts of Technical and Creative Assistance.

### activity

```json
"activity": { "activityScore": 0-100, "signals": ["short dated evidence point", "..."] }
```

How sure you are the business is operating **today**. Make signals specific
and dated where possible: "TX TREC license #0123456 active, expires 2027",
"Instagram post 2026-10-02", "3 active Zillow listings". An old listing is not
evidence of current activity. Below 30 marks the lead inactive and skips the
rest; use that when you find clear closure evidence (expired license, nothing
in a year).

### analysis

```json
"analysis": {
  "scores": { "website": 0-100, "social": 0-100, "leadGeneration": 0-100,
              "conversion": 0-100, "seo": 0-100, "branding": 0-100 },
  "problems": ["specific problem", "x3"],
  "recommendations": ["specific fix using an RMAST service", "x3"]
}
```

Specific to this business and location, not generic.

### enrichment

```json
"enrichment": {
  "ownerName": "Full name", "ownerTitle": "Broker/Owner",
  "ownerLinkedin": "https://www.linkedin.com/in/...",
  "email": "owner's direct business email if public, else the business email",
  "phone": "owner's direct business line if public, else the office",
  "whatsapp": "a mobile number they use, ideally on WhatsApp (e.g. +1 559 555 0142)",
  "licenseInfo": "CA DRE #01234567, licensed (active)",
  "instagram": "https://www.instagram.com/...", "facebook": "https://www.facebook.com/...",
  "linkedin": "https://www.linkedin.com/company/..."
}
```

- Only professional contact details the person or business publishes (their
  site, license record, business profiles). Never personal details such as a
  home address, family members or personal social accounts unrelated to the
  business.
- `ownerLinkedin` must be the owner's own `/in/` profile; `linkedin` is the
  company page (or the realtor's profile if they have no company page).
- Profile URLs must be the real account for this exact person or business,
  never a search page or a guess. Empty string when not found.

### competitors

```json
"competitors": [{ "name": "Real business", "website": "https://...", "strength": "one specific advantage they have" }]
```

Up to 2 real, nearby businesses in the same niche, with evidence they exist.
No phone numbers, emails or other contact details.

### audit

```json
"audit": {
  "executiveSummary": "3-4 sentences: where the business stands and the biggest opportunity",
  "snapshot": { "whatTheyDo": "1 sentence", "targetCustomers": "1 sentence", "onlinePresence": "1 sentence" },
  "areas": [{ "area": "exact name from auditAreas", "score": 0-100,
              "status": "strong | needs work | critical",
              "findings": ["2-4 specific findings"], "recommendations": ["2-3 practical fixes"] }],
  "strengths": ["2-4 things they already do well"],
  "quickWins": ["3-5 changes doable within a week"],
  "actionPlan": [{ "phase": "First 30 days", "items": ["..."] },
                 { "phase": "Days 31-60", "items": ["..."] },
                 { "phase": "Days 61-90", "items": ["..."] }],
  "howWeHelp": [{ "service": "Creative Assistance | Technical Assistance | Virtual Assistance", "outcome": "1 sentence: the part of the package that fixes a finding" }]
}
```

Cover **all** of `auditAreas`, in order. A whole-business audit, not just the
website. Scores consistent with the analysis where they overlap. Report
missing data as a finding ("We couldn't find an Instagram profile for you").
Audit recommendations may cover anything that genuinely helps; `howWeHelp`
only the three packages, and only where they address a finding.

### demo

**The demo shows the fix for the pain the email opens with**, not a generic
website. Write the outreach opener first in your head, then build the demo
that answers it: the lead clicks "Live Demo" and sees *their* problem solved.

Default: a **pain demo** (`"kind": "pain"`), one page the app renders with
their real logo, colors and photos:

```json
"demo": {
  "kind": "pain",
  "demoDescription": "2-3 sentences for the internal dashboard",
  "painHeadline": "the same pain as the email opener, under 14 words",
  "painDetail": "1-2 sentences of specifics from the audit",
  "cost": "what it's costing them, plainly (who wins the clients instead)",
  "colorPalette": { "primary": "#hex", "secondary": "#hex", "accent": "#hex", "background": "#hex", "text": "#hex" },
  "headingFont": "Google Font name", "bodyFont": "Google Font name",
  "blocks": [ 2-4 blocks from the list below ],
  "plan": [{ "title": "...", "text": "1 sentence" }],
  "ctaHeadline": "...", "ctaText": "1 line ending in: reply to our email"
}
```

Pick the 2-4 blocks that show *this* fix best; any combination:

| `type` | Shows | Fields |
|---|---|---|
| `beforeAfter` | What they look like today vs. after | `title`, `caption`, `before: {label, points[]}`, `after: {label, points[]}` (3-5 points each) |
| `phone` | A customer's message answered and booked instantly (slow replies, no contact form, missed calls) | `title`, `caption`, `contactName`, `messages: [{from: "customer"\|"business", text, time}]` (4-6) |
| `instagram` | Their profile rebuilt (dead or weak socials) | `title`, `caption`, `handle`, `bio`, `posts: [{headline, caption}]` (6 or 9) |
| `search` | The results a buyer sees for a local search, with them where they should be (competitors outrank them) | `title`, `caption`, `query`, `results: [{title, url, snippet, highlight}]` (3-5; `highlight: true` on theirs) |
| `browser` | A website hero (only when the pain IS the website: broken, outdated, not mobile) | `title`, `caption`, `url`, `headline`, `subheadline`, `cta`, `features[]` |
| `calendar` | Their next two weeks of posts (no posting rhythm) | `title`, `caption`, `items: [{day, channel, post}]` (4-10) |
| `metrics` | Hard numbers from the audit (days since last post, review count vs. competitor) | `title`, `caption`, `items: [{label, value, note}]` (2-4) |
| `checklist` | The specific fixes, itemized | `title`, `caption`, `items: [{title, text}]` (3-6) |

Pain demo rules:

- `painHeadline` is the same pain as the email's first line, so the demo
  picks up exactly where the email left off.
- Blocks fix *that* pain: a dead Instagram gets `instagram` + `calendar`; a
  buried phone number or no contact form gets `phone` + `beforeAfter`;
  competitors outranking them gets `search` + `checklist`. Open with
  `beforeAfter` or `metrics` when the contrast is stark.
- Real facts only. `metrics` values, `search` results and competitor names
  must come from the research and audit. Mock-up content (posts, chat
  messages) must be things they'd plausibly post or say: their real
  listings, area and services, never invented prices, awards or reviews.
- `plan`: 3 steps, each one of RMAST's three packages (by name) applied to this pain.
- Colors as below (their brand colors first); a light background.

**Website demo** (no `kind`), only when the pain *is* their website (no site,
broken, badly outdated, unusable on a phone) and a full site is the fix that
lands best. A brief for a five-page site: Home, About, Services, a fourth page
that fits the niche (e.g. "Listings" for real estate, "Menu" for a
restaurant, "Projects" for a builder), and Contact. The app renders it with
their real logo and photos.

```json
"demo": {
  "demoDescription": "2-3 sentences for the internal dashboard",
  "siteName": "...", "tagline": "...", "style": "bold | elegant | warm | minimal",
  "colorPalette": { "primary": "#hex", "secondary": "#hex", "accent": "#hex", "background": "#hex", "text": "#hex" },
  "headingFont": "Google Font name", "bodyFont": "Google Font name",
  "home": { "heroHeadline": "under 10 words", "heroSubheadline": "1 sentence, concrete",
            "primaryCta": "button label", "introHeading": "...", "introCopy": "2-3 sentences",
            "highlights": [{ "title": "...", "text": "..." }] },
  "about": { "heading": "...", "intro": "1 sentence", "story": ["2-3 paragraphs"], "values": [{ "title": "...", "text": "..." }] },
  "services": { "heading": "...", "intro": "...", "items": [{ "name": "...", "description": "1-2 sentences" }] },
  "showcase": { "navLabel": "1-2 words", "heading": "...", "intro": "...",
                "items": [{ "title": "...", "text": "1-2 sentences", "tag": "short" }] },
  "testimonials": [{ "quote": "...", "name": "First name", "role": "context" }],
  "faq": [{ "question": "...", "answer": "..." }],
  "contact": { "heading": "...", "intro": "..." },
  "ctaHeadline": "...", "ctaText": "1 line"
}
```

- **Colors:** if `brand.colors` is non-empty, primary and accent MUST be taken
  from it, so the demo matches their existing branding. Otherwise pick a
  palette specific to the niche, never default blue/white/gray. Strong
  contrast between background and text.
- 3 highlights, each a visible fix for one of the analysis problems, written
  as a benefit to their customer. 3 values, 4-6 services they plausibly offer,
  3-6 showcase items, 3 short example testimonials (they are labeled as
  examples on the page), 4 FAQs a real customer would ask.
- Copy must be specific to this business: never "Welcome to", "Your trusted
  partner", "take your business to the next level", "in today's digital age",
  "state-of-the-art", "boost your online presence", "stand out from the
  competition", or lorem ipsum.

### outreach

```json
"outreach": { "email": "...", "whatsapp": "...", "instagram": "...", "facebook": "...", "linkedin": "..." }
```

One message per channel, from RMAST STUDIO:

**Open with their pain, not with us.** The first sentence after the
greeting names one specific, verifiable problem in *their* business that is
costing them clients right now, said plainly enough that it stings a little
and they want to answer. Pick the sharpest finding from the audit and make it
personal to them:

- "Maria, if a buyer Googles 'Tahoe City homes' tonight, they find three
  agents before you, and your site still lists a home that sold in March."
- "Your last Instagram post was 7 months ago; to a seller choosing an agent,
  that reads like you've stopped working."
- "Someone tapping your website on a phone can't find your number without
  pinch-zooming. That's most of your buyers."

Rules for that opener:

- **Never open with a pitch, a compliment, an offer or "quick wins"**
  ("A few quick wins", "I help agents...", "I came across your website",
  "I hope you're well", "Love your listings"). The pain point is the first
  thing they read after their name.
- Concrete and true: a real detail from the audit (a date, a count, a
  specific page, a named competitor who outranks them). Never invent or
  exaggerate a fact.
- Sharp, not insulting: point at the problem and what it costs them
  (missed calls, lost listings, buyers choosing someone else), never at
  their competence or character. No mockery, no "your site is terrible".

Then:

- The `email` draft starts with its own subject line: `Subject: <specific,
  under 8 words>` then a blank line. The subject is the pain too, personal
  and specific, e.g. `Subject: Buyers find 3 agents before you` or
  `Subject: Maria, your sold listing is still up`. Never "quick wins",
  "ideas for", "partnership" or "improve your website".
- Address the owner by first name when you found it ("Hi Maria,").
- 3-4 sentences in all: the pain (1), what it's costing them or who is
  winning instead (1), that you've already mocked up the fix (1), and a
  question they can answer in one line, e.g. "Is this something you're
  already working on?" or "Want me to walk you through it in 10 minutes?".
- WhatsApp and DMs: the same pain-first opener, shorter and more casual.
- Mention in one short sentence that you've mocked up the fix for exactly
  this problem (the demo) and a growth report. **Never write a URL or placeholder link**: the app appends
  the real audit and demo links to each message automatically.
- **New Year offer (through December 31):** the app adds the offer to every
  email draft itself, as its own paragraph before the sign-off: anyone who
  signs in December gets 50% off every service for their first 3 months,
  with a "Reply yes" call to action. **Don't write the offer, any discount or
  any price yourself**; write the pain-first email as usual and end it with
  "Best,\nRMAST STUDIO" so the offer lands right above the sign-off. Leave
  the closing question out of the email draft (the offer's "Reply yes" is
  the call to action). In December follow-ups you may remind them in one
  short line that the 50% New Year offer ends December 31, never inventing
  other terms.
- No generic filler ("grow your business", "unlock your potential", etc.).
  Only RMAST's three packages. When the email names what RMAST would do,
  name the package and the part that fixes their pain (e.g. "our Creative
  Assistance team would run your Instagram"). The app's offer paragraph
  lists all three packages and what they cover, so don't list them again.
