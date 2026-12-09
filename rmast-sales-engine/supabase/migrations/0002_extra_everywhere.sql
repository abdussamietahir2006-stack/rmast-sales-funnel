-- Every table gets the "extra" catch-all that leads already has.
--
-- The app writes a few fields that have no column of their own (the rate
-- limiter's lockedUntil, a raw inbound message's receivedAt, ...). lib/db.ts
-- stores any such field in "extra" and merges it back when reading, so no
-- write can silently lose data.
do $$
declare t record;
begin
    for t in
        select c.relname as tablename
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r'
          and not exists (
              select 1 from information_schema.columns
              where table_schema = 'public' and table_name = c.relname and column_name = 'extra'
          )
    loop
        execute format('alter table public.%I add column "extra" jsonb not null default ''{}''', t.tablename);
    end loop;
end $$;
