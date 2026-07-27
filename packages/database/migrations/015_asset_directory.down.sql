begin;

lock table asset_directory_observation in access exclusive mode;
lock table asset_directory_analytics_observation in access exclusive mode;

do $$
begin
  if exists (select 1 from asset_directory_observation)
    or exists (select 1 from asset_directory_analytics_observation) then
    raise exception 'Refusing to remove retained asset directory observations.';
  end if;
end;
$$;

drop trigger asset_directory_analytics_observation_immutable on asset_directory_analytics_observation;
drop trigger asset_directory_observation_immutable on asset_directory_observation;
drop function reject_asset_directory_mutation();
drop table asset_directory_analytics_observation;
drop table asset_directory_observation;

commit;
