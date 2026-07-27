do $$
begin
  if exists (select 1 from alert where status <> 'open') then
    raise exception 'Migration 007 requires legacy alerts to remain open.';
  end if;
end
$$;

alter table alert
  add column version integer not null default 0
  check (version between 0 and 2147483647);

alter table audit_event
  add column schema_version smallint not null default 0,
  add column actor_ref text,
  add column before_sha256 text,
  add column after_sha256 text,
  add column request_id uuid,
  add constraint audit_event_versioned_shape check (
    (schema_version = 0 and actor_ref is null and before_sha256 is null
      and after_sha256 is null and request_id is null)
    or
    (schema_version = 1
      and actor_ref is not null
      and actor_ref ~ '^ops:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      and action = 'alert.acknowledged'
      and subject_type = 'alert'
      and outcome = 'accepted'
      and before_sha256 is not null
      and before_sha256 ~ '^[a-f0-9]{64}$'
      and after_sha256 is not null
      and after_sha256 ~ '^[a-f0-9]{64}$'
      and request_id is not null
      and id = 'audit:' || request_id::text
      and correlation_id = request_id::text)
  );

alter table audit_event alter column schema_version drop default;

create unique index audit_event_request_id_idx
  on audit_event (request_id) where schema_version = 1;

create table alert_acknowledgement (
  id text primary key,
  alert_id text not null unique references alert(id) on delete restrict,
  request_id uuid not null unique,
  actor_ref text not null check (
    actor_ref ~ '^ops:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  ),
  reason_family text not null check (reason_family in (
    'investigation_started', 'mitigation_in_progress',
    'known_condition', 'duplicate_alert'
  )),
  expected_version integer not null check (expected_version between 0 and 2147483646),
  resulting_version integer not null check (resulting_version = expected_version + 1),
  acknowledged_at timestamptz not null,
  input_sha256 text not null check (input_sha256 ~ '^[a-f0-9]{64}$'),
  before_sha256 text not null check (before_sha256 ~ '^[a-f0-9]{64}$'),
  after_sha256 text not null check (after_sha256 ~ '^[a-f0-9]{64}$'),
  audit_event_id text not null unique references audit_event(id) on delete restrict,
  check (id = 'ack:' || request_id::text),
  check (audit_event_id = 'audit:' || request_id::text)
);

create function reject_operations_mutation() returns trigger language plpgsql as $$
begin
  raise exception 'Operations security records are append-only.';
end
$$;

create trigger audit_event_immutable
before update or delete on audit_event
for each row execute function reject_operations_mutation();

create trigger alert_acknowledgement_immutable
before update or delete on alert_acknowledgement
for each row execute function reject_operations_mutation();

create function reject_legacy_audit_insert() returns trigger language plpgsql as $$
begin
  if new.schema_version <> 1 then
    raise exception 'New audit events require schema version 1.';
  end if;
  return new;
end
$$;

create trigger audit_event_version_guard
before insert on audit_event
for each row execute function reject_legacy_audit_insert();

create function guard_alert_lifecycle() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'open'
      and new.version = 0
      and new.acknowledged_at is null
      and new.resolved_at is null then
      return new;
    end if;
    raise exception 'Invalid initial alert lifecycle state.';
  end if;

  if tg_op = 'DELETE' then
    raise exception 'Alerts with operational history cannot be deleted.';
  end if;

  if old.status = 'open'
    and new.status = 'acknowledged'
    and new.version = old.version + 1
    and old.acknowledged_at is null
    and new.acknowledged_at is not null
    and new.acknowledged_at >= old.opened_at
    and new.id = old.id
    and new.network_id = old.network_id
    and new.asset_id is not distinct from old.asset_id
    and new.type = old.type
    and new.severity = old.severity
    and new.evidence_event_id is not distinct from old.evidence_event_id
    and new.opened_at = old.opened_at
    and new.resolved_at is not distinct from old.resolved_at then
    return new;
  end if;

  raise exception 'Invalid alert lifecycle mutation.';
end
$$;

create trigger alert_lifecycle_guard
before insert or update or delete on alert
for each row execute function guard_alert_lifecycle();

create function verify_alert_ack_transition() returns trigger language plpgsql as $$
declare
  matching_rows integer;
begin
  select count(*) into matching_rows
  from alert_acknowledgement acknowledgement
  join audit_event event on event.id = acknowledgement.audit_event_id
  where acknowledgement.alert_id = new.id
    and acknowledgement.resulting_version = new.version
    and acknowledgement.acknowledged_at = new.acknowledged_at
    and event.schema_version = 1
    and event.action = 'alert.acknowledged'
    and event.subject_type = 'alert'
    and event.subject_id = new.id
    and event.outcome = 'accepted'
    and event.actor_ref = acknowledgement.actor_ref
    and event.request_id = acknowledgement.request_id
    and event.correlation_id = acknowledgement.request_id::text
    and event.occurred_at = acknowledgement.acknowledged_at
    and event.before_sha256 = acknowledgement.before_sha256
    and event.after_sha256 = acknowledgement.after_sha256;
  if matching_rows <> 1 then
    raise exception 'Alert acknowledgement linkage is incomplete.';
  end if;
  return null;
end
$$;

create constraint trigger alert_ack_transition_link
after update on alert
deferrable initially deferred
for each row execute function verify_alert_ack_transition();

create function verify_acknowledgement_link() returns trigger language plpgsql as $$
declare
  matching_rows integer;
begin
  select count(*) into matching_rows
  from alert current_alert
  join audit_event event on event.id = new.audit_event_id
  where current_alert.id = new.alert_id
    and current_alert.status = 'acknowledged'
    and current_alert.version = new.resulting_version
    and current_alert.acknowledged_at = new.acknowledged_at
    and event.schema_version = 1
    and event.action = 'alert.acknowledged'
    and event.subject_type = 'alert'
    and event.subject_id = new.alert_id
    and event.outcome = 'accepted'
    and event.actor_ref = new.actor_ref
    and event.request_id = new.request_id
    and event.correlation_id = new.request_id::text
    and event.occurred_at = new.acknowledged_at
    and event.before_sha256 = new.before_sha256
    and event.after_sha256 = new.after_sha256;
  if matching_rows <> 1 then
    raise exception 'Acknowledgement audit linkage is invalid.';
  end if;
  return null;
end
$$;

create constraint trigger acknowledgement_audit_link
after insert on alert_acknowledgement
deferrable initially deferred
for each row execute function verify_acknowledgement_link();

create function verify_audit_acknowledgement_link() returns trigger language plpgsql as $$
declare
  matching_rows integer;
begin
  select count(*) into matching_rows
  from alert_acknowledgement acknowledgement
  join alert current_alert on current_alert.id = acknowledgement.alert_id
  where acknowledgement.audit_event_id = new.id
    and current_alert.id = new.subject_id
    and current_alert.status = 'acknowledged'
    and acknowledgement.resulting_version = current_alert.version
    and current_alert.acknowledged_at = acknowledgement.acknowledged_at
    and new.schema_version = 1
    and new.action = 'alert.acknowledged'
    and new.subject_type = 'alert'
    and new.outcome = 'accepted'
    and acknowledgement.actor_ref = new.actor_ref
    and acknowledgement.request_id = new.request_id
    and new.correlation_id = acknowledgement.request_id::text
    and acknowledgement.acknowledged_at = new.occurred_at
    and acknowledgement.before_sha256 = new.before_sha256
    and acknowledgement.after_sha256 = new.after_sha256;
  if matching_rows <> 1 then
    raise exception 'Audit acknowledgement linkage is invalid.';
  end if;
  return null;
end
$$;

create constraint trigger audit_acknowledgement_link
after insert on audit_event
deferrable initially deferred
for each row execute function verify_audit_acknowledgement_link();
