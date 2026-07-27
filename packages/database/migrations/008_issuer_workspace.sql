create table issuer_workspace_state (
  aggregate_id text primary key check (aggregate_id = 'gate-b-issuance'),
  revision bigint not null check (revision >= 0),
  state jsonb not null check (jsonb_typeof(state) = 'object')
);

insert into issuer_workspace_state (aggregate_id, revision, state)
values (
  'gate-b-issuance',
  0,
  '{"templates":{},"templateHighWater":{},"workspaces":{},"bundles":{},"simulations":{}}'::jsonb
);
