-- RMAST Sales Engine: initial Postgres schema (MongoDB -> Supabase).
--
-- Design choices, so the rest of the app changes as little as possible:
--
-- * Every table's key is `_id`, a 24-character hex string: the same shape as
--   a MongoDB ObjectId. Migrated rows keep their old id unchanged, so every
--   link already sent in an email (audit pages, demo pages, open-tracking
--   pixels, unsubscribe links) keeps working. New rows get a random id in
--   the same format.
-- * Column names stay camelCase ("companyName", not company_name) so the
--   objects the app passes around keep the exact field names they have today.
--   In hand-written SQL these need double quotes: select "companyName" ...
-- * Dates become real timestamps (timestamptz) instead of ISO strings.
-- * Nested data (audit report, outreach drafts, scores, competitors...) goes
--   in jsonb columns: Postgres stores, indexes and queries JSON natively.
-- * leads."extra" catches any field the copy finds that isn't a column yet,
--   so nothing is lost during migration.
-- * Row Level Security is on for every table with no policies: the public
--   (anon) key can read nothing. The server uses the secret key, which
--   bypasses RLS.

create or replace function public.new_id() returns text
language sql volatile as $$
    select left(replace(gen_random_uuid()::text, '-', ''), 24)
$$;

-- ---------------------------------------------------------------- campaigns
create table public.campaigns (
    "_id"             text primary key default public.new_id(),
    "name"            text not null,
    "niche"           text,
    "country"         text,
    "locations"       jsonb not null default '[]',
    "leadCountPerRun" integer,
    "status"          text not null default 'Active',
    "createdAt"       timestamptz not null default now()
);
create index campaigns_status_idx on public.campaigns ("status");

-- -------------------------------------------------------------------- leads
create table public.leads (
    "_id"                    text primary key default public.new_id(),

    -- who they are
    "companyName"            text not null,
    "niche"                  text,
    "market"                 text,
    "location"               text,
    "website"                text,
    "phone"                  text,
    "email"                  text,
    "whatsapp"               text,
    "facebook"               text,
    "instagram"              text,
    "linkedin"               text,
    "ownerName"              text,
    "ownerTitle"             text,
    "ownerLinkedin"          text,
    "licenseInfo"            text,
    "businessStatus"         text,
    "contactMethod"          text,

    -- where they came from
    "contactSource"          text,
    "discoveredBy"           text,
    "campaignId"             text references public.campaigns ("_id") on delete set null,
    "dedupeKey"              text,

    -- pipeline
    "status"                 text not null default 'New',
    "createdAt"              timestamptz not null default now(),
    "firstContactedAt"       timestamptz,
    "firstReplyAt"           timestamptz,
    "closedAt"               timestamptz,
    "winLossReason"          text,
    "lockedUntil"            timestamptz,
    "optedOut"               boolean not null default false,
    "optedOutAt"             timestamptz,
    "optedOutReason"         text,

    -- activity check
    "activityVerdict"        text,
    "activityScore"          integer,
    "activitySignals"        jsonb,
    "activityCheckedAt"      timestamptz,

    -- analysis & enrichment
    "growthScore"            integer,
    "scores"                 jsonb,
    "problems"               jsonb,
    "recommendations"        jsonb,
    "analyzedAt"             timestamptz,
    "enrichedAt"             timestamptz,
    "competitors"            jsonb,
    "competitorsGeneratedAt" timestamptz,

    -- audit page
    "auditSlug"              text unique,
    "auditSummary"           text,
    "auditReport"            jsonb,
    "auditGeneratedAt"       timestamptz,
    "auditViewCount"         integer not null default 0,
    "auditLastViewedAt"      timestamptz,

    -- demo page
    "demoUrl"                text,
    "demoDescription"        text,
    "demoHtml"               text,
    "demoGeneratedAt"        timestamptz,
    "demoViewCount"          integer not null default 0,
    "demoLastViewedAt"       timestamptz,

    -- outreach drafts: { email, whatsapp, instagram, facebook, linkedin }
    "outreachMessages"       jsonb,
    "outreachGeneratedAt"    timestamptz,

    -- safety net for fields not listed above
    "extra"                  jsonb not null default '{}'
);
create index leads_status_created_idx   on public.leads ("status", "createdAt" desc);
create index leads_created_idx          on public.leads ("createdAt" desc);
create index leads_campaign_idx         on public.leads ("campaignId");
create index leads_dedupe_idx           on public.leads ("dedupeKey");
create index leads_email_idx            on public.leads (lower("email"));
create index leads_discovered_idx       on public.leads ("discoveredBy", "createdAt" desc);
-- Company-name search ("contains", any case) without scanning every row.
create extension if not exists pg_trgm with schema extensions;
create index leads_company_trgm_idx     on public.leads using gin ("companyName" extensions.gin_trgm_ops);

-- ---------------------------------------------------------------- messages
create table public.messages (
    "_id"               text primary key default public.new_id(),
    "leadId"            text not null references public.leads ("_id") on delete cascade,
    "channel"           text not null,
    "direction"         text not null,              -- outbound | inbound
    "content"           text not null,
    "sentiment"         text,
    "providerMessageId" text,
    "internetMessageId" text,
    "deliveredVia"      text,
    "sentAt"            timestamptz not null default now(),
    "openCount"         integer not null default 0,
    "firstOpenedAt"     timestamptz,
    "lastOpenedAt"      timestamptz
);
create index messages_lead_sent_idx      on public.messages ("leadId", "sentAt");
create index messages_channel_sent_idx   on public.messages ("channel", "sentAt" desc);
create index messages_direction_sent_idx on public.messages ("direction", "sentAt" desc);
create index messages_provider_idx       on public.messages ("providerMessageId");
create index messages_internet_idx       on public.messages ("internetMessageId");

-- ---------------------------------------------------- per-lead logs & notes
create table public.activities (
    "_id"         text primary key default public.new_id(),
    "leadId"      text not null references public.leads ("_id") on delete cascade,
    "type"        text not null,
    "description" text,
    "createdAt"   timestamptz not null default now()
);
create index activities_lead_created_idx on public.activities ("leadId", "createdAt" desc);
create index activities_created_idx      on public.activities ("createdAt" desc);

create table public.notes (
    "_id"       text primary key default public.new_id(),
    "leadId"    text not null references public.leads ("_id") on delete cascade,
    "content"   text not null,
    "createdAt" timestamptz not null default now()
);
create index notes_lead_created_idx on public.notes ("leadId", "createdAt" desc);

create table public."callNotes" (
    "_id"         text primary key default public.new_id(),
    "leadId"      text not null references public.leads ("_id") on delete cascade,
    "companyName" text,
    "notes"       text not null,
    "summary"     text,
    "nextSteps"   text,
    "createdAt"   timestamptz not null default now()
);
create index callnotes_lead_created_idx on public."callNotes" ("leadId", "createdAt" desc);

create table public.appointments (
    "_id"             text primary key default public.new_id(),
    "leadId"          text not null references public.leads ("_id") on delete cascade,
    "companyName"     text,
    "scheduledAt"     timestamptz not null,
    "serviceInterest" text,
    "budget"          text,
    "timeline"        text,
    "status"          text not null default 'Scheduled',
    "source"          text,
    "createdAt"       timestamptz not null default now()
);
create index appointments_scheduled_idx   on public.appointments ("scheduledAt");
create index appointments_lead_status_idx on public.appointments ("leadId", "status");

-- -------------------------------------------- leads removed after no reply
create table public."retiredLeads" (
    "_id"         text primary key default public.new_id(),
    "dedupeKey"   text,
    "email"       text,
    "website"     text,
    "companyName" text,
    "reason"      text,
    "retiredAt"   timestamptz not null default now()
);
create index retired_dedupe_idx on public."retiredLeads" ("dedupeKey");
create index retired_email_idx  on public."retiredLeads" (lower("email"));

-- ------------------------------------------------- opt-outs / do-not-email
create table public.suppressions (
    "_id"       text primary key default public.new_id(),
    "email"     text not null unique,
    "reason"    text,
    "createdAt" timestamptz not null default now()
);

-- ------------------------------------- replies that matched no known lead
create table public."unmatchedInbound" (
    "_id"        text primary key default public.new_id(),
    "channel"    text,
    "from"       text,
    "content"    text,
    "receivedAt" timestamptz not null default now(),
    "payload"    jsonb not null default '{}'   -- the full raw message
);

-- ------------------------------------------------------ engine bookkeeping
create table public.engine_runs (
    "_id"     text primary key default public.new_id(),
    "summary" text,
    "ranAt"   timestamptz not null default now()
);
create index engine_runs_ran_idx on public.engine_runs ("ranAt" desc);

create table public."dailyLeadPlans" (
    "_id"   text primary key default public.new_id(),
    "date"  text not null unique,        -- plan day, e.g. 2026-12-10
    "total" integer not null,
    "setAt" timestamptz not null default now()
);

create table public.goals (
    "_id"           text primary key default public.new_id(),
    "month"         text not null unique, -- e.g. 2026-12
    "targetClients" integer,
    "createdAt"     timestamptz not null default now(),
    "updatedAt"     timestamptz
);

create table public."customFeatures" (
    "_id"         text primary key default public.new_id(),
    "name"        text not null,
    "slug"        text not null unique,
    "description" text,
    "dataSource"  text,
    "viewType"    text,
    "filterField" text,
    "filterValue" text,
    "createdAt"   timestamptz not null default now()
);

-- One row: the operator's settings and business profile.
create table public.settings (
    "_id"             text primary key default public.new_id(),
    "autoSendEnabled" boolean not null default false,
    "companyName"     text,
    "contactEmail"    text,
    "phone"           text,
    "website"         text,
    "whatsapp"        text,
    "facebook"        text,
    "instagram"       text,
    "linkedin"        text,
    "updatedAt"       timestamptz
);

-- Dashboard login: one row, _id = 'operator'.
create table public.auth (
    "_id"             text primary key,
    "passwordHash"    text not null,
    "passwordSalt"    text not null,
    "passwordVersion" integer not null default 1,
    "updatedAt"       timestamptz
);

-- Request rate limiting. Mongo expired these rows by itself; here the app
-- deletes expired rows as it goes, and expiresAt is indexed for that.
create table public."rateLimits" (
    "_id"             text primary key,
    "count"           integer not null default 0,
    "windowStartedAt" bigint not null,
    "expiresAt"       timestamptz not null
);
create index ratelimits_expires_idx on public."rateLimits" ("expiresAt");

-- ------------------------------------------------------------------ access
-- Lock every table: RLS on with no policies, and no grants for the public
-- roles. Only the server (secret key / postgres user) can read or write.
do $$
declare t record;
begin
    for t in select tablename from pg_tables where schemaname = 'public' loop
        execute format('alter table public.%I enable row level security', t.tablename);
        execute format('revoke all on public.%I from anon, authenticated', t.tablename);
        execute format('grant all on public.%I to service_role', t.tablename);
    end loop;
end $$;
revoke execute on function public.new_id() from anon, authenticated;
