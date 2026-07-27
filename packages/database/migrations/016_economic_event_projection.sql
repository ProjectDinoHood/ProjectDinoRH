create table economic_plan_step_state (
  plan_id text not null check (plan_id ~ '^0x[a-f0-9]{64}$'),
  step_id text not null check (step_id ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$'),
  plan_session_hash text not null check (plan_session_hash ~ '^[a-f0-9]{64}$'),
  wallet text not null check (wallet ~ '^0x[a-f0-9]{40}$'),
  chain_id integer not null check (chain_id in (46630, 4663)),
  action text not null check (action = 'swap'),
  calldata_hash text not null check (calldata_hash ~ '^0x[a-f0-9]{64}$'),
  prerequisite_step_id text check (
    prerequisite_step_id ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$'
  ),
  status text not null check (status in ('prepared', 'consumed', 'cancelled', 'expired')),
  ttl_seconds integer not null check (ttl_seconds between 15 and 900),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  expires_at timestamptz not null check (
    expires_at = created_at + ttl_seconds * interval '1 second'
  ),
  schema_version text not null check (schema_version = '1.0.0'),
  primary key (plan_id, step_id),
  check (
    (status = 'prepared' and updated_at = created_at)
    or (status in ('consumed', 'cancelled') and updated_at > created_at and updated_at < expires_at)
    or (status = 'expired' and updated_at >= expires_at)
  )
);

create table economic_transaction_observation (
  observation_id text primary key check (
    observation_id ~ '^transaction-observation:[a-f0-9]{64}$'
  ),
  environment text not null check (environment in ('testnet', 'mainnet')),
  chain_id integer not null,
  transaction_hash text not null check (transaction_hash ~ '^0x[a-f0-9]{64}$'),
  plan_id text not null check (plan_id ~ '^0x[a-f0-9]{64}$'),
  step_id text not null check (step_id ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$'),
  sender text not null check (sender ~ '^0x[a-f0-9]{40}$'),
  nonce bigint not null check (nonce >= 0),
  action text not null check (action = 'swap'),
  asset_id text not null check (asset_id ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$'),
  exact_input text not null check (exact_input ~ '^[1-9][0-9]{0,77}$'),
  status text not null check (
    status in ('submitted', 'pending', 'mined', 'final', 'failed', 'replaced', 'dropped_cancelled', 'orphaned')
  ),
  block_number bigint check (block_number >= 0),
  block_hash text check (block_hash ~ '^0x[a-f0-9]{64}$'),
  replacement_transaction_hash text check (
    replacement_transaction_hash ~ '^0x[a-f0-9]{64}$'
  ),
  replacement_compatibility text check (
    replacement_compatibility in ('compatible', 'incompatible')
  ),
  drop_cancellation_kind text check (
    drop_cancellation_kind in ('dropped', 'cancelled')
  ),
  cancellation_transaction_hash text check (
    cancellation_transaction_hash ~ '^0x[a-f0-9]{64}$'
  ),
  confirmations bigint not null check (confirmations >= 0),
  required_confirmations bigint not null check (required_confirmations > 0),
  source text not null check (source = 'public_rpc'),
  observed_at timestamptz not null,
  schema_version text not null check (schema_version = '1.0.0'),
  check (
    (environment = 'testnet' and chain_id = 46630)
    or (environment = 'mainnet' and chain_id = 4663)
  ),
  check ((block_number is null) = (block_hash is null)),
  check (
    (status in ('mined', 'final', 'failed', 'orphaned'))
    = (block_number is not null)
  ),
  check (block_number is not null or confirmations = 0),
  check (status <> 'final' or confirmations >= required_confirmations),
  check (
    (
      status = 'replaced'
      and replacement_transaction_hash is not null
      and replacement_compatibility is not null
      and lower(replacement_transaction_hash) <> lower(transaction_hash)
    )
    or (
      status <> 'replaced'
      and replacement_transaction_hash is null
      and replacement_compatibility is null
    )
  ),
  check (
    (
      status = 'dropped_cancelled'
      and drop_cancellation_kind = 'dropped'
      and cancellation_transaction_hash is null
    )
    or (
      status = 'dropped_cancelled'
      and drop_cancellation_kind = 'cancelled'
      and cancellation_transaction_hash is not null
      and cancellation_transaction_hash <> transaction_hash
    )
    or (
      status <> 'dropped_cancelled'
      and drop_cancellation_kind is null
      and cancellation_transaction_hash is null
    )
  )
);

create index economic_transaction_lookup_idx
on economic_transaction_observation (
  environment, chain_id, lower(transaction_hash), observed_at, observation_id
);

create index economic_transaction_sender_nonce_idx
on economic_transaction_observation (
  environment, chain_id, lower(sender), nonce, observed_at, observation_id
);

create table economic_log_projection (
  projection_id text primary key check (
    projection_id ~ '^economic-log:[a-f0-9]{64}$'
  ),
  environment text not null check (environment in ('testnet', 'mainnet')),
  chain_id integer not null,
  contract_address text not null check (contract_address ~ '^0x[a-f0-9]{40}$'),
  contract_code_hash text not null check (contract_code_hash ~ '^0x[a-f0-9]{64}$'),
  transaction_hash text not null check (transaction_hash ~ '^0x[a-f0-9]{64}$'),
  block_number bigint not null check (block_number >= 0),
  block_hash text not null check (block_hash ~ '^0x[a-f0-9]{64}$'),
  log_index integer not null check (log_index between 0 and 2147483647),
  event_name text not null check (event_name ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$'),
  asset_id text not null check (asset_id ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$'),
  action text not null check (action = 'swap'),
  wallet text not null check (wallet ~ '^0x[a-f0-9]{40}$'),
  exact_input text not null check (exact_input ~ '^[1-9][0-9]{0,77}$'),
  output_amount text not null check (output_amount ~ '^(0|[1-9][0-9]{0,77})$'),
  finality text not null check (finality in ('pending', 'final', 'orphaned')),
  confirmations bigint not null check (confirmations >= 0),
  required_confirmations bigint not null check (required_confirmations > 0),
  source text not null check (source = 'public_rpc'),
  observed_at timestamptz not null,
  finalized_at timestamptz,
  schema_version text not null check (schema_version = '1.0.0'),
  check (
    (environment = 'testnet' and chain_id = 46630)
    or (environment = 'mainnet' and chain_id = 4663)
  ),
  check (
    (
      finality = 'final'
      and finalized_at is not null
      and finalized_at >= observed_at
      and confirmations >= required_confirmations
    )
    or (finality <> 'final' and finalized_at is null)
  ),
  unique (
    environment, chain_id, contract_address, transaction_hash,
    block_hash, log_index, finality, observed_at
  )
);

create index economic_log_projection_order_idx
on economic_log_projection (
  environment, chain_id, block_number, log_index, transaction_hash, projection_id
);

create table economic_projection_checkpoint (
  environment text not null check (environment in ('testnet', 'mainnet')),
  chain_id integer not null,
  source_id text not null check (source_id ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$'),
  next_block bigint not null check (next_block >= 0),
  anchor_block bigint check (anchor_block >= 0),
  anchor_hash text check (anchor_hash ~ '^0x[a-f0-9]{64}$'),
  updated_at timestamptz not null,
  schema_version text not null check (schema_version = '1.0.0'),
  primary key (environment, chain_id, source_id),
  check (
    (environment = 'testnet' and chain_id = 46630)
    or (environment = 'mainnet' and chain_id = 4663)
  ),
  check ((anchor_block is null) = (anchor_hash is null)),
  check (
    (next_block = 0 and anchor_block is null)
    or (next_block > 0 and anchor_block = next_block - 1)
  )
);

create table economic_projection_checkpoint_history (
  history_id bigserial primary key,
  environment text not null check (environment in ('testnet', 'mainnet')),
  chain_id integer not null,
  source_id text not null check (source_id ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$'),
  next_block bigint not null check (next_block >= 0),
  anchor_block bigint check (anchor_block >= 0),
  anchor_hash text check (anchor_hash ~ '^0x[a-f0-9]{64}$'),
  updated_at timestamptz not null,
  schema_version text not null check (schema_version = '1.0.0'),
  check (
    (environment = 'testnet' and chain_id = 46630)
    or (environment = 'mainnet' and chain_id = 4663)
  ),
  check ((anchor_block is null) = (anchor_hash is null)),
  check (
    (next_block = 0 and anchor_block is null)
    or (next_block > 0 and anchor_block = next_block - 1)
  ),
  unique nulls not distinct (
    environment, chain_id, source_id, next_block, anchor_block,
    anchor_hash, updated_at
  )
);

create index economic_projection_checkpoint_history_lookup_idx
on economic_projection_checkpoint_history (
  environment, chain_id, source_id, updated_at desc, history_id desc
);

create function reject_economic_projection_mutation() returns trigger language plpgsql as $$
begin
  raise exception 'Economic projection evidence is immutable.';
end;
$$;

create trigger economic_transaction_observation_immutable
before update or delete on economic_transaction_observation
for each row execute function reject_economic_projection_mutation();

create trigger economic_log_projection_immutable
before update or delete on economic_log_projection
for each row execute function reject_economic_projection_mutation();

create trigger economic_projection_checkpoint_history_immutable
before update or delete on economic_projection_checkpoint_history
for each row execute function reject_economic_projection_mutation();
