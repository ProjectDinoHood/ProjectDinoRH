create table asset_directory_observation (
  observation_id text primary key check (observation_id ~ '^directory-observation:[a-f0-9]{64}$'),
  environment text not null check (environment in ('testnet', 'mainnet')),
  chain_id integer not null,
  registry_id text not null check (length(registry_id) between 1 and 160),
  registry_entry_id text not null check (length(registry_entry_id) between 1 and 160),
  asset_id text not null check (length(asset_id) between 1 and 160),
  contract_address text not null check (contract_address ~ '^0x[a-fA-F0-9]{40}$'),
  code_hash text not null check (code_hash ~ '^0x[a-fA-F0-9]{64}$'),
  name text not null check (length(name) between 1 and 120),
  symbol text not null check (length(symbol) between 1 and 24),
  decimals integer check (decimals between 0 and 255),
  state text not null check (state in ('verified', 'incomplete', 'conflicting', 'stale', 'unavailable', 'unsupported')),
  reason text not null check (reason in ('exact_provider_agreement', 'missing_provider_entry', 'registry_replacement', 'identity_mismatch', 'contract_mismatch', 'code_mismatch', 'metadata_mismatch', 'reference_mismatch', 'expired', 'provider_unavailable', 'noncanonical_reference', 'proxy_ambiguous', 'malformed_decimals', 'unsupported_contract', 'unsupported_metadata')),
  source_ids jsonb not null check (
    jsonb_typeof(source_ids) = 'array'
    and jsonb_array_length(source_ids) = 2
    and jsonb_typeof(source_ids -> 0) = 'string'
    and jsonb_typeof(source_ids -> 1) = 'string'
    and (source_ids ->> 0) ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$'
    and (source_ids ->> 1) ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$'
    and (source_ids ->> 0) < (source_ids ->> 1)
  ),
  reference_block text not null check (reference_block ~ '^(0|[1-9][0-9]{0,77})$'),
  reference_hash text not null check (reference_hash ~ '^0x[a-fA-F0-9]{64}$'),
  observed_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > observed_at),
  economically_eligible boolean not null default false check (economically_eligible = false),
  schema_version text not null check (schema_version = '1.0.0'),
  check (
    (environment = 'testnet' and chain_id = 46630)
    or (environment = 'mainnet' and chain_id = 4663)
  ),
  check ((state = 'unsupported') = (decimals is null)),
  check (
    (state = 'verified' and reason = 'exact_provider_agreement')
    or (state = 'incomplete' and reason = 'missing_provider_entry')
    or (state = 'conflicting' and reason in ('registry_replacement', 'identity_mismatch', 'contract_mismatch', 'code_mismatch', 'metadata_mismatch', 'reference_mismatch'))
    or (state = 'stale' and reason = 'expired')
    or (state = 'unavailable' and reason in ('provider_unavailable', 'noncanonical_reference'))
    or (state = 'unsupported' and reason in ('proxy_ambiguous', 'malformed_decimals', 'unsupported_contract', 'unsupported_metadata'))
  ),
  unique (environment, asset_id, reference_block, reference_hash, state)
);

create table asset_directory_analytics_observation (
  analytics_id text primary key check (length(analytics_id) between 1 and 160),
  asset_id text not null check (length(asset_id) between 1 and 160),
  environment text not null check (environment in ('testnet', 'mainnet')),
  chain_id integer not null,
  kind text not null check (kind in ('holder_count', 'tvl', 'liquidity', 'price', 'historical_performance')),
  status text not null check (status in ('available', 'unavailable')),
  source_ids jsonb not null check (
    jsonb_typeof(source_ids) = 'array'
    and jsonb_array_length(source_ids) between 1 and 2
    and jsonb_typeof(source_ids -> 0) = 'string'
    and (source_ids ->> 0) ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$'
    and (
      jsonb_array_length(source_ids) = 1
      or (
        jsonb_typeof(source_ids -> 1) = 'string'
        and (source_ids ->> 1) ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$'
        and (source_ids ->> 0) < (source_ids ->> 1)
      )
    )
  ),
  methodology_id text not null check (length(methodology_id) between 1 and 160),
  reference_block text not null check (reference_block ~ '^(0|[1-9][0-9]{0,77})$'),
  reference_hash text not null check (reference_hash ~ '^0x[a-fA-F0-9]{64}$'),
  observed_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > observed_at),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  schema_version text not null check (schema_version = '1.0.0'),
  check (
    (environment = 'testnet' and chain_id = 46630)
    or (environment = 'mainnet' and chain_id = 4663)
  ),
  check (
    (
      status = 'unavailable'
      and payload ? 'reason'
      and payload - array['reason'] = '{}'::jsonb
      and jsonb_typeof(payload -> 'reason') = 'string'
      and payload ->> 'reason' in ('missing_quote', 'insufficient_history', 'provider_disagreement', 'stale', 'source_unavailable', 'unsupported')
    )
    or (
      status = 'available'
      and kind = 'holder_count'
      and payload ?& array['count', 'interpretation']
      and payload - array['count', 'interpretation'] = '{}'::jsonb
      and jsonb_typeof(payload -> 'count') = 'string'
      and jsonb_typeof(payload -> 'interpretation') = 'string'
      and payload ->> 'count' ~ '^(0|[1-9][0-9]{0,77})$'
      and payload ->> 'interpretation' = 'public_addresses_not_beneficial_or_official'
    )
    or (
      status = 'available'
      and kind in ('tvl', 'liquidity', 'price')
      and payload ?& array['amount', 'decimals', 'quoteAsset']
      and payload - array['amount', 'decimals', 'quoteAsset'] = '{}'::jsonb
      and jsonb_typeof(payload -> 'amount') = 'string'
      and jsonb_typeof(payload -> 'decimals') = 'number'
      and jsonb_typeof(payload -> 'quoteAsset') = 'string'
      and payload ->> 'amount' ~ '^(0|[1-9][0-9]{0,77})$'
      and payload ->> 'decimals' ~ '^(0|[1-9][0-9]{0,2})$'
      and (payload ->> 'decimals')::integer between 0 and 255
      and payload ->> 'quoteAsset' ~ '^0x[a-fA-F0-9]{40}$'
    )
    or (
      status = 'available'
      and kind = 'historical_performance'
      and payload ?& array['startAmount', 'endAmount', 'decimals', 'quoteAsset', 'periodStart', 'periodEnd']
      and payload - array['startAmount', 'endAmount', 'decimals', 'quoteAsset', 'periodStart', 'periodEnd'] = '{}'::jsonb
      and jsonb_typeof(payload -> 'startAmount') = 'string'
      and jsonb_typeof(payload -> 'endAmount') = 'string'
      and jsonb_typeof(payload -> 'decimals') = 'number'
      and jsonb_typeof(payload -> 'quoteAsset') = 'string'
      and jsonb_typeof(payload -> 'periodStart') = 'string'
      and jsonb_typeof(payload -> 'periodEnd') = 'string'
      and payload ->> 'startAmount' ~ '^(0|[1-9][0-9]{0,77})$'
      and payload ->> 'endAmount' ~ '^(0|[1-9][0-9]{0,77})$'
      and payload ->> 'decimals' ~ '^(0|[1-9][0-9]{0,2})$'
      and (payload ->> 'decimals')::integer between 0 and 255
      and payload ->> 'quoteAsset' ~ '^0x[a-fA-F0-9]{40}$'
      and (payload ->> 'periodStart')::timestamptz < (payload ->> 'periodEnd')::timestamptz
    )
  ),
  unique (environment, asset_id, kind, methodology_id, reference_block, reference_hash)
);

create index asset_directory_latest_idx
on asset_directory_observation (environment, asset_id, observed_at desc, observation_id desc);

create index asset_directory_state_idx
on asset_directory_observation (environment, state, asset_id);

create index asset_directory_search_idx
on asset_directory_observation (environment, lower(name), lower(symbol), lower(contract_address));

create index asset_directory_analytics_latest_idx
on asset_directory_analytics_observation (environment, asset_id, kind, observed_at desc, analytics_id desc);

create function reject_asset_directory_mutation() returns trigger language plpgsql as $$
begin
  raise exception 'Asset directory observations are immutable.';
end;
$$;

create trigger asset_directory_observation_immutable
before update or delete on asset_directory_observation
for each row execute function reject_asset_directory_mutation();

create trigger asset_directory_analytics_observation_immutable
before update or delete on asset_directory_analytics_observation
for each row execute function reject_asset_directory_mutation();
