-- Each mailbox waits 5 minutes between its own outreach emails, so the two
-- take turns: A, then B a minute or two later, then A again 5 minutes after
-- its last one, and so on.
alter table mailboxes add column if not exists "nextSendAt" timestamptz;

-- The queue drives itself: one drain at a time holds this lease while it
-- sends, then hands over to the next run if emails are still waiting.
alter table "outreachState" add column if not exists "drainUntil" timestamptz;
