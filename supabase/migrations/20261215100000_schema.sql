-- Anchorline news pilot: core schema.
-- RLS is on for every table with no policies: only the service role (server code) can read or write.

create extension if not exists pg_cron;
create extension if not exists pg_net;

create table rules_versions (
  id bigserial primary key,
  version int not null unique,
  rules jsonb not null,
  effective_from timestamptz not null default now(),
  created_at timestamptz not null default now(),
  source text not null,              -- 'initial' | 'email' | 'pace'
  email_in_id bigint,
  quote text,
  summary text
);

create table sources (
  id text primary key,               -- 'sec_edgar' | 'alpaca_benzinga' | 'globenewswire' ...
  name text not null,
  starting_trust numeric not null,
  alpha numeric not null,
  beta numeric not null,
  trust numeric not null,
  wins int not null default 0,
  losses int not null default 0,
  enabled boolean not null default true
);

create table event_priors (
  event_type text primary key,
  starting_prior numeric not null,
  alpha numeric not null,
  beta numeric not null,
  prior numeric not null,
  wins int not null default 0,
  losses int not null default 0
);

create table source_trust_history (
  id bigserial primary key,
  kind text not null,                -- 'source' | 'event_type'
  key text not null,
  before numeric not null,
  after numeric not null,
  trade_id text,
  outcome text,
  created_at timestamptz not null default now()
);

create table news_items (
  id bigserial primary key,
  source_id text not null references sources(id),
  external_id text not null,
  symbol text not null,
  headline text not null,
  summary text,
  content text,
  url text not null,
  published_at timestamptz not null,
  ingested_at timestamptz not null default now(),
  form_type text,
  items text,
  prefilter text not null default 'pending', -- 'pending' | 'kept' | 'dropped:<reason>'
  cluster_id bigint,
  unique (source_id, external_id, symbol)
);
create index on news_items (published_at desc);
create index on news_items (symbol, published_at desc);

create table news_clusters (
  id bigserial primary key,
  symbol text not null,
  event_type text,
  first_published_at timestamptz not null,
  primary_news_id bigint not null references news_items(id),
  source_id text not null,
  links jsonb not null default '[]',
  triage jsonb,
  status text not null default 'new', -- 'new' | 'triaged' | 'decided' | 'skipped'
  created_at timestamptz not null default now()
);
create index on news_clusters (symbol, first_published_at desc);
alter table news_items add constraint news_items_cluster_fk foreign key (cluster_id) references news_clusters(id);

create table candidates (
  id bigserial primary key,
  cluster_id bigint references news_clusters(id),
  symbol text not null,
  event_type text,
  direction text,
  confidence numeric,
  expected_move_pct numeric,
  horizon_days int,
  reason text,
  evidence_quote text,
  risks text,
  source_id text,
  source_trust numeric,
  event_prior numeric,
  score numeric,
  moved_pct numeric,
  decision text not null,            -- 'planned' | 'entered' | 'rejected' | 'would_buy' | 'exit_review'
  rejection_reason text,
  rules_version int,
  trade_id text,
  news_url text,
  headline text,
  published_at timestamptz,
  created_at timestamptz not null default now()
);
create index on candidates (created_at desc);

create sequence trade_seq start 1;

create table trades (
  id text primary key,               -- 'T07'; Alpaca client_order_id is 'ANC-T07-entry'
  symbol text not null,
  sector text,
  status text not null,              -- 'pending' | 'open' | 'closed' | 'not_filled' | 'cancelled'
  candidate_id bigint references candidates(id),
  reason text not null,
  evidence_quote text,
  news_url text not null,
  news_links jsonb not null default '[]',
  headline text,
  source_id text,
  event_type text,
  confidence numeric,
  score numeric,
  rules_version int,
  qty int,
  entry_limit numeric,
  entry_order_id text,
  entry_price numeric,
  entry_at timestamptz,
  entry_trading_date date,
  stop_price numeric,
  target_price numeric,
  high_water numeric,
  trail_active boolean not null default false,
  tp_leg_id text,
  sl_leg_id text,
  exit_price numeric,
  exit_at timestamptz,
  exit_reason text,
  pnl_usd numeric,
  pnl_pct numeric,
  spy_return_pct numeric,
  excess_return_pct numeric,
  learned boolean not null default false,
  notes jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table orders (
  id text primary key,               -- Alpaca order id
  client_order_id text,
  trade_id text references trades(id),
  parent_id text,
  symbol text not null,
  side text not null,
  type text,
  order_class text,
  qty numeric,
  filled_qty numeric,
  filled_avg_price numeric,
  limit_price numeric,
  stop_price numeric,
  status text not null,
  submitted_at timestamptz,
  filled_at timestamptz,
  updated_at timestamptz,
  raw jsonb
);
create index on orders (trade_id);

create table positions_snapshots (
  id bigserial primary key,
  taken_at timestamptz not null default now(),
  symbol text not null,
  qty numeric not null,
  avg_entry_price numeric,
  current_price numeric,
  market_value numeric,
  unrealized_pl numeric,
  trade_id text
);

create table equity_snapshots (
  id bigserial primary key,
  taken_at timestamptz not null default now(),
  kind text not null,                -- 'cycle' | 'close'
  equity numeric not null,
  cash numeric not null,
  last_equity numeric,
  spy_price numeric
);
create index on equity_snapshots (taken_at);

create table families (
  id serial primary key,
  name text not null,
  share_pct numeric not null,
  contact_first_name text not null
);

create table emails_out (
  id bigserial primary key,
  sent_at timestamptz not null default now(),
  kind text not null,                -- 'report' | 'go_live' | 'ack' | 'reply' | 'kill' | 'final' | 'test'
  to_address text not null,
  subject text not null,
  body_text text not null,
  body_html text,
  message_id text,
  in_reply_to text,
  status text not null,              -- 'sent' | 'failed' | 'dry_run'
  error text
);

create table emails_in (
  id bigserial primary key,
  uid bigint not null unique,
  message_id text,
  received_at timestamptz not null,
  from_address text not null,
  subject text,
  verified boolean not null default false,
  verification text,
  body_text text,                    -- stored only for verified Karthik mail
  classification text,               -- 'rule_change' | 'question' | 'other' | 'refused' | 'ignored' | 'pre_go_live'
  pilot_related boolean not null default false,
  extraction jsonb,
  action_taken text,
  reply_email_id bigint references emails_out(id),
  rules_version int,
  processed_at timestamptz not null default now()
);

create table ai_calls (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  model text not null,
  purpose text not null,             -- 'triage' | 'decision' | 'exit_review' | 'email'
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  cost_usd numeric not null default 0,
  latency_ms int,
  ok boolean not null,
  error text
);
create index on ai_calls (created_at);

create table runs (
  id bigserial primary key,
  job text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running', -- 'running' | 'ok' | 'error' | 'skipped'
  counts jsonb not null default '{}',
  message text,
  errors text
);
create index on runs (job, started_at desc);

create table config_state (
  id int primary key default 1 check (id = 1),
  kill_switch boolean not null default false,
  kill_switch_at timestamptz,
  pause_date date,
  pace_stage int not null default 0,
  pace_note text,
  go_live_at timestamptz,
  account_config jsonb,
  account_config_checked_at timestamptz,
  universe_stats jsonb,
  universe_stats_at timestamptz,
  last_news_check timestamptz,
  updated_at timestamptz not null default now()
);

-- Lease locks. PostgREST runs every call on a pooled connection, so a session advisory lock
-- would be released at the end of the RPC. A lease row with an expiry gives the same
-- "never two runs at once" guarantee across the whole job.
create table job_locks (
  name text primary key,
  holder uuid,
  locked_until timestamptz not null default 'epoch'
);

create or replace function acquire_lock(p_name text, p_holder uuid, p_seconds int)
returns boolean language plpgsql as $$
declare got boolean;
begin
  insert into job_locks(name) values (p_name) on conflict do nothing;
  -- the advisory xact lock serialises the check-and-set between concurrent callers
  perform pg_advisory_xact_lock(hashtext('anc_lock_' || p_name));
  update job_locks set holder = p_holder, locked_until = now() + make_interval(secs => p_seconds)
   where name = p_name and locked_until < now()
  returning true into got;
  return coalesce(got, false);
end $$;

create or replace function release_lock(p_name text, p_holder uuid)
returns void language sql as $$
  update job_locks set locked_until = 'epoch', holder = null where name = p_name and holder = p_holder;
$$;

create or replace function next_trade_id() returns text language sql as $$
  select 'T' || lpad(nextval('trade_seq')::text, 2, '0');
$$;

do $$
declare t text;
begin
  foreach t in array array['rules_versions','sources','event_priors','source_trust_history','news_items',
    'news_clusters','candidates','trades','orders','positions_snapshots','equity_snapshots','families',
    'emails_out','emails_in','ai_calls','runs','config_state','job_locks']
  loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

revoke execute on function acquire_lock(text, uuid, int) from anon, authenticated;
revoke execute on function release_lock(text, uuid) from anon, authenticated;
revoke execute on function next_trade_id() from anon, authenticated;
