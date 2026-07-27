do $$
begin
  if exists (select 1 from alert_acknowledgement)
    or exists (select 1 from audit_event where schema_version = 1) then
    raise exception 'Refusing to remove append-only operations security evidence.';
  end if;
end
$$;

drop trigger audit_acknowledgement_link on audit_event;
drop function verify_audit_acknowledgement_link();
drop trigger acknowledgement_audit_link on alert_acknowledgement;
drop function verify_acknowledgement_link();
drop trigger alert_ack_transition_link on alert;
drop function verify_alert_ack_transition();
drop trigger alert_lifecycle_guard on alert;
drop function guard_alert_lifecycle();
drop trigger alert_acknowledgement_immutable on alert_acknowledgement;
drop table alert_acknowledgement;
drop trigger audit_event_version_guard on audit_event;
drop trigger audit_event_immutable on audit_event;
drop function reject_legacy_audit_insert();
drop function reject_operations_mutation();
alter table audit_event drop constraint audit_event_versioned_shape;
drop index audit_event_request_id_idx;
alter table audit_event
  drop column request_id,
  drop column after_sha256,
  drop column before_sha256,
  drop column actor_ref,
  drop column schema_version;
alter table alert drop column version;
