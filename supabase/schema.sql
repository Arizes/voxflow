begin;

create table if not exists public.voxflow_dictionary (
  id text not null default gen_random_uuid()::text,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  word text not null,
  misheard_as jsonb not null default '[]' check (jsonb_typeof(misheard_as) = 'array'),
  auto_learned boolean not null default false,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  primary key (user_id, id)
);

create table if not exists public.voxflow_snippets (
  id text not null default gen_random_uuid()::text,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  trigger text not null,
  expansion text not null,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  primary key (user_id, id)
);

create table if not exists public.voxflow_history (
  id text not null default gen_random_uuid()::text,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  raw_text text not null,
  polished_text text not null,
  app_name text,
  category text,
  style text,
  language text,
  words_count integer not null default 0,
  wpm integer not null default 0,
  fixes_count integer not null default 0,
  duration_ms integer not null default 0,
  platform text,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.voxflow_preferences (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  style_rules jsonb not null default '{}',
  transforms jsonb not null default '[]',
  settings_sync jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  constraint local_credentials check (
    jsonb_typeof(settings_sync) = 'object'
    and settings_sync::text !~* '"[^"]*(api[_-]?key|token|password|secret)"[[:space:]]*:'
  )
);

create table if not exists public.voxflow_daily_stats (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day date not null,
  words integer not null default 0,
  dictations integer not null default 0,
  fixes integer not null default 0,
  speech_ms integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

create index if not exists voxflow_dictionary_changes on public.voxflow_dictionary(user_id, updated_at);
create index if not exists voxflow_snippet_changes on public.voxflow_snippets(user_id, updated_at);
create index if not exists voxflow_history_recent on public.voxflow_history(user_id, created_at desc);

do $$
declare
  relation text;
begin
  foreach relation in array array[
    'voxflow_dictionary', 'voxflow_snippets', 'voxflow_history',
    'voxflow_preferences', 'voxflow_daily_stats'
  ] loop
    execute format('alter table public.%I enable row level security', relation);
    execute format('revoke all on public.%I from public, anon, authenticated', relation);
    execute format('grant select, insert, update, delete on public.%I to authenticated', relation);
    execute format('drop policy if exists own_rows on public.%I', relation);
    execute format('create policy own_rows on public.%I for all to authenticated
      using ((select auth.uid()) = user_id)
      with check ((select auth.uid()) = user_id)', relation);
  end loop;
end $$;

commit;
