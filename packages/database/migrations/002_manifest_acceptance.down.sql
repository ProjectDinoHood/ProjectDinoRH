begin;

lock table manifest_acceptance in access exclusive mode;

do $$
begin
  if exists (select 1 from manifest_acceptance) then
    raise exception 'retained public evidence exists';
  end if;
end
$$;

drop table if exists manifest_acceptance;

commit;
