create table network (
  id text primary key,
  display_name text not null,
  chain_id bigint not null unique check (chain_id > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table asset (
  id text primary key,
  network_id text not null references network(id),
  contract_address text not null,
  display_name text not null,
  symbol text not null,
  status text not null check (status in ('observed', 'stale', 'disputed', 'paused', 'unavailable')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (network_id, contract_address)
);

create table public_manifest (
  id text primary key,
  asset_id text not null references asset(id),
  schema_version text not null,
  version text not null,
  publisher text not null,
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  content_sha256 text not null check (content_sha256 ~ '^[a-fA-F0-9]{64}$'),
  signature text not null,
  created_at timestamptz not null default now(),
  unique (asset_id, version)
);

create table public_document (
  id text primary key,
  asset_id text not null references asset(id),
  manifest_id text not null references public_manifest(id),
  title text not null,
  version text not null,
  public_url text not null,
  sha256 text not null check (sha256 ~ '^[a-fA-F0-9]{64}$'),
  source_label text not null check (source_label in ('declared_by_issuer', 'attested_by_partner')),
  publisher text not null,
  rights_evidence_id text not null,
  published_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table chain_event (
  id text primary key,
  network_id text not null references network(id),
  asset_id text references asset(id),
  transaction_hash text not null,
  block_number bigint not null check (block_number >= 0),
  block_hash text not null,
  log_index integer not null check (log_index >= 0),
  event_name text not null,
  finality text not null check (finality in ('pending', 'final', 'orphaned')),
  observed_at timestamptz not null,
  finalized_at timestamptz,
  unique (network_id, transaction_hash, log_index)
);

create index chain_event_replay_idx
  on chain_event (network_id, block_number, log_index);

create table alert (
  id text primary key,
  network_id text not null references network(id),
  asset_id text references asset(id),
  type text not null,
  severity text not null check (severity in ('info', 'warning', 'critical')),
  status text not null check (status in ('open', 'acknowledged', 'resolved')),
  evidence_event_id text references chain_event(id),
  opened_at timestamptz not null,
  acknowledged_at timestamptz,
  resolved_at timestamptz
);

create table receipt (
  transaction_hash text primary key,
  network_id text not null references network(id),
  block_number bigint check (block_number >= 0),
  block_hash text,
  status text not null check (status in ('pending', 'final', 'orphaned', 'failed')),
  observed_at timestamptz not null,
  updated_at timestamptz not null
);

create table audit_event (
  id text primary key,
  action text not null,
  subject_type text not null,
  subject_id text not null,
  outcome text not null check (outcome in ('accepted', 'rejected', 'failed')),
  correlation_id text not null,
  occurred_at timestamptz not null
);

create index audit_event_time_idx on audit_event (occurred_at);
