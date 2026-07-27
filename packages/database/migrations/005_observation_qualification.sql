create table network_observation_state (
  network_id text primary key references network(id),
  cycle_status text not null check (cycle_status in (
    'caught_up', 'disputed', 'processed', 'stale', 'unavailable', 'unqualified'
  )),
  latest_observed_block bigint check (latest_observed_block >= 0),
  checked_at timestamptz not null
);

create table asset_code_state (
  asset_id text primary key references asset(id),
  network_id text not null references network(id),
  manifest_id text not null,
  block_number bigint not null check (block_number >= 0),
  code_state text not null check (code_state in (
    'matched', 'mismatched', 'unavailable'
  )),
  evidence_id text not null,
  checked_at timestamptz not null
);

create index asset_code_state_network_idx
  on asset_code_state (network_id, asset_id);
