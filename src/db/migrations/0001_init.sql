create table if not exists sl_links (
  id bigserial primary key,
  url text not null,
  canonical_url text not null,
  final_url text,
  domain text not null,
  adapter text not null,
  status text not null,
  title text,
  author text,
  published_at timestamptz,
  raw_html text,
  normalized_markdown text,
  readable_text text,
  raw_payload jsonb,
  http_status integer,
  content_type text,
  first_seen_at timestamptz not null default now(),
  captured_at timestamptz,
  slack_team_id text not null,
  slack_channel_id text not null,
  slack_channel_name text,
  slack_user_id text,
  slack_message_ts text not null,
  slack_permalink text,
  error_code text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists sl_links_canonical_url_idx on sl_links (canonical_url);
create index if not exists sl_links_status_idx on sl_links (status);
create index if not exists sl_links_captured_at_idx on sl_links (captured_at desc);
create index if not exists sl_links_domain_idx on sl_links (domain);

create table if not exists sl_link_media (
  id bigserial primary key,
  link_id bigint not null references sl_links(id) on delete cascade,
  media_type text not null,
  url text not null,
  mime_type text,
  position integer,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists sl_channel_cursors (
  id bigserial primary key,
  slack_team_id text not null,
  slack_channel_id text not null,
  slack_channel_name text,
  channel_type text not null,
  backfill_started_at timestamptz,
  backfill_completed_at timestamptz,
  last_scanned_message_ts text,
  last_successful_poll_at timestamptz,
  last_error_at timestamptz,
  last_error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists sl_channel_cursors_team_channel_idx
  on sl_channel_cursors (slack_team_id, slack_channel_id);

create table if not exists sl_capture_attempts (
  id bigserial primary key,
  link_id bigint references sl_links(id) on delete set null,
  url text not null,
  canonical_url text,
  adapter text not null,
  attempt_number integer not null,
  status text not null,
  http_status integer,
  error_code text,
  error_message text,
  request_metadata jsonb not null default '{}'::jsonb,
  response_metadata jsonb not null default '{}'::jsonb,
  started_at timestamptz not null,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists sl_capture_attempts_canonical_url_created_at_idx
  on sl_capture_attempts (canonical_url, created_at desc);
create index if not exists sl_capture_attempts_status_idx
  on sl_capture_attempts (status);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_roles
    WHERE rolname = 'niyant'
  ) THEN
    GRANT ALL PRIVILEGES ON TABLE sl_links TO niyant;
    GRANT ALL PRIVILEGES ON TABLE sl_link_media TO niyant;
    GRANT ALL PRIVILEGES ON TABLE sl_channel_cursors TO niyant;
    GRANT ALL PRIVILEGES ON TABLE sl_capture_attempts TO niyant;
    GRANT ALL PRIVILEGES ON SEQUENCE sl_links_id_seq TO niyant;
    GRANT ALL PRIVILEGES ON SEQUENCE sl_link_media_id_seq TO niyant;
    GRANT ALL PRIVILEGES ON SEQUENCE sl_channel_cursors_id_seq TO niyant;
    GRANT ALL PRIVILEGES ON SEQUENCE sl_capture_attempts_id_seq TO niyant;
  END IF;
END $$;
