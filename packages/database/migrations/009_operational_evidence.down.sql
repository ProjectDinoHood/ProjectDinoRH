do $$
begin
  if exists (select 1 from operational_slo_observation)
    or exists (select 1 from operational_incident)
    or exists (select 1 from backup_restore_drill) then
    raise exception 'Refusing to remove operational evidence.';
  end if;
end
$$;

drop trigger operational_slo_observation_immutable on operational_slo_observation;
drop trigger operational_incident_immutable on operational_incident;
drop trigger backup_restore_drill_immutable on backup_restore_drill;
drop function reject_operational_evidence_mutation();
drop table operational_slo_observation;
drop table operational_incident;
drop table backup_restore_drill;
