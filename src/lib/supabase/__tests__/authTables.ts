/**
 * The parts of Supabase Auth's tables that 254 and 259 use, with their constraints, for tests of an app's connection.
 * As there, no API role may read them. `fullSchemaDatabase` has none of them, as any database without Supabase Auth.
 */
export const authTables = `
  create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, oauth_client_id uuid);
  create table auth.refresh_tokens (id bigserial primary key, session_id uuid references auth.sessions(id) on delete cascade);
  create table auth.oauth_consents (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, client_id uuid not null,
    granted_at timestamptz not null default now(), revoked_at timestamptz, check (revoked_at is null or revoked_at >= granted_at), unique (user_id, client_id));
  create table auth.oauth_authorizations (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade, client_id uuid not null);
  alter table auth.sessions enable row level security;
  alter table auth.oauth_consents enable row level security;
  alter table auth.oauth_authorizations enable row level security;`;
