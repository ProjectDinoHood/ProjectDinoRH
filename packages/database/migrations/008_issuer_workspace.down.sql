do $$
begin
  if exists (
    select 1
    from issuer_workspace_state
    where revision <> 0
      or state <> '{"templates":{},"templateHighWater":{},"workspaces":{},"bundles":{},"simulations":{}}'::jsonb
  ) then
    raise exception 'Refusing to remove non-empty issuer workspace state.';
  end if;
end
$$;

drop table issuer_workspace_state;
