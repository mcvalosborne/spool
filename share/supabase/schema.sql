-- Spool share: schema. Idempotent: safe to run more than once.
-- Local dev applies this to PGlite on boot. For production, run it once in the
-- Supabase SQL editor (or `npm run db:apply` with DATABASE_URL set).
--
-- Row level security is ON for every table and there are NO policies. The app
-- talks to Postgres over a direct connection as the table owner, which bypasses
-- RLS. The Supabase REST API (anon / authenticated roles) therefore sees nothing.

create table if not exists videos (
  id             text primary key,
  title          text not null,
  status         text not null default 'pending',
  duration_sec   double precision not null,
  width          integer not null,
  height         integer not null,
  size_bytes     bigint not null,
  content_type   text not null,
  has_poster     boolean not null default false,
  password_hash  text,
  expires_at     timestamptz,
  require_email  boolean not null default false,
  allow_comments boolean not null default true,
  allow_download boolean not null default false,
  revoked        boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table if not exists view_sessions (
  video_id         text not null references videos(id) on delete cascade,
  id               text not null,
  first_seen       timestamptz not null default now(),
  last_seen        timestamptz not null default now(),
  max_position_sec double precision not null default 0,
  watched_sec      double precision not null default 0,
  completion       double precision not null default 0,
  ranges           jsonb not null default '[]'::jsonb,
  ended            boolean not null default false,
  viewer_email     text,
  device           text,
  browser          text,
  os               text,
  country          text,
  city             text,
  referrer_host    text,
  ip_hash          text not null,
  primary key (video_id, id)
);
alter table view_sessions add column if not exists email_verified boolean not null default false;
create index if not exists view_sessions_video_seen_idx on view_sessions (video_id, first_seen desc);
create index if not exists view_sessions_ip_idx on view_sessions (video_id, ip_hash, first_seen);

create table if not exists retention_buckets (
  video_id text not null references videos(id) on delete cascade,
  bucket   integer not null,
  sessions integer not null default 0,
  primary key (video_id, bucket)
);

create table if not exists comments (
  id         text primary key,
  seq        bigint generated always as identity,
  video_id   text not null references videos(id) on delete cascade,
  kind       text not null default 'comment',
  name       text not null,
  body       text not null,
  at_sec     double precision,
  ip_hash    text not null,
  created_at timestamptz not null default now()
);
create index if not exists comments_video_idx on comments (video_id, seq);

create table if not exists rate_limit_hits (
  id    bigint generated always as identity primary key,
  scope text not null,
  key   text not null,
  at    timestamptz not null default now()
);
create index if not exists rate_limit_hits_lookup_idx on rate_limit_hits (scope, key, at);

-- One live code per video + email. The code itself is never stored, only an HMAC of it.
create table if not exists email_codes (
  video_id   text not null references videos(id) on delete cascade,
  email      text not null,
  code_hash  text not null,
  attempts   integer not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (video_id, email)
);

-- Added after the first release: the Mac library folder a video sits in.
alter table videos add column if not exists folder text;

-- Macs connected with "Connect to spool.cam". Only a SHA-256 of each token is stored.
create table if not exists devices (
  id           text primary key,
  name         text not null,
  token_hash   text not null unique,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz
);

-- One-time codes handed to the Mac through the spool:// link. The Mac swaps the
-- code for a token by proving it holds the PKCE verifier behind `challenge`.
create table if not exists connect_codes (
  code_hash   text primary key,
  challenge   text not null,
  device_name text not null,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);
-- Set when an AI app (an MCP client) connects through /oauth/authorize: the token request
-- must name the same client and redirect address.
alter table connect_codes add column if not exists client_id text;
alter table connect_codes add column if not exists redirect_uri text;

-- Captions and chapters made from the Mac transcript, on the finished video's clock.
--   captions: [[startSec, endSec, "text"], ...]   chapters: [[atSec, "title"], ...]
alter table videos add column if not exists captions jsonb;
alter table videos add column if not exists chapters jsonb;
-- True when the captions are only the owner's transcript on the dashboard, not a CC track for viewers.
alter table videos add column if not exists captions_hidden boolean not null default false;
-- Optional button under the video and on the end card ("Book a call" → URL).
alter table videos add column if not exists cta_label text;
alter table videos add column if not exists cta_url text;
alter table view_sessions add column if not exists cta_clicked boolean not null default false;
-- Public videos: indexable page with the transcript, listed in the sitemap, embeddable. Only takes effect
-- while the link is open and has no password or email gate.
alter table videos add column if not exists public boolean not null default false;
-- One or two sentences for search results and embeds.
alter table videos add column if not exists description text;

-- Owner settings that live in the dashboard rather than in env vars.
create table if not exists settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

-- Things worth telling the owner about: a viewer passed halfway, finished, or commented.
-- The unique key means each viewing session reports each milestone once.
create table if not exists notices (
  id         bigserial primary key,
  video_id   text not null references videos(id) on delete cascade,
  kind       text not null,
  ref        text not null,
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  sent_at    timestamptz,
  unique (video_id, kind, ref)
);
create index if not exists notices_unsent_idx on notices (created_at) where sent_at is null;

-- Tags: the owner's codebook, and the moments in videos they mark.
create table if not exists tags (
  id          text primary key,
  name        text not null unique,
  description text not null default '',
  color       text not null default '#8b8f98',
  -- Public tags show on public share pages and in their search data. Others never leave the dashboard.
  public      boolean not null default false,
  created_at  timestamptz not null default now()
);

create table if not exists tag_snippets (
  id          text primary key,
  video_id    text not null references videos(id) on delete cascade,
  tag_id      text not null references tags(id) on delete cascade,
  start_sec   double precision not null,
  end_sec     double precision not null,
  quote       text not null default '',
  note        text,
  confidence  real,
  -- 'human' or 'ai'
  source      text not null default 'human',
  -- 'suggested' (waiting for the owner) or 'accepted'
  status      text not null default 'accepted',
  created_at  timestamptz not null default now()
);
-- When AI tagging last ran on a video (automatic tagging runs once per video).
alter table videos add column if not exists ai_tagged_at timestamptz;

-- Tags an AI proposed from transcripts, waiting for the owner to add or dismiss.
create table if not exists tag_proposals (
  id          text primary key,
  name        text not null,
  description text not null default '',
  -- video ids the theme came up in
  videos      jsonb not null default '[]'::jsonb,
  -- 'ai' (owner's key) or 'mac' (on-device)
  source      text not null default 'ai',
  dismissed   boolean not null default false,
  created_at  timestamptz not null default now()
);
create unique index if not exists tag_proposals_name_idx on tag_proposals (lower(name));

-- One row per AI request made with the owner's key: what it used and roughly what it cost.
create table if not exists ai_runs (
  id            text primary key,
  kind          text not null,           -- 'tag', 'themes' or 'test'
  video_id      text,
  video_sec     double precision not null default 0,
  provider      text not null,
  model         text not null,
  input_tokens  integer not null default 0,
  output_tokens integer not null default 0,
  -- null when Spool doesn't know the provider's prices
  cost_usd      double precision,
  created_at    timestamptz not null default now()
);
create index if not exists ai_runs_created_idx on ai_runs (created_at);

create index if not exists tag_snippets_video_idx on tag_snippets (video_id, start_sec);
create index if not exists tag_snippets_tag_idx on tag_snippets (tag_id);

alter table videos            enable row level security;
alter table view_sessions     enable row level security;
alter table retention_buckets enable row level security;
alter table comments          enable row level security;
alter table rate_limit_hits   enable row level security;
alter table email_codes       enable row level security;
alter table devices           enable row level security;
alter table connect_codes     enable row level security;
alter table settings          enable row level security;
alter table notices           enable row level security;
alter table tags              enable row level security;
alter table tag_snippets      enable row level security;
alter table tag_proposals     enable row level security;
alter table ai_runs           enable row level security;
