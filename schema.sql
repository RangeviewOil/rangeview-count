-- Rangeview tool count: database setup
-- Run once in Supabase: SQL Editor > New query > paste > Run.
-- Also: Authentication > Sign In / Providers > turn OFF "Allow new users to sign up".

-- People who can sign in. Rows are added after each person's login is created
-- in Authentication > Users.
create table if not exists public.crew (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  email text not null unique,
  base text,
  role text not null default 'crew' check (role in ('crew','admin')),
  active boolean not null default true
);

-- The tool list (imported from FieldPro's asset export).
create table if not exists public.tools (
  id bigint generated always as identity primary key,
  serial text not null unique,
  serial_key text generated always as (upper(regexp_replace(serial, '[^A-Za-z0-9]', '', 'g'))) stored,
  classification text,
  type text,
  sub_type text,
  description text,
  fp_location text,
  fp_status text,
  od_size text,
  renumbered_from text,  -- set when two tools shared a serial and this one got a new number
  imported_at timestamptz not null default now()
);
create index if not exists tools_serial_key on public.tools (serial_key);

-- A spot is a place tools sit at a base (Racks, Mezzanine, Sea can...).
create table if not exists public.areas (
  id bigint generated always as identity primary key,
  base text not null,
  name text not null,
  done boolean not null default false,
  started_by uuid references public.crew(id) default auth.uid(),
  started_at timestamptz not null default now(),
  done_at timestamptz
);

-- Every tool seen. The newest row for a tool is where it is now.
create table if not exists public.counts (
  id bigint generated always as identity primary key,
  tool_id bigint references public.tools(id),
  area_id bigint references public.areas(id),
  base text not null,
  kind text not null check (kind in ('listed','unlisted')),
  serial_typed text,
  what text,
  size text,
  spot_detail text,
  condition text check (condition in ('good','repair','scrap','rental')),  -- good = in service, repair = out of service, scrap = salvage
  certified boolean,
  decision text not null check (decision in ('keep','sell','scrap','unsure')),
  office_decision text check (office_decision in ('keep','sell','scrap')),
  office_condition text check (office_condition in ('good','repair','scrap','rental')),  -- Ted's call; wins over the crew's
  reviewed_by uuid references public.crew(id),
  reviewed_at timestamptz,
  note text,
  photo_path text,
  counted_by uuid references public.crew(id) default auth.uid(),
  counted_at timestamptz not null default now()
);
create index if not exists counts_tool on public.counts (tool_id);
create index if not exists counts_area on public.counts (area_id);

-- Office opens each base's "final check" list once its spots are done.
create table if not exists public.base_status (
  base text primary key,
  final_open boolean not null default false
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.crew where id = auth.uid() and role = 'admin' and active);
$$;

-- Only people on the crew list (and active) can see or add anything.
create or replace function public.is_crew() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.crew where id = auth.uid() and active);
$$;

alter table public.crew   enable row level security;
alter table public.tools  enable row level security;
alter table public.areas  enable row level security;
alter table public.counts enable row level security;
alter table public.base_status enable row level security;

drop policy if exists base_read on public.base_status;
create policy base_read on public.base_status for select to authenticated using (public.is_crew());
drop policy if exists base_admin on public.base_status;
create policy base_admin on public.base_status for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Sign-in screen lists names, so names are readable before sign-in.
drop policy if exists crew_read on public.crew;
create policy crew_read on public.crew for select to anon, authenticated using (active);
drop policy if exists crew_admin on public.crew;
create policy crew_admin on public.crew for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists tools_read on public.tools;
create policy tools_read on public.tools for select to authenticated using (public.is_crew());
-- Crew can add a tool they find that isn't on the list.
drop policy if exists tools_add on public.tools;
create policy tools_add on public.tools for insert to authenticated with check (public.is_crew() and fp_status = 'Added in count');
drop policy if exists tools_admin on public.tools;
create policy tools_admin on public.tools for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists areas_read on public.areas;
create policy areas_read on public.areas for select to authenticated using (public.is_crew());
drop policy if exists areas_add on public.areas;
create policy areas_add on public.areas for insert to authenticated with check (public.is_crew() and started_by = auth.uid());
drop policy if exists areas_edit on public.areas;
create policy areas_edit on public.areas for update to authenticated using (public.is_crew()) with check (public.is_crew());

drop policy if exists counts_read on public.counts;
create policy counts_read on public.counts for select to authenticated using (public.is_crew());
drop policy if exists counts_add on public.counts;
create policy counts_add on public.counts for insert to authenticated with check (public.is_crew() and counted_by = auth.uid());
drop policy if exists counts_undo on public.counts;
create policy counts_undo on public.counts for delete to authenticated using (counted_by = auth.uid() or public.is_admin());
drop policy if exists counts_admin on public.counts;
create policy counts_admin on public.counts for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- Photos of tools that aren't on the list (private bucket).
insert into storage.buckets (id, name, public) values ('photos', 'photos', false)
on conflict (id) do nothing;
drop policy if exists photos_add on storage.objects;
create policy photos_add on storage.objects for insert to authenticated with check (bucket_id = 'photos' and public.is_crew());
drop policy if exists photos_read on storage.objects;
create policy photos_read on storage.objects for select to authenticated using (bucket_id = 'photos' and public.is_crew());

-- Table access for the app (newer Supabase projects don't grant this by default).
-- Row-level rules above still decide what each person can see or change.
grant usage on schema public to anon, authenticated;
grant select (name, email, base, active) on public.crew to anon;
grant select, insert, update, delete on public.crew, public.tools, public.areas, public.counts, public.base_status to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.is_admin(), public.is_crew() to anon, authenticated;

-- 3rd Party Rental status (pink)
alter table public.counts drop constraint if exists counts_condition_check;
alter table public.counts add constraint counts_condition_check check (condition in ('good','repair','scrap','rental'));
alter table public.counts drop constraint if exists counts_office_condition_check;
alter table public.counts add constraint counts_office_condition_check check (office_condition in ('good','repair','scrap','rental'));
