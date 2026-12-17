-- Mioumuse — Supabase schema
--
-- One-time setup:
--   1. Create a project at supabase.com (free tier is plenty for this).
--   2. Project → SQL Editor → New query → paste this whole file → Run.
--   3. Authentication → Users → Add user. Create the account you'll sign in
--      with (email + password, "Auto Confirm User" checked so you don't need
--      to click an email link).
--   4. Project Settings → API → copy the Project URL and the anon/public
--      key into js/config.js (SUPABASE_URL / SUPABASE_ANON_KEY).
--
-- Row Level Security scopes every row to whoever is signed in — the anon key
-- that ends up in the app's public JS is safe to publish, because without a
-- valid session for one of your users these tables return nothing at all.

create table if not exists trade_shows (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- One of the TRADE_SHOWS keys in js/config.js, e.g. 'magic-las-vegas'.
  show text not null,
  start_date date not null,
  end_date date not null,
  notes text not null default '',
  created_at timestamptz not null default now(),
  constraint trade_shows_dates_in_order check (end_date >= start_date)
);

-- Tasks added by hand (Email, Graphic, Social Media), as on campaigns; the
-- emails counted back from Day 1 are worked out in the app, not stored.
alter table trade_shows add column if not exists tasks jsonb not null default '[]';

create table if not exists campaigns (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- One of the CAMPAIGN_TYPES keys in js/config.js, e.g. 'sale'.
  type text not null default 'sale',
  name text not null default '',
  start_date date not null,
  end_date date not null,
  -- Weekdays it runs on, 0 = Sunday … 6 = Saturday; [] = every day.
  weekdays jsonb not null default '[]',
  -- The campaign's tasks, [{ id, category, dueDate }], read and written whole.
  tasks jsonb not null default '[]',
  notes text not null default '',
  created_at timestamptz not null default now(),
  constraint campaigns_dates_in_order check (end_date >= start_date)
);

-- Only completion is stored — the email tasks themselves are always
-- regenerated from each show's start date, so there's nothing else to keep.
create table if not exists completed_tasks (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  task_id text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, task_id)
);

alter table trade_shows enable row level security;
alter table campaigns enable row level security;
alter table completed_tasks enable row level security;

-- Dropped first so the whole file can be re-run safely.
drop policy if exists "trade_shows: own rows only" on trade_shows;
create policy "trade_shows: own rows only" on trade_shows
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "campaigns: own rows only" on campaigns;
create policy "campaigns: own rows only" on campaigns
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "completed_tasks: own rows only" on completed_tasks;
create policy "completed_tasks: own rows only" on completed_tasks
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Existing projects: weekdays was added after campaigns first shipped, so
-- bring it in without touching anything else.
alter table campaigns add column if not exists weekdays jsonb not null default '[]';

-- ── Platforms: banners ──────────────────────────────────────────────────────

create table if not exists banners (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- One of the PLATFORMS keys in js/config.js, e.g. 'faire'.
  platform text not null,
  name text not null,
  width integer,
  height integer,
  -- Path of the image in the 'banners' storage bucket, or '' for none.
  image_path text not null default '',
  -- [{ styleNo, color }], 1 to 4 of them.
  styles jsonb not null default '[]',
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table banners enable row level security;

drop policy if exists "banners: own rows only" on banners;
create policy "banners: own rows only" on banners
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Banner images. Readable by URL (they're shown on public storefronts anyway)
-- so the app can display them directly; only the signed-in user can add,
-- replace or delete them, and only inside their own <user id>/ folder.
insert into storage.buckets (id, name, public)
values ('banners', 'banners', true)
on conflict (id) do nothing;

drop policy if exists "banners: upload own" on storage.objects;
create policy "banners: upload own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'banners' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "banners: update own" on storage.objects;
create policy "banners: update own" on storage.objects
  for update to authenticated
  using (bucket_id = 'banners' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "banners: delete own" on storage.objects;
create policy "banners: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'banners' and (storage.foldername(name))[1] = auth.uid()::text);

-- Deleting through the API also needs read access to the object itself.
drop policy if exists "banners: read own" on storage.objects;
create policy "banners: read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'banners' and (storage.foldername(name))[1] = auth.uid()::text);

-- Banners gained a type, and can run on several platforms: `platforms` holds
-- them all and replaces the single `platform` column, which is kept (now
-- optional) so nothing saved before is lost.
alter table banners add column if not exists banner_type text not null default 'collection';
alter table banners add column if not exists platforms jsonb not null default '[]';
alter table banners alter column platform drop not null;
update banners set platforms = jsonb_build_array(platform)
  where platforms = '[]'::jsonb and platform is not null;

-- ── Mailchimp: which task is linked to which Mailchimp campaign ─────────────
--
-- One row per linked task (task ids as in completed_tasks). `sent_seen` flips
-- once the app has ticked the task off for a sent campaign, so a task you
-- untick by hand afterwards stays unticked.

create table if not exists task_links (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  task_id text not null,
  mc_campaign_id text not null,
  sent_seen boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (user_id, task_id)
);

alter table task_links enable row level security;

drop policy if exists "task_links: own rows only" on task_links;
create policy "task_links: own rows only" on task_links
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── Styles database (imported from the N41 ATS Excel export) ────────────────
--
-- One row per Style # + Color. Re-importing updates changed fields and adds
-- new rows; styles missing from a newer file are kept as they are.

create table if not exists styles (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  style_no text not null,
  color text not null,
  n41_status text not null default '',
  season text not null default '',
  category text not null default '',
  description text not null default '',
  updated_at timestamptz not null default now(),
  primary key (user_id, style_no, color)
);

alter table styles enable row level security;

drop policy if exists "styles: own rows only" on styles;
create policy "styles: own rows only" on styles
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- style_imports: one row per Excel import that saved anything (Styles →
-- menu → Update history). `added` and `changed` keep every record the import
-- touched, so a past import can be looked through in full:
--   added    [{ styleNo, color, status, season, category, description }]
--   changed  [{ styleNo, color, status, season, category, description,
--               diffs: [{ key, from, to }] }]    -- values after the import

create table if not exists style_imports (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  imported_at timestamptz not null default now(),
  file_name text not null default '',
  total_count integer not null default 0,
  added_count integer not null default 0,
  changed_count integer not null default 0,
  unchanged_count integer not null default 0,
  added jsonb not null default '[]',
  changed jsonb not null default '[]'
);

create index if not exists style_imports_user_time on style_imports (user_id, imported_at desc);

alter table style_imports enable row level security;

drop policy if exists "style_imports: own rows only" on style_imports;
create policy "style_imports: own rows only" on style_imports
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── Photoshoots ─────────────────────────────────────────────────────────────
--
-- shoot_list: the Need to Shoot flag on a Style # + Color. shot_shoot_id is
-- set when a shoot with it is marked complete (and cleared if reopened).

create table if not exists shoot_list (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  style_no text not null,
  color text not null,
  added_at timestamptz not null default now(),
  shot_shoot_id text,
  shot_at timestamptz,
  primary key (user_id, style_no, color)
);

-- Why it needs pictures (added later; safe to run again).
alter table shoot_list add column if not exists reason text;  -- newStyle | newColor | recut | reshoot

-- How it gets its pictures: a photoshoot, or CG. null until it's decided.
alter table shoot_list add column if not exists method text;  -- photoshoot | cg
-- An older version had method as not null default 'shoot' ('shoot' / 'ai'): bring it in line.
alter table shoot_list alter column method drop not null;
alter table shoot_list alter column method drop default;
update shoot_list set method = null where method = 'shoot';
update shoot_list set method = 'cg' where method = 'ai';

create table if not exists photoshoots (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null default '',
  shoot_date date not null,
  model text not null default '',
  shoot_type text not null default 'studio',   -- studio | editorial
  notes text not null default '',
  status text not null default 'planned',      -- planned | complete
  completed_at timestamptz,
  styles jsonb not null default '[]',          -- [{ styleNo, color }]
  created_at timestamptz not null default now()
);

alter table shoot_list enable row level security;
alter table photoshoots enable row level security;

drop policy if exists "shoot_list: own rows only" on shoot_list;
create policy "shoot_list: own rows only" on shoot_list
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "photoshoots: own rows only" on photoshoots;
create policy "photoshoots: own rows only" on photoshoots
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Styles gained an IHD (in-house date), entered in the app — the ATS import
-- never sends it, so re-importing leaves it alone.
alter table styles add column if not exists ihd date;

-- Deleted styles (Styles → tick → Delete) stay as rows with deleted_at set,
-- so Style Master can refresh their N41 fields. Restore clears deleted_at.
alter table styles add column if not exists deleted_at timestamptz;

-- Notes on a Style # + Color, typed in the app. Like IHD, the import never
-- sends it, so re-importing leaves it alone.
alter table styles add column if not exists notes text not null default '';

-- From the ATS export (CSV): N41's available date as 'YYYY-MM' (the app
-- shows it as JUL26), the memo, and the received quantity.
alter table styles add column if not exists available_date text not null default '';
alter table styles add column if not exists memo text not null default '';
alter table styles add column if not exists received_qty numeric;
-- The Style Master's user2 column, shown in the app as "Show": '1', '2' or ''.
alter table styles add column if not exists show text not null default '';

-- From the production sheet (Styles → Import Production Sheet): the date the
-- TOP sample's comments came in ('YYYY-MM-DD', '' = no TOP yet) and its PO #.
-- Only that import writes them; the style CSV import leaves them alone.
alter table styles add column if not exists top_date text not null default '';
alter table styles add column if not exists top_po text not null default '';

-- A colour's sample status: TOP, SHOW, PP or FIRST ('' = none), picked on
-- Need to Shoot and in a photoshoot; the production sheet import sets TOP.
alter table styles add column if not exists sample_status text not null default '';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'styles_sample_status_check') then
    alter table styles add constraint styles_sample_status_check
      check (sample_status in ('', 'top', 'show', 'pp', 'first'));
  end if;
end $$;
update styles set sample_status = 'top' where top_date <> '' and sample_status = '';

-- From N41's ATS report (Import ATS): on hand, WIP, on order and available to
-- sell for each Style # + Color, and when that report was imported.
alter table styles add column if not exists n41_oh numeric;
alter table styles add column if not exists n41_wip numeric;
alter table styles add column if not exists n41_oo numeric;
alter table styles add column if not exists n41_ats numeric;
alter table styles add column if not exists ats_at timestamptz;

-- From N41's ATS report (Import ATS, total_inv_qty): the inventory qty.
alter table styles add column if not exists inv_qty numeric;

-- N41's record id for each Style # + Color (the Style Master's "id" column).
-- It stays the same when N41 changes a record's Style # or colour, so the
-- import matches on it first and can carry a rename across.
alter table styles add column if not exists n41_id bigint;
create index if not exists styles_n41_id_idx on styles (user_id, n41_id);

-- Rename a Style # + Color everywhere the app keeps it, in one go: the style
-- itself, Need to Shoot, photoshoots, banners, the Complete history and
-- sample photo links. If the new name already has a row (an earlier import
-- added it as a new style), the old one is folded into it: the new row keeps
-- its own values and takes the old one's IHD / notes / TOP only where it
-- has none, and the old row goes.
create or replace function rename_style(old_style text, old_color text, new_style text, new_color text)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  hit jsonb := jsonb_build_array(jsonb_build_object('styleNo', old_style, 'color', old_color));
begin
  if uid is null then raise exception 'Not signed in'; end if;
  if old_style = new_style and old_color = new_color then return; end if;

  if exists (select 1 from styles where user_id = uid and style_no = new_style and color = new_color) then
    update styles n set
      ihd = coalesce(n.ihd, o.ihd),
      notes = case when n.notes = '' then o.notes else n.notes end,
      top_date = case when n.top_date = '' then o.top_date else n.top_date end,
      top_po = case when n.top_po = '' then o.top_po else n.top_po end,
      sample_status = case when n.sample_status = '' then o.sample_status else n.sample_status end
    from styles o
    where n.user_id = uid and n.style_no = new_style and n.color = new_color
      and o.user_id = uid and o.style_no = old_style and o.color = old_color;
    delete from styles where user_id = uid and style_no = old_style and color = old_color;
  else
    update styles set style_no = new_style, color = new_color
    where user_id = uid and style_no = old_style and color = old_color;
  end if;

  if exists (select 1 from shoot_list where user_id = uid and style_no = new_style and color = new_color) then
    delete from shoot_list where user_id = uid and style_no = old_style and color = old_color;
  else
    update shoot_list set style_no = new_style, color = new_color
    where user_id = uid and style_no = old_style and color = old_color;
  end if;

  if exists (select 1 from sample_photo_links where user_id = uid and style_no = new_style and color = new_color) then
    delete from sample_photo_links where user_id = uid and style_no = old_style and color = old_color;
  else
    update sample_photo_links set style_no = new_style, color = new_color
    where user_id = uid and style_no = old_style and color = old_color;
  end if;

  update style_completions set style_no = new_style, color = new_color
  where user_id = uid and style_no = old_style and color = old_color;

  -- [{ styleNo, color, … }] lists: the matching entries renamed, order and other keys kept.
  update photoshoots set styles = (
    select jsonb_agg(case when e->>'styleNo' = old_style and e->>'color' = old_color
      then e || jsonb_build_object('styleNo', new_style, 'color', new_color) else e end order by i)
    from jsonb_array_elements(styles) with ordinality as t(e, i))
  where user_id = uid and styles @> hit;

  update banners set styles = (
    select jsonb_agg(case when e->>'styleNo' = old_style and e->>'color' = old_color
      then e || jsonb_build_object('styleNo', new_style, 'color', new_color) else e end order by i)
    from jsonb_array_elements(styles) with ordinality as t(e, i))
  where user_id = uid and styles @> hit;
end;
$$;

grant execute on function rename_style(text, text, text, text) to authenticated;

-- ── Magento groups (Magento tab → Import groups) ────────────────────────────
--
-- Which Simple items belong to each Grouped product, exactly as Magento has
-- them — read from a Magento product export (its associated_skus column),
-- since Magento's API leaves disabled items out of a group. One row per
-- Grouped product; an import replaces them all. Nothing else is stored.

create table if not exists magento_groups (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  group_sku text not null,
  child_skus jsonb not null default '[]',     -- in the group's order
  imported_at timestamptz not null default now(),
  primary key (user_id, group_sku)
);

alter table magento_groups enable row level security;

drop policy if exists "magento_groups: own rows only" on magento_groups;
create policy "magento_groups: own rows only" on magento_groups
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── N41 sales orders (Magento → Orders → Import N41 Sales Orders) ───────────
-- Each web order on N41's Sales Orders report, to compare with Magento. Run this
-- once in the SQL Editor.
create table if not exists n41_orders (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  order_no text not null,                     -- digits of Cust. PO #, no leading zeros
  po_no text not null default '',             -- as on the report: Web:00000061
  customer text not null default '',
  status text not null default '',            -- Closed only if every row is Closed
  imported_at timestamptz not null default now(),
  primary key (user_id, order_no)
);

alter table n41_orders add column if not exists so_no text not null default '';  -- comma-separated when an order has several

alter table n41_orders enable row level security;

drop policy if exists "n41_orders: own rows only" on n41_orders;
create policy "n41_orders: own rows only" on n41_orders
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── Table views (header menu → Table view) ──────────────────────────────────
--
-- One row per user per table: which columns show, and in what order, so a
-- view follows the login from computer to computer. `table_id` is the
-- table's id in index.html, e.g. 'mgProductsTable'.

create table if not exists table_views (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  table_id text not null,
  col_order jsonb not null default '[]',      -- every column key, in order
  hidden jsonb not null default '[]',         -- the keys not shown
  updated_at timestamptz not null default now(),
  primary key (user_id, table_id)
);

alter table table_views enable row level security;

drop policy if exists "table_views: own rows only" on table_views;
create policy "table_views: own rows only" on table_views
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── PO lines (POs page → menu → Import Cost Sheet) ──────────────────────────
--
-- One row per style line of the cost sheet's month tabs ("11.2026"):
-- Style # as written (T6941-RE4), its base Style # (T6941), the recut
-- number, P.O#, dept (S new, SR recut) and Store In. Company (C) lines
-- aren't kept. Each import replaces every row.

create table if not exists po_lines (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  month text not null,                        -- 2026-11, from the tab name
  row_no int not null,                        -- the sheet's row number
  po_style text not null default '',
  style_no text not null default '',
  recut int not null default 0,               -- 0 = new; RE alone = 1
  po_no text not null default '',
  dept text not null default '',
  store_in date,
  primary key (user_id, month, row_no)
);

alter table po_lines enable row level security;

drop policy if exists "po_lines: own rows only" on po_lines;
create policy "po_lines: own rows only" on po_lines
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Archived PO months (POs → month list → archive): still listed, but their
-- Store Ins no longer set IHDs. Separate from po_lines, which every import
-- replaces, so an archive survives re-reading the sheet.
create table if not exists po_month_archive (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  month text not null,                        -- 2026-07
  archived_at timestamptz not null default now(),
  primary key (user_id, month)
);

alter table po_month_archive enable row level security;

drop policy if exists "po_month_archive: own rows only" on po_month_archive;
create policy "po_month_archive: own rows only" on po_month_archive
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- style_completions: the Complete history — one row each time a style got its
-- pictures. method "photoshoot" when a shoot with it is marked complete
-- (reopening the shoot removes them), "cg" when marked complete by hand
-- (Photoshop or AI). Reshoots add rows, so earlier ones stay as history.
create table if not exists style_completions (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  style_no text not null,
  color text not null,
  method text not null,                       -- photoshoot | cg
  shoot_id text,                              -- the photoshoot, for method photoshoot
  reason text,                                -- newStyle | newColor | recut | reshoot
  completed_at timestamptz not null default now()
);

alter table style_completions enable row level security;

drop policy if exists "style_completions: own rows only" on style_completions;
create policy "style_completions: own rows only" on style_completions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Persist CG generation and record confirmation and its history together.
alter table public.shoot_list add column if not exists generated_at timestamptz;

create or replace function public.confirm_generated_cg(
  target_style text,
  target_color text,
  expected_generated_at timestamptz,
  completion_id text,
  completion_reason text,
  completion_time timestamptz
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  workspace_owner uuid;
begin
  update public.shoot_list
  set shot_shoot_id = 'cg', shot_at = completion_time
  where style_no = target_style and color = target_color
    and method = 'cg' and shot_shoot_id is null and generated_at = expected_generated_at
  returning user_id into workspace_owner;

  if not found then
    raise exception 'This item is no longer awaiting CG confirmation. Refresh Need to Shoot.';
  end if;

  insert into public.style_completions (id, user_id, style_no, color, method, reason, completed_at)
  values (completion_id, workspace_owner, target_style, target_color, 'cg', completion_reason, completion_time);
end;
$$;

revoke all on function public.confirm_generated_cg(text, text, timestamptz, text, text, timestamptz) from public;
grant execute on function public.confirm_generated_cg(text, text, timestamptz, text, text, timestamptz) to authenticated;

-- ── PO colours (POs page → menu → Import N41 PO Report) ────────────────────
--
-- The cost sheet has no colours; N41's PO report does. One row per P.O# +
-- Style (as N41 writes it) + Color. An import replaces the POs on that
-- report and keeps every other PO, since a report covers a date range.
create table if not exists po_colors (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  po_no text not null,
  style text not null default '',
  color text not null default '',
  imported_at timestamptz not null default now(),
  primary key (user_id, po_no, style, color)
);

alter table po_colors enable row level security;

drop policy if exists "po_colors: own rows only" on po_colors;
create policy "po_colors: own rows only" on po_colors
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── Sample photo links (js/sample-photos.js) ─────────────────────────────────
-- Which photo in the linked sample photo folder stands in for a style +
-- colour, picked by hand. path is relative to that folder, "/"-separated.
create table if not exists sample_photo_links (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  style_no text not null,
  color text not null default '',
  path text not null,
  linked_at timestamptz not null default now(),
  primary key (user_id, style_no, color)
);

alter table sample_photo_links enable row level security;

drop policy if exists "sample_photo_links: own rows only" on sample_photo_links;
create policy "sample_photo_links: own rows only" on sample_photo_links
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── N41 PO lines (POs → menu → Import N41 POs) ──────────────────────────────
--
-- One row per PO # + Style + Color from N41's "P.O Detail by Vendor" export,
-- with the PO date and ETA. An import replaces the POs in the file and keeps
-- the rest. A style + colour on a PO takes its IHD from the ETAs (worked out
-- in the app). Replaces the cost sheet's po_lines and N41 report's po_colors,
-- which the app no longer reads.

create table if not exists n41_po_lines (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  po_no text not null,
  style_no text not null,
  color text not null default '',
  po_date date,
  eta date,
  status text not null default '',  -- Open / Closed (received), from N41's PO export
  imported_at timestamptz not null default now(),
  primary key (user_id, po_no, style_no, color)
);
alter table n41_po_lines add column if not exists status text not null default '';
-- When a Closed PO was received (first_rcv_date) — its ETA if N41's was never updated from 1/1.
alter table n41_po_lines add column if not exists received_date date;

-- POs deleted on the POs page (a PO # + Style #). Kept apart from n41_po_lines
-- so importing N41's export again doesn't bring them back.
create table if not exists n41_po_deleted (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  po_no text not null,
  style_no text not null,
  deleted_at timestamptz not null default now(),
  primary key (user_id, po_no, style_no)
);

alter table n41_po_deleted enable row level security;

drop policy if exists "n41_po_deleted: own rows only" on n41_po_deleted;
create policy "n41_po_deleted: own rows only" on n41_po_deleted
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

alter table n41_po_lines enable row level security;

drop policy if exists "n41_po_lines: own rows only" on n41_po_lines;
create policy "n41_po_lines: own rows only" on n41_po_lines
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- PO detail page (js/po-detail.js): fit comments per PO # + Style # and
-- round (PP 1, PP 2 … TOP 1 …), with pictures in the private fit-photos
-- bucket; and a PP sample checkbox per colour on the PO.
create table if not exists po_fit_comments (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  po_no text not null,
  style_no text not null,
  round_type text not null check (round_type in ('pp', 'top')),
  round_no int not null check (round_no > 0),
  comment text not null default '',
  images jsonb not null default '[]'::jsonb,
  comment_date date,
  updated_at timestamptz not null default now(),
  primary key (user_id, po_no, style_no, round_type, round_no)
);
alter table po_fit_comments enable row level security;
drop policy if exists "po_fit_comments: own rows only" on po_fit_comments;
create policy "po_fit_comments: own rows only" on po_fit_comments
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists po_color_samples (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  po_no text not null,
  style_no text not null,
  color text not null,
  pp_sample boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, po_no, style_no, color)
);
alter table po_color_samples enable row level security;
drop policy if exists "po_color_samples: own rows only" on po_color_samples;
create policy "po_color_samples: own rows only" on po_color_samples
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

insert into storage.buckets (id, name, public)
values ('fit-photos', 'fit-photos', false)
on conflict (id) do nothing;
drop policy if exists "fit-photos: upload own" on storage.objects;
create policy "fit-photos: upload own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'fit-photos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "fit-photos: read own" on storage.objects;
create policy "fit-photos: read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'fit-photos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "fit-photos: delete own" on storage.objects;
create policy "fit-photos: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'fit-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ── Holidays (Home → menu → Add Holiday) ────────────────────────────────────
--
-- A named run of days marked on the Home calendar. Not a task: there's
-- nothing to finish, it just labels the days. Click one on the calendar to
-- edit or delete it.

create table if not exists holidays (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  start_date date not null,
  end_date date not null,
  created_at timestamptz not null default now(),
  constraint holidays_dates_in_order check (end_date >= start_date)
);

alter table holidays enable row level security;

drop policy if exists "holidays: own rows only" on holidays;
create policy "holidays: own rows only" on holidays
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── E-Mail settings (Marketing → E-Mail) ────────────────────────────────────
--
-- The links and products you set on each email template (the templates
-- themselves are files in email-templates/). One row per template.

create table if not exists email_settings (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  template_id text not null,
  links jsonb not null default '{}'::jsonb,
  products jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, template_id)
);

-- Swapped pictures (a new hero …): image key → URL (uploads go in the banners bucket).
alter table email_settings add column if not exists images jsonb not null default '{}'::jsonb;

-- The template's HTML as edited in the HTML window ('' = use the file's).
alter table email_settings add column if not exists html text not null default '';

-- Templates are edited here: a new name ('' = the file's), and copies (Save
-- copy) — rows "copy-…" with their full HTML and the folder their relative
-- images come from.
alter table email_settings add column if not exists name text not null default '';
alter table email_settings add column if not exists folder text not null default '';
alter table email_settings add column if not exists created_at timestamptz not null default now();

alter table email_settings enable row level security;

drop policy if exists "email_settings: own rows only" on email_settings;
create policy "email_settings: own rows only" on email_settings
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());


-- ════════════════════════════════════════════════════════════════════════
-- Team workspace (supabase/migrations/20261117150000_team_workspace.sql).
-- Runs after everything above: it replaces each "own rows only" policy with
-- a shared team one.
-- ════════════════════════════════════════════════════════════════════════

-- Shared team data.
--
-- Every table's user_id now names the team's workspace rather than the person
-- who wrote the row: it defaults to current_workspace(), and each table's
-- policy lets in everyone in that workspace. The workspace's id is the first
-- account's own id, so the rows already there stay exactly where they are.
--
-- Only people listed in team_members see anything: a signed-in account that
-- isn't on the team gets a null workspace, so no rows and no writes. To add
-- someone, create their account in Supabase (Authentication → Users), then:
--   insert into team_members (user_id, workspace_id)
--   select u.id, m.workspace_id from auth.users u, team_members m
--   where u.email = '<their email>' and m.role = 'owner';
--
-- role is there for the permissions to come; for now everyone can do everything.
-- table_views (each person's column layouts) stays personal.

create table if not exists team_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  workspace_id uuid not null,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now()
);

create index if not exists team_members_workspace_idx on team_members (workspace_id);

-- The team's first account owns the workspace (its id is the workspace's id).
insert into team_members (user_id, workspace_id, role)
select id, id, 'owner' from auth.users
order by created_at
limit 1
on conflict (user_id) do nothing;

/** The signed-in person's workspace; null when they aren't on a team. */
create or replace function public.current_workspace()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select workspace_id from public.team_members where user_id = auth.uid()
$$;

revoke all on function public.current_workspace() from public;
grant execute on function public.current_workspace() to authenticated;

alter table team_members enable row level security;
drop policy if exists "team_members: same workspace" on team_members;
create policy "team_members: same workspace" on team_members
  for select to authenticated
  using (workspace_id = (select public.current_workspace()));

-- Every shared table: the workspace's rows, for everyone on it.
do $$
declare
  t text;
begin
  foreach t in array array[
    'banners', 'campaigns', 'completed_tasks', 'email_settings', 'holidays',
    'magento_groups', 'n41_orders', 'n41_po_deleted', 'n41_po_lines',
    'photoshoots', 'po_color_samples', 'po_colors', 'po_fit_comments',
    'po_lines', 'po_month_archive', 'sample_photo_links', 'shoot_list',
    'style_completions', 'style_imports', 'styles', 'task_links', 'trade_shows'
  ] loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;
    execute format('alter table public.%I alter column user_id set default public.current_workspace()', t);
    execute format('drop policy if exists %I on public.%I', t || ': own rows only', t);
    execute format('drop policy if exists %I on public.%I', t || ': team rows', t);
    execute format(
      'create policy %I on public.%I for all to authenticated '
      'using (user_id = (select public.current_workspace())) '
      'with check (user_id = (select public.current_workspace()))',
      t || ': team rows', t);
  end loop;
end $$;

-- Storage: files live under the workspace's folder (the owner's id, as before).
drop policy if exists "banners: upload own" on storage.objects;
drop policy if exists "banners: update own" on storage.objects;
drop policy if exists "banners: delete own" on storage.objects;
drop policy if exists "banners: read own" on storage.objects;
drop policy if exists "fit-photos: upload own" on storage.objects;
drop policy if exists "fit-photos: read own" on storage.objects;
drop policy if exists "fit-photos: delete own" on storage.objects;

drop policy if exists "banners: team upload" on storage.objects;
create policy "banners: team upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'banners' and (storage.foldername(name))[1] = (select public.current_workspace())::text);
drop policy if exists "banners: team update" on storage.objects;
create policy "banners: team update" on storage.objects
  for update to authenticated
  using (bucket_id = 'banners' and (storage.foldername(name))[1] = (select public.current_workspace())::text);
drop policy if exists "banners: team delete" on storage.objects;
create policy "banners: team delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'banners' and (storage.foldername(name))[1] = (select public.current_workspace())::text);
drop policy if exists "banners: team read" on storage.objects;
create policy "banners: team read" on storage.objects
  for select to authenticated
  using (bucket_id = 'banners' and (storage.foldername(name))[1] = (select public.current_workspace())::text);

drop policy if exists "fit-photos: team upload" on storage.objects;
create policy "fit-photos: team upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'fit-photos' and (storage.foldername(name))[1] = (select public.current_workspace())::text);
drop policy if exists "fit-photos: team read" on storage.objects;
create policy "fit-photos: team read" on storage.objects
  for select to authenticated
  using (bucket_id = 'fit-photos' and (storage.foldername(name))[1] = (select public.current_workspace())::text);
drop policy if exists "fit-photos: team delete" on storage.objects;
create policy "fit-photos: team delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'fit-photos' and (storage.foldername(name))[1] = (select public.current_workspace())::text);

-- People: a name for each account, seen by their team (chat, and later
-- assignments). A new account gets one from its email.
create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  email text not null default '',
  avatar_color text not null default '',
  updated_at timestamptz not null default now()
);

alter table profiles enable row level security;
drop policy if exists "profiles: team reads" on profiles;
create policy "profiles: team reads" on profiles
  for select to authenticated
  using (exists (
    select 1 from public.team_members m
    where m.user_id = profiles.id and m.workspace_id = (select public.current_workspace())
  ));
drop policy if exists "profiles: own edits" on profiles;
create policy "profiles: own edits" on profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

create or replace function public.profile_name_from_email(email text)
returns text
language sql
immutable
as $$
  select initcap(replace(replace(split_part(coalesce(email, ''), '@', 1), '.', ' '), '_', ' '))
$$;

create or replace function public.handle_new_user_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), public.profile_name_from_email(new.email))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert on auth.users
  for each row execute function public.handle_new_user_profile();

insert into profiles (id, email, display_name)
select id, coalesce(email, ''), coalesce(nullif(raw_user_meta_data->>'full_name', ''), public.profile_name_from_email(email))
from auth.users
on conflict (id) do nothing;


-- ════════════════════════════════════════════════════════════════════════
-- Messages (supabase/migrations/20261117150100_chat.sql).
-- ════════════════════════════════════════════════════════════════════════

-- Messages: direct messages and group chats between people on the team
-- (js/chat.js). Only a chat's members see it or its messages. Chats are
-- started, joined, renamed and marked read through the functions below, so
-- the tables themselves only take new messages and leaving a group.

create table if not exists chat_conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default public.current_workspace(),
  kind text not null check (kind in ('dm', 'group')),
  title text not null default '',
  -- Two people's ids, sorted: one direct message per pair.
  dm_key text unique,
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);

create table if not exists chat_members (
  conversation_id uuid not null references chat_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  joined_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create index if not exists chat_members_user_idx on chat_members (user_id);

create table if not exists chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references chat_conversations(id) on delete cascade,
  sender_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  body text not null default '',
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz,
  check (deleted_at is not null or char_length(body) between 1 and 8000)
);

create index if not exists chat_messages_conversation_idx on chat_messages (conversation_id, created_at desc);

/** Whether the signed-in person is in this chat (for the policies, without them looking at themselves). */
create or replace function public.is_chat_member(conv uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.chat_members where conversation_id = conv and user_id = auth.uid())
$$;

revoke all on function public.is_chat_member(uuid) from public;
grant execute on function public.is_chat_member(uuid) to authenticated;

alter table chat_conversations enable row level security;
alter table chat_members enable row level security;
alter table chat_messages enable row level security;

drop policy if exists "chat_conversations: members read" on chat_conversations;
create policy "chat_conversations: members read" on chat_conversations
  for select to authenticated
  using (public.is_chat_member(id));

drop policy if exists "chat_members: members read" on chat_members;
create policy "chat_members: members read" on chat_members
  for select to authenticated
  using (public.is_chat_member(conversation_id));

drop policy if exists "chat_members: leave a group" on chat_members;
create policy "chat_members: leave a group" on chat_members
  for delete to authenticated
  using (
    user_id = auth.uid()
    and exists (select 1 from public.chat_conversations c where c.id = conversation_id and c.kind = 'group')
  );

drop policy if exists "chat_messages: members read" on chat_messages;
create policy "chat_messages: members read" on chat_messages
  for select to authenticated
  using (public.is_chat_member(conversation_id));

drop policy if exists "chat_messages: members send" on chat_messages;
create policy "chat_messages: members send" on chat_messages
  for insert to authenticated
  with check (sender_id = auth.uid() and deleted_at is null and edited_at is null and public.is_chat_member(conversation_id));

-- A new message moves its chat up the list, and counts as read by whoever sent it.
create or replace function public.chat_after_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.chat_conversations set last_message_at = new.created_at where id = new.conversation_id;
  update public.chat_members set last_read_at = greatest(last_read_at, new.created_at)
    where conversation_id = new.conversation_id and user_id = new.sender_id;
  return new;
end;
$$;

drop trigger if exists chat_messages_after_insert on chat_messages;
create trigger chat_messages_after_insert
  after insert on chat_messages
  for each row execute function public.chat_after_message();

/** Everyone given must be on the caller's team. */
create or replace function public.chat_require_team(ids uuid[])
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  ws uuid := public.current_workspace();
begin
  if ws is null then
    raise exception 'You''re not on a team yet.';
  end if;
  if exists (
    select 1 from unnest(ids) as x(id)
    where not exists (select 1 from public.team_members m where m.user_id = x.id and m.workspace_id = ws)
  ) then
    raise exception 'Everyone in a chat has to be on the team.';
  end if;
  return ws;
end;
$$;

/** The direct message with someone, started if there isn't one yet. */
create or replace function public.chat_start_dm(other uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  ws uuid;
  key text;
  conv uuid;
begin
  if other is null or other = me then
    raise exception 'Pick someone else to message.';
  end if;
  ws := public.chat_require_team(array[other]);
  key := least(me::text, other::text) || ':' || greatest(me::text, other::text);
  insert into public.chat_conversations (workspace_id, kind, dm_key, created_by)
  values (ws, 'dm', key, me)
  on conflict (dm_key) do nothing;
  select id into conv from public.chat_conversations where dm_key = key;
  insert into public.chat_members (conversation_id, user_id)
  values (conv, me), (conv, other)
  on conflict do nothing;
  return conv;
end;
$$;

/** A new group chat with these people (and the caller). */
create or replace function public.chat_create_group(group_title text, member_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  ws uuid;
  conv uuid;
begin
  ws := public.chat_require_team(coalesce(member_ids, '{}'));
  insert into public.chat_conversations (workspace_id, kind, title, created_by)
  values (ws, 'group', left(trim(coalesce(group_title, '')), 120), me)
  returning id into conv;
  insert into public.chat_members (conversation_id, user_id)
  select conv, x from unnest(array_append(coalesce(member_ids, '{}'), me)) as t(x)
  on conflict do nothing;
  return conv;
end;
$$;

/** Add people to a group the caller is in. */
create or replace function public.chat_add_members(conv uuid, member_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_chat_member(conv) then
    raise exception 'You''re not in that chat.';
  end if;
  if not exists (select 1 from public.chat_conversations where id = conv and kind = 'group') then
    raise exception 'People can only be added to a group chat.';
  end if;
  perform public.chat_require_team(coalesce(member_ids, '{}'));
  insert into public.chat_members (conversation_id, user_id)
  select conv, x from unnest(member_ids) as t(x)
  on conflict do nothing;
end;
$$;

/** Rename a group the caller is in. */
create or replace function public.chat_rename(conv uuid, new_title text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_chat_member(conv) then
    raise exception 'You''re not in that chat.';
  end if;
  update public.chat_conversations set title = left(trim(coalesce(new_title, '')), 120)
  where id = conv and kind = 'group';
end;
$$;

/** Everything in the chat up to now has been seen. */
create or replace function public.chat_mark_read(conv uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.chat_members set last_read_at = greatest(last_read_at, now())
  where conversation_id = conv and user_id = auth.uid()
$$;

/** Change the text of one of your own messages. */
create or replace function public.chat_edit_message(message uuid, new_body text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if char_length(trim(coalesce(new_body, ''))) not between 1 and 8000 then
    raise exception 'A message needs some text.';
  end if;
  update public.chat_messages set body = new_body, edited_at = now()
  where id = message and sender_id = auth.uid() and deleted_at is null;
end;
$$;

/** Take back one of your own messages (it shows as deleted). */
create or replace function public.chat_delete_message(message uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.chat_messages set body = '', deleted_at = now()
  where id = message and sender_id = auth.uid() and deleted_at is null
$$;

/** The caller's chats, newest first: members, last message, unread count. */
create or replace function public.chat_inbox()
returns table (
  id uuid,
  kind text,
  title text,
  last_message_at timestamptz,
  last_read_at timestamptz,
  member_ids uuid[],
  last_body text,
  last_sender_id uuid,
  last_deleted boolean,
  unread_count int
)
language sql
stable
security definer
set search_path = public
as $$
  select
    c.id, c.kind, c.title, c.last_message_at, me.last_read_at,
    (select array_agg(m.user_id order by m.joined_at) from public.chat_members m where m.conversation_id = c.id),
    lm.body, lm.sender_id, lm.deleted_at is not null,
    (select count(*)::int from public.chat_messages x
      where x.conversation_id = c.id and x.created_at > me.last_read_at and x.sender_id <> auth.uid() and x.deleted_at is null)
  from public.chat_members me
  join public.chat_conversations c on c.id = me.conversation_id
  left join lateral (
    select body, sender_id, deleted_at from public.chat_messages
    where conversation_id = c.id order by created_at desc limit 1
  ) lm on true
  where me.user_id = auth.uid()
  order by c.last_message_at desc
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'chat_require_team(uuid[])', 'chat_start_dm(uuid)', 'chat_create_group(text, uuid[])',
    'chat_add_members(uuid, uuid[])', 'chat_rename(uuid, text)', 'chat_mark_read(uuid)',
    'chat_edit_message(uuid, text)', 'chat_delete_message(uuid)', 'chat_inbox()'
  ] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Live: new messages, edits, and chats someone adds you to.
do $$
declare
  t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['chat_messages', 'chat_members', 'chat_conversations'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Activity log: every add, change and removal in the team's data, with who
-- made it and when (Activity page, and each style's History in its pane).
--
-- Filled by triggers on the shared tables, never by the app itself, so every
-- page's edits land here without any of them having to remember to. Nobody
-- can write to it or change it from the app; the team can only read their
-- workspace's entries.
--
-- An entry:
--   action   insert | update | delete
--   changes  update: { column: { from, to } } — only the columns that changed
--              (a list column: { added: [...], removed: [...] }, or
--               { reordered: true }; very long text: { edited: true })
--            insert / delete: the row as it was (minus bookkeeping columns)
--   label    a readable name for the row ("P7903ST CREAM/BLACK", a campaign's
--            name), style_no / color for a style's history
--
-- Left out on purpose: bookkeeping columns (updated_at, imported_at…) and the
-- N41 stock numbers that refresh on every N41 import (n41_oh, n41_wip,
-- n41_oo, n41_ats, inv_qty); tables that are straight copies of an import
-- (n41_po_lines, n41_orders, po_lines, po_colors, magento_groups — the
-- imports keep their own record), chat, and each person's column layouts.
--
-- To add a new table: create trigger <table>_activity after insert or update
-- or delete on <table> for each row execute function log_activity('<key col>', ...);

create table if not exists activity_log (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  actor_id uuid,
  at timestamptz not null default now(),
  table_name text not null,
  action text not null check (action in ('insert', 'update', 'delete')),
  row_key text not null,
  label text,
  style_no text,
  color text,
  changes jsonb not null default '{}'::jsonb
);

create index if not exists activity_log_feed_idx on activity_log (workspace_id, at desc, id desc);
create index if not exists activity_log_style_idx on activity_log (workspace_id, style_no, at desc) where style_no is not null;

alter table activity_log enable row level security;
drop policy if exists "activity_log: team reads" on activity_log;
create policy "activity_log: team reads" on activity_log
  for select using (workspace_id = (select public.current_workspace()));
revoke insert, update, delete on activity_log from anon, authenticated;
grant select on activity_log to authenticated;

/** The trigger: its arguments are the row's key columns. */
create or replace function public.log_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  skip text[] := array['user_id', 'updated_at', 'created_at', 'imported_at', 'ats_at',
    'n41_oh', 'n41_wip', 'n41_oo', 'n41_ats', 'inv_qty', 'n41_id', 'linked_at', 'added_at'];
  diff jsonb := '{}'::jsonb;
  k text;
  ov jsonb;
  nv jsonb;
  added jsonb;
  removed jsonb;
  ws uuid := (r->>'user_id')::uuid;
  rk text;
begin
  if ws is null then return null; end if;

  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      continue when k = any(skip);
      ov := o->k;
      nv := n->k;
      continue when ov is not distinct from nv;
      if jsonb_typeof(ov) = 'array' and jsonb_typeof(nv) = 'array' then
        select coalesce(jsonb_agg(e), '[]'::jsonb) into added
          from jsonb_array_elements(nv) e
          where not exists (select 1 from jsonb_array_elements(ov) x where x = e);
        select coalesce(jsonb_agg(e), '[]'::jsonb) into removed
          from jsonb_array_elements(ov) e
          where not exists (select 1 from jsonb_array_elements(nv) x where x = e);
        diff := diff || jsonb_build_object(k,
          case when added = '[]'::jsonb and removed = '[]'::jsonb
            then jsonb_build_object('reordered', true)
            else jsonb_build_object('added', added, 'removed', removed) end);
      elsif length(coalesce(ov::text, '')) > 1000 or length(coalesce(nv::text, '')) > 1000 then
        diff := diff || jsonb_build_object(k, jsonb_build_object('edited', true));
      else
        diff := diff || jsonb_build_object(k, jsonb_build_object('from', ov, 'to', nv));
      end if;
    end loop;
    -- Nothing that counts changed (an import re-saving the same values).
    if diff = '{}'::jsonb then return null; end if;
  else
    select coalesce(jsonb_object_agg(key,
             case when length(value::text) > 1000 then '"(long)"'::jsonb else value end), '{}'::jsonb)
      into diff
      from jsonb_each(r)
      where not (key = any(skip)) and value <> 'null'::jsonb;
  end if;

  select string_agg(coalesce(r->>c, ''), ' · ') into rk from unnest(tg_argv) c;

  insert into activity_log (workspace_id, actor_id, table_name, action, row_key, label, style_no, color, changes)
  values (
    ws,
    auth.uid(),
    tg_table_name,
    lower(tg_op),
    coalesce(rk, ''),
    coalesce(
      nullif(concat_ws(' ', r->>'po_no', coalesce(r->>'style_no', r->>'style'), r->>'color'), ''),
      r->>'name', r->>'show', r->>'month', r->>'task_id', r->>'template_id', r->>'id'),
    r->>'style_no',
    r->>'color',
    diff
  );
  return null;
end;
$$;

revoke all on function public.log_activity() from public;

do $$
declare
  t record;
begin
  for t in select * from (values
    ('styles', 'style_no, color'),
    ('shoot_list', 'style_no, color'),
    ('style_completions', 'id'),
    ('sample_photo_links', 'style_no, color'),
    ('photoshoots', 'id'),
    ('po_fit_comments', 'po_no, style_no, round_type, round_no'),
    ('po_color_samples', 'po_no, style_no, color'),
    ('po_month_archive', 'month'),
    ('campaigns', 'id'),
    ('trade_shows', 'id'),
    ('banners', 'id'),
    ('holidays', 'id'),
    ('email_settings', 'template_id'),
    ('completed_tasks', 'task_id')
  ) as v(tbl, keys) loop
    execute format('drop trigger if exists %I on %I', t.tbl || '_activity', t.tbl);
    execute format(
      'create trigger %I after insert or update or delete on %I for each row execute function public.log_activity(%s)',
      t.tbl || '_activity', t.tbl,
      (select string_agg(quote_literal(trim(c)), ', ') from unnest(string_to_array(t.keys, ',')) c));
  end loop;
end $$;

/** Who and which areas have entries — the Activity page's filters list only these. */
create or replace function public.activity_facets()
returns table (table_name text, actor_id uuid, entries bigint)
language sql
stable
set search_path = public
as $$
  select table_name, actor_id, count(*)
  from activity_log
  where workspace_id = (select public.current_workspace())
  group by table_name, actor_id;
$$;

revoke all on function public.activity_facets() from public;
grant execute on function public.activity_facets() to authenticated;

-- Which samples a colour has, so its sample status (the one taken to the
-- photoshoot: TOP / SHOW / PP) can only be one that exists.
--
--   pp_samples   how many PP samples are in: 0–3 (PP1, PP2, PP3 — ticked in
--                order, so it's a count)
--   top_sample   the TOP sample is in
--   show         (already there) the Style Master's user2 — show samples
--
-- Ticked in the style pane and on a PO's detail page. The production sheet
-- import (TOP comments in) ticks TOP too.
--
-- The earlier per-PO PP tick (po_color_samples) is no longer used; it had no
-- ticks. Colours already set to TOP or PP get that sample ticked, so their
-- status stays valid. (Not logged as activity: it's the setup, not an edit.)

alter table styles
  add column if not exists pp_samples smallint not null default 0 check (pp_samples between 0 and 3),
  add column if not exists top_sample boolean not null default false;

alter table styles disable trigger styles_activity;

update styles set top_sample = true
where not top_sample and (sample_status = 'top' or coalesce(top_date::text, '') <> '');

update styles set pp_samples = 1
where pp_samples = 0 and sample_status = 'pp';

alter table styles enable trigger styles_activity;

-- N41 sales orders: every line of N41's Sales Orders export (the .csv with
-- division, orderdate, … orderno, sod_id …), for the N41 Orders page and its
-- SO detail page — plus the team's comments on each SO.
--
-- Import N41 Sales Orders saves the lines here (one row per sod_id — N41's
-- order line id) and, as before, each web order's status in n41_orders for
-- Magento → Orders. An export covers a date range, so an import adds and
-- updates lines and never clears others.

create table if not exists n41_so_lines (
  user_id uuid not null default public.current_workspace(),
  sod_id bigint not null,
  order_no text not null,
  line integer,
  status text not null default '',
  order_type text not null default '',
  order_date date,
  ship_date date,
  cancel_date date,
  line_cancel_date date,
  customer text not null default '',
  store text not null default '',
  cust_name text not null default '',
  customer_type text not null default '',
  contact text not null default '',
  email text not null default '',
  phone text not null default '',
  address text not null default '',
  city text not null default '',
  state text not null default '',
  zip text not null default '',
  customer_po text not null default '',
  terms text not null default '',
  payment_code text not null default '',
  ship_via text not null default '',
  price_level text not null default '',
  style_no text not null default '',
  color text not null default '',
  description text not null default '',
  category text not null default '',
  season text not null default '',
  size_cat text not null default '',
  -- [{ size, qty, open }] for each size with a name: ordered and still open.
  sizes jsonb not null default '[]'::jsonb,
  total_units numeric not null default 0,
  price numeric not null default 0,
  ext_price numeric not null default 0,
  ship_qty numeric not null default 0,
  inv_qty numeric not null default 0,
  inv_amt numeric not null default 0,
  cancel_qty numeric not null default 0,
  cancel_amt numeric not null default 0,
  open_qty numeric not null default 0,
  open_amt numeric not null default 0,
  memo text not null default '',
  imported_at timestamptz not null default now(),
  primary key (user_id, sod_id)
);

create index if not exists n41_so_lines_order_idx on n41_so_lines (user_id, order_no);
create index if not exists n41_so_lines_customer_idx on n41_so_lines (user_id, customer);

alter table n41_so_lines enable row level security;
drop policy if exists "n41_so_lines: team rows" on n41_so_lines;
create policy "n41_so_lines: team rows" on n41_so_lines
  for all using (user_id = (select public.current_workspace()))
  with check (user_id = (select public.current_workspace()));

-- Comments on an SO, by whoever wrote them (the SO page's right-hand panel).
create table if not exists n41_so_comments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default public.current_workspace(),
  order_no text not null,
  author_id uuid not null default auth.uid(),
  body text not null check (length(trim(body)) > 0),
  created_at timestamptz not null default now(),
  edited_at timestamptz
);

create index if not exists n41_so_comments_order_idx on n41_so_comments (user_id, order_no, created_at);

alter table n41_so_comments enable row level security;
drop policy if exists "n41_so_comments: team reads" on n41_so_comments;
create policy "n41_so_comments: team reads" on n41_so_comments
  for select using (user_id = (select public.current_workspace()));
drop policy if exists "n41_so_comments: team writes" on n41_so_comments;
create policy "n41_so_comments: team writes" on n41_so_comments
  for insert with check (user_id = (select public.current_workspace()) and author_id = auth.uid());
-- Only the author edits or deletes their own.
drop policy if exists "n41_so_comments: author edits" on n41_so_comments;
create policy "n41_so_comments: author edits" on n41_so_comments
  for update using (user_id = (select public.current_workspace()) and author_id = auth.uid())
  with check (user_id = (select public.current_workspace()) and author_id = auth.uid());
drop policy if exists "n41_so_comments: author deletes" on n41_so_comments;
create policy "n41_so_comments: author deletes" on n41_so_comments
  for delete using (user_id = (select public.current_workspace()) and author_id = auth.uid());

-- Comments show up live for everyone on the SO.
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'n41_so_comments') then
    alter publication supabase_realtime add table n41_so_comments;
  end if;
end $$;

-- The activity log (lines are an import copy, so only comments are logged).
drop trigger if exists n41_so_comments_activity on n41_so_comments;
create trigger n41_so_comments_activity after insert or update or delete on n41_so_comments
  for each row execute function public.log_activity('id');

-- Activity log: an SO comment is labelled by its SO ("SO 142509"), not its id.
-- Same function as 20261117170000_activity_log.sql, with order_no in the label.

create or replace function public.log_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  skip text[] := array['user_id', 'updated_at', 'created_at', 'imported_at', 'ats_at',
    'n41_oh', 'n41_wip', 'n41_oo', 'n41_ats', 'inv_qty', 'n41_id', 'linked_at', 'added_at'];
  diff jsonb := '{}'::jsonb;
  k text;
  ov jsonb;
  nv jsonb;
  added jsonb;
  removed jsonb;
  ws uuid := (r->>'user_id')::uuid;
  rk text;
begin
  if ws is null then return null; end if;

  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      continue when k = any(skip);
      ov := o->k;
      nv := n->k;
      continue when ov is not distinct from nv;
      if jsonb_typeof(ov) = 'array' and jsonb_typeof(nv) = 'array' then
        select coalesce(jsonb_agg(e), '[]'::jsonb) into added
          from jsonb_array_elements(nv) e
          where not exists (select 1 from jsonb_array_elements(ov) x where x = e);
        select coalesce(jsonb_agg(e), '[]'::jsonb) into removed
          from jsonb_array_elements(ov) e
          where not exists (select 1 from jsonb_array_elements(nv) x where x = e);
        diff := diff || jsonb_build_object(k,
          case when added = '[]'::jsonb and removed = '[]'::jsonb
            then jsonb_build_object('reordered', true)
            else jsonb_build_object('added', added, 'removed', removed) end);
      elsif length(coalesce(ov::text, '')) > 1000 or length(coalesce(nv::text, '')) > 1000 then
        diff := diff || jsonb_build_object(k, jsonb_build_object('edited', true));
      else
        diff := diff || jsonb_build_object(k, jsonb_build_object('from', ov, 'to', nv));
      end if;
    end loop;
    -- Nothing that counts changed (an import re-saving the same values).
    if diff = '{}'::jsonb then return null; end if;
  else
    select coalesce(jsonb_object_agg(key,
             case when length(value::text) > 1000 then '"(long)"'::jsonb else value end), '{}'::jsonb)
      into diff
      from jsonb_each(r)
      where not (key = any(skip)) and value <> 'null'::jsonb;
  end if;

  select string_agg(coalesce(r->>c, ''), ' · ') into rk from unnest(tg_argv) c;

  insert into activity_log (workspace_id, actor_id, table_name, action, row_key, label, style_no, color, changes)
  values (
    ws,
    auth.uid(),
    tg_table_name,
    lower(tg_op),
    coalesce(rk, ''),
    coalesce(
      nullif(concat_ws(' ', r->>'po_no', coalesce(r->>'style_no', r->>'style'), r->>'color'), ''),
      r->>'name', r->>'show', r->>'month', r->>'task_id', r->>'template_id',
      case when r ? 'order_no' then 'SO ' || (r->>'order_no') end, r->>'id'),
    r->>'style_no',
    r->>'color',
    diff
  );
  return null;
end;
$$;

-- ── 20261117230000_allocations_pick_tickets.sql ──
-- Allocation and pick tickets (Sales › Customers).
--
-- An SO line's open units are allocated (so_allocations, one row per line,
-- by size), then allocated lines are put on a pick ticket (pick_tickets).
-- Voiding a ticket puts its lines back to allocated; deleting an allocation
-- puts the line back to open. N41 itself isn't written to.

create table if not exists pick_tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default public.current_workspace(),
  ticket_no bigint generated always as identity,
  customer text not null,
  status text not null default 'open' check (status in ('open', 'picked')),
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  picked_at timestamptz
);

create index if not exists pick_tickets_customer_idx on pick_tickets (user_id, customer);

create table if not exists so_allocations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default public.current_workspace(),
  sod_id bigint not null,
  order_no text not null,
  customer text not null,
  style_no text,
  color text,
  sizes jsonb not null default '[]'::jsonb, -- [{ size, qty }]
  qty numeric not null default 0,
  pick_ticket_id uuid references pick_tickets (id) on delete set null,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (user_id, sod_id)
);

create index if not exists so_allocations_customer_idx on so_allocations (user_id, customer);
create index if not exists so_allocations_ticket_idx on so_allocations (pick_ticket_id);

alter table pick_tickets enable row level security;
drop policy if exists "pick_tickets: team rows" on pick_tickets;
create policy "pick_tickets: team rows" on pick_tickets
  for all using (user_id = (select public.current_workspace()))
  with check (user_id = (select public.current_workspace()));

alter table so_allocations enable row level security;
drop policy if exists "so_allocations: team rows" on so_allocations;
create policy "so_allocations: team rows" on so_allocations
  for all using (user_id = (select public.current_workspace()))
  with check (user_id = (select public.current_workspace()));

-- Teammates see each other's allocating as it happens.
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'so_allocations') then
    alter publication supabase_realtime add table so_allocations;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'pick_tickets') then
    alter publication supabase_realtime add table pick_tickets;
  end if;
end $$;

drop trigger if exists so_allocations_activity on so_allocations;
create trigger so_allocations_activity after insert or update or delete on so_allocations
  for each row execute function public.log_activity('order_no', 'style_no', 'color');
drop trigger if exists pick_tickets_activity on pick_tickets;
create trigger pick_tickets_activity after insert or update or delete on pick_tickets
  for each row execute function public.log_activity('id');

-- Activity log: a pick ticket is labelled "PT 12". Same function as 20261117210100, with ticket_no.
create or replace function public.log_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  skip text[] := array['user_id', 'updated_at', 'created_at', 'imported_at', 'ats_at',
    'n41_oh', 'n41_wip', 'n41_oo', 'n41_ats', 'inv_qty', 'n41_id', 'linked_at', 'added_at'];
  diff jsonb := '{}'::jsonb;
  k text;
  ov jsonb;
  nv jsonb;
  added jsonb;
  removed jsonb;
  ws uuid := (r->>'user_id')::uuid;
  rk text;
begin
  if ws is null then return null; end if;

  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      continue when k = any(skip);
      ov := o->k;
      nv := n->k;
      continue when ov is not distinct from nv;
      if jsonb_typeof(ov) = 'array' and jsonb_typeof(nv) = 'array' then
        select coalesce(jsonb_agg(e), '[]'::jsonb) into added
          from jsonb_array_elements(nv) e
          where not exists (select 1 from jsonb_array_elements(ov) x where x = e);
        select coalesce(jsonb_agg(e), '[]'::jsonb) into removed
          from jsonb_array_elements(ov) e
          where not exists (select 1 from jsonb_array_elements(nv) x where x = e);
        diff := diff || jsonb_build_object(k,
          case when added = '[]'::jsonb and removed = '[]'::jsonb
            then jsonb_build_object('reordered', true)
            else jsonb_build_object('added', added, 'removed', removed) end);
      elsif length(coalesce(ov::text, '')) > 1000 or length(coalesce(nv::text, '')) > 1000 then
        diff := diff || jsonb_build_object(k, jsonb_build_object('edited', true));
      else
        diff := diff || jsonb_build_object(k, jsonb_build_object('from', ov, 'to', nv));
      end if;
    end loop;
    -- Nothing that counts changed (an import re-saving the same values).
    if diff = '{}'::jsonb then return null; end if;
  else
    select coalesce(jsonb_object_agg(key,
             case when length(value::text) > 1000 then '"(long)"'::jsonb else value end), '{}'::jsonb)
      into diff
      from jsonb_each(r)
      where not (key = any(skip)) and value <> 'null'::jsonb;
  end if;

  select string_agg(coalesce(r->>c, ''), ' · ') into rk from unnest(tg_argv) c;

  insert into activity_log (workspace_id, actor_id, table_name, action, row_key, label, style_no, color, changes)
  values (
    ws,
    auth.uid(),
    tg_table_name,
    lower(tg_op),
    coalesce(rk, ''),
    coalesce(
      nullif(concat_ws(' ', r->>'po_no', coalesce(r->>'style_no', r->>'style'), r->>'color'), ''),
      r->>'name', r->>'show', r->>'month', r->>'task_id', r->>'template_id',
      case when r ? 'ticket_no' then 'PT ' || (r->>'ticket_no') end,
      case when r ? 'order_no' then 'SO ' || (r->>'order_no') end, r->>'id'),
    r->>'style_no',
    r->>'color',
    diff
  );
  return null;
end;
$$;

-- Google connection: the workspace's Google sign-in, so the app can read
-- Google Sheets the connected person can view (read-only scope).
--
-- One row per workspace. The refresh token is a credential, so the table has
-- row level security on and NO policies: the app can't read it at all, only
-- the google-oauth edge function (service role) can. The app asks that
-- function whether it's connected and as whom.

create table if not exists google_connections (
  workspace_id uuid primary key,
  refresh_token text not null,
  email text not null default '',
  connected_by uuid references auth.users(id) on delete set null,
  connected_at timestamptz not null default now()
);

alter table google_connections enable row level security;
revoke all on table google_connections from anon, authenticated;

-- Soft deletion removes only the selected color from unfinished work.
create or replace function public.remove_deleted_style_from_plans()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  member jsonb := jsonb_build_object('styleNo', new.style_no, 'color', new.color);
begin
  delete from public.shoot_list
    where user_id = new.user_id and style_no = new.style_no and color = new.color
      and coalesce(shot_shoot_id, '') = '';

  update public.photoshoots p set styles = (
    select coalesce(jsonb_agg(
      case when jsonb_typeof(entry->'photocardOptions') = 'array' then
        jsonb_set(entry, '{photocardOptions}', (
          select coalesce(jsonb_agg(opt order by pos), '[]'::jsonb)
          from jsonb_array_elements(entry->'photocardOptions') with ordinality as options(opt,pos)
          where not (opt @> member)
        ))
      else entry end order by idx), '[]'::jsonb)
    from jsonb_array_elements(p.styles) with ordinality as members(entry,idx)
    where not (entry @> member)
  )
  where p.user_id = new.user_id and p.status = 'planned'
    and (p.styles @> jsonb_build_array(member) or
         p.styles @> jsonb_build_array(jsonb_build_object('photocardOptions', jsonb_build_array(member))));
  return new;
end;
$$;

drop trigger if exists style_removed_from_plans on public.styles;
create trigger style_removed_from_plans after update of deleted_at on public.styles
  for each row when (old.deleted_at is null and new.deleted_at is not null)
  execute function public.remove_deleted_style_from_plans();
