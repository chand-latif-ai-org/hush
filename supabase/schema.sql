-- Hush: database schema, Row Level Security and helper functions.
-- Run this once in Supabase: SQL Editor > New query > paste > Run.

-- ---------------------------------------------------------------
-- documents
-- ---------------------------------------------------------------
create table if not exists public.documents (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  title text not null default '',
  title_is_manual boolean not null default false,
  content text not null default '',
  tags text[] not null default '{}',
  category text not null default 'Writing',
  status text not null default 'draft' check (status in ('idea', 'draft', 'finished')),
  pinned boolean not null default false,
  is_locked boolean not null default false,
  encrypted_content text,
  word_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),       -- when the text was last edited (set by the client)
  deleted_at timestamptz,                               -- soft delete (trash)
  server_updated_at timestamptz not null default now()  -- set by the server on every write; used as the pull cursor
);

create index if not exists documents_user_server_updated on public.documents (user_id, server_updated_at);

-- ---------------------------------------------------------------
-- document_versions
-- ---------------------------------------------------------------
create table if not exists public.document_versions (
  id uuid primary key,
  document_id uuid not null references public.documents (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  content text not null,             -- for locked documents this holds ciphertext ("enc1:..."), never plain text
  word_count integer not null default 0,
  reason text not null default 'auto' check (reason in ('auto', 'manual', 'session', 'restore', 'conflict')),
  created_at timestamptz not null default now()
);

create index if not exists document_versions_doc on public.document_versions (document_id, created_at desc);
create index if not exists document_versions_user on public.document_versions (user_id, created_at);

-- ---------------------------------------------------------------
-- writing_stats: one row per user per day
-- ---------------------------------------------------------------
create table if not exists public.writing_stats (
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  date date not null,
  words_written integer not null default 0,
  primary key (user_id, date)
);

-- ---------------------------------------------------------------
-- user_settings
-- ---------------------------------------------------------------
create table if not exists public.user_settings (
  user_id uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  theme text not null default 'system',
  font text not null default 'serif',
  font_size integer not null default 19,
  line_height numeric not null default 1.7,
  line_width integer not null default 68,
  daily_word_goal integer not null default 500,
  signature text not null default '',
  categories text[] not null default '{Writing,Notes}',
  pin_hash text,
  pin_salt text,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------
-- server_updated_at trigger (reliable sync cursor, independent of device clocks)
-- ---------------------------------------------------------------
create or replace function public.touch_server_updated_at()
returns trigger language plpgsql as $$
begin
  new.server_updated_at := clock_timestamp();
  return new;
end $$;

drop trigger if exists documents_touch on public.documents;
create trigger documents_touch before insert or update on public.documents
  for each row execute function public.touch_server_updated_at();

-- ---------------------------------------------------------------
-- Row Level Security: every user can only see and change their own rows
-- ---------------------------------------------------------------
alter table public.documents enable row level security;
alter table public.document_versions enable row level security;
alter table public.writing_stats enable row level security;
alter table public.user_settings enable row level security;

drop policy if exists "own documents" on public.documents;
create policy "own documents" on public.documents
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "own versions" on public.document_versions;
create policy "own versions" on public.document_versions
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.documents d where d.id = document_id and d.user_id = (select auth.uid()))
  );

drop policy if exists "own stats" on public.writing_stats;
create policy "own stats" on public.writing_stats
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "own settings" on public.user_settings;
create policy "own settings" on public.user_settings
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------
-- add_words: atomically add a (possibly negative) word delta to today's row.
-- Deltas from several devices add up instead of overwriting each other.
-- ---------------------------------------------------------------
create or replace function public.add_words(p_date date, p_delta integer)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare result integer;
begin
  insert into public.writing_stats (user_id, date, words_written)
  values (auth.uid(), p_date, greatest(p_delta, 0))
  on conflict (user_id, date)
  do update set words_written = greatest(public.writing_stats.words_written + p_delta, 0)
  returning words_written into result;
  return result;
end $$;

grant execute on function public.add_words(date, integer) to authenticated;

-- ---------------------------------------------------------------
-- delete_my_account: lets a signed-in user delete their own account.
-- All their rows go with it (on delete cascade).
-- ---------------------------------------------------------------
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  delete from auth.users where id = auth.uid();
end $$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------------------------------------------------------------
-- Realtime: push document and settings changes to the user's other devices
-- (Realtime respects the RLS policies above.)
-- ---------------------------------------------------------------
do $$
begin
  begin
    alter publication supabase_realtime add table public.documents;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.user_settings;
  exception when duplicate_object then null;
  end;
end $$;

-- ---------------------------------------------------------------
-- Categories (added Dec 2026). Safe to re-run on an existing database.
-- ---------------------------------------------------------------
alter table public.documents add column if not exists category text not null default 'Writing';
alter table public.user_settings add column if not exists categories text[] not null default '{Writing,Notes}';
