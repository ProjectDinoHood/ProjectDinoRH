create table operational_slo_observation (
  id text primary key,
  service text not null check (service in ('api', 'database', 'worker')),
  outcome text not null check (outcome in ('met', 'missed', 'unavailable')),
  latency_bucket text not null check (
    latency_bucket in ('under_1s', 'under_5s', 'over_5s')
  ),
  sampled_at timestamptz not null,
  evidence_hash text not null check (evidence_hash ~ '^[a-f0-9]{64}$')
);

create table operational_incident (
  id text primary key,
  severity text not null check (severity in ('low', 'high', 'critical')),
  state text not null check (state in ('open', 'resolved')),
  opened_at timestamptz not null,
  resolved_at timestamptz,
  evidence_hash text not null check (evidence_hash ~ '^[a-f0-9]{64}$')
);

create table backup_restore_drill (
  id text primary key,
  backup_outcome text not null check (
    backup_outcome in ('passed', 'failed', 'unavailable')
  ),
  restore_outcome text not null check (
    restore_outcome in ('passed', 'failed', 'unavailable')
  ),
  verified_at timestamptz not null,
  evidence_hash text not null check (evidence_hash ~ '^[a-f0-9]{64}$')
);

create function reject_operational_evidence_mutation() returns trigger language plpgsql as $$
begin
  raise exception 'Operational evidence records are immutable.';
end
$$;

create trigger operational_slo_observation_immutable
before update or delete on operational_slo_observation
for each row execute function reject_operational_evidence_mutation();

create trigger operational_incident_immutable
before update or delete on operational_incident
for each row execute function reject_operational_evidence_mutation();

create trigger backup_restore_drill_immutable
before update or delete on backup_restore_drill
for each row execute function reject_operational_evidence_mutation();
