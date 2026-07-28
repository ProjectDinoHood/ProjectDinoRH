create table uniswap_swap_cursor (
  chain_id integer primary key check (chain_id > 0),
  next_block bigint not null check (next_block >= 0),
  anchor_block bigint,
  anchor_hash text,
  updated_at timestamptz not null,
  check (
    (next_block = 0 and anchor_block is null and anchor_hash is null)
    or (
      next_block > 0
      and anchor_block = next_block - 1
      and anchor_hash ~ '^0x[a-fA-F0-9]{64}$'
    )
  )
);
create table uniswap_swap_event (
  chain_id integer not null check (chain_id > 0),
  asset_id text not null check (asset_id ~ '^0x[a-fA-F0-9]{64}$'),
  pool_address text not null check (pool_address ~ '^0x[a-fA-F0-9]{40}$'),
  transaction_hash text not null check (
    transaction_hash ~ '^0x[a-fA-F0-9]{64}$'
  ),
  log_index integer not null check (log_index >= 0),
  block_number bigint not null check (block_number >= 0),
  block_hash text not null check (block_hash ~ '^0x[a-fA-F0-9]{64}$'),
  block_time timestamptz not null,
  stock_token_volume numeric(78, 18) not null check (stock_token_volume >= 0),
  usdg_volume numeric(78, 18) not null check (usdg_volume >= 0),
  stock_token_price_usdg numeric(78, 18) not null check (
    stock_token_price_usdg >= 0
  ),
  primary key (chain_id, transaction_hash, log_index)
);

create index uniswap_swap_event_asset_time_idx
  on uniswap_swap_event (chain_id, asset_id, block_time);

create index uniswap_swap_event_block_idx
  on uniswap_swap_event (chain_id, block_number);

create table uniswap_pool_snapshot (
  chain_id integer not null check (chain_id > 0),
  asset_id text not null check (asset_id ~ '^0x[a-fA-F0-9]{64}$'),
  pool_address text not null check (pool_address ~ '^0x[a-fA-F0-9]{40}$'),
  block_number bigint not null check (block_number >= 0),
  block_hash text not null check (block_hash ~ '^0x[a-fA-F0-9]{64}$'),
  block_time timestamptz not null,
  observed_at timestamptz not null,
  stock_token_price_usdg numeric(78, 18) not null check (
    stock_token_price_usdg >= 0
  ),
  active_liquidity_raw numeric(78, 0) not null check (
    active_liquidity_raw >= 0
  ),
  stock_token_locked numeric(78, 18) not null check (
    stock_token_locked >= 0
  ),
  usdg_locked numeric(78, 18) not null check (usdg_locked >= 0),
  primary key (chain_id, asset_id)
);
