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
