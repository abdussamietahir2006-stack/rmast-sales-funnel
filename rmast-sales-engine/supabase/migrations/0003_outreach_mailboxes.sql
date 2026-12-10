-- Outreach rotates between two sender mailboxes (lib/mailboxes.ts,
-- lib/outbox.ts): A = Spacemail (info@rmaststudio.com), B = Gmail.
--
-- The state lives here, not in memory, because every send runs in a fresh
-- serverless function: which mailbox went last, how many each sent today,
-- when the next outreach email may go, and the queue of emails waiting.

-- One row per sender mailbox.
create table public.mailboxes (
    "_id"         text primary key,              -- 'A' | 'B'
    "day"         date,                          -- the day "sentToday" counts (Pakistan time)
    "sentToday"   integer not null default 0,
    "lastUsedAt"  timestamptz,
    "lastOkAt"    timestamptz,
    "lastError"   text,
    "lastErrorAt" timestamptz,
    "extra"       jsonb not null default '{}'
);
insert into public.mailboxes ("_id") values ('A'), ('B') on conflict do nothing;

-- One row, _id = 'outreach': the rotation and the spacing between sends.
create table public."outreachState" (
    "_id"        text primary key,
    "lastSender" text,                           -- mailbox of the last first-contact email
    "nextSendAt" timestamptz,                    -- no outreach email before this
    "extra"      jsonb not null default '{}'
);
insert into public."outreachState" ("_id") values ('outreach') on conflict do nothing;

-- Emails waiting their turn. Sent one at a time, 2-5 minutes apart, by
-- /api/cron/outbox (and right away when the queue is free).
create table public.outbox (
    "_id"        text primary key default public.new_id(),
    "leadId"     text not null references public.leads("_id") on delete cascade,
    "kind"       text not null,                  -- 'first' | 'follow-up' | 'reply'
    "content"    text not null,
    "inReplyTo"  text,
    "mailbox"    text,                           -- fixed once a thread has started; null = rotate
    "status"     text not null default 'queued', -- queued | sending | sent | failed | cancelled
    "notBefore"  timestamptz not null default now(),
    "attempts"   integer not null default 0,
    "claimedAt"  timestamptz,
    "lastError"  text,
    "messageId"  text,                           -- messages._id once sent
    "createdAt"  timestamptz not null default now(),
    "sentAt"     timestamptz,
    "extra"      jsonb not null default '{}'
);
create index outbox_due_idx on public.outbox ("status", "notBefore");
create index outbox_lead_idx on public.outbox ("leadId", "status");

-- Locked like every other table: server only.
do $$
declare t text;
begin
    foreach t in array array['mailboxes', 'outreachState', 'outbox'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('revoke all on public.%I from anon, authenticated', t);
        execute format('grant all on public.%I to service_role', t);
    end loop;
end $$;
