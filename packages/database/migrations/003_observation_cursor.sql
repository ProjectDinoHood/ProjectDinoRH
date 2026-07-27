create table observation_cursor (
  network_id text primary key references network(id),
  next_block bigint not null check (next_block >= 0),
  anchor_block bigint,
  anchor_hash text,
  updated_at timestamptz not null,
  check (
    (next_block = 0 and anchor_block is null and anchor_hash is null)
    or
    (
      next_block > 0
      and anchor_block = next_block - 1
      and anchor_hash ~ '^0x[a-fA-F0-9]{64}$'
    )
  )
);
