create table notification_outbox (
  id text primary key check (id ~ '^notification:[a-f0-9]{64}$'),
  alert_id text not null unique references alert(id) on delete restrict,
  schema_version smallint not null check (schema_version = 1),
  payload jsonb not null,
  payload_sha256 text not null check (payload_sha256 ~ '^[a-f0-9]{64}$'),
  enqueued_at timestamptz not null,
  check (payload ->> 'id' = id),
  check (payload ->> 'schemaVersion' = '1')
);

create function reject_notification_outbox_mutation() returns trigger language plpgsql as $$
begin
  raise exception 'Notification outbox records are immutable.';
end
$$;

create trigger notification_outbox_immutable
before update or delete on notification_outbox
for each row execute function reject_notification_outbox_mutation();
