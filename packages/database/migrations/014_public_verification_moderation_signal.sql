create table public_verification_moderation_signal (
  id text primary key check (id ~ '^moderation-signal:[a-f0-9]{64}$'),
  finding_id text not null references public_verification_finding(id) on delete restrict,
  reporter_ref text not null check (
    length(reporter_ref) between 1 and 160
    and reporter_ref ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]*$'
  ),
  reason_code text not null check (
    reason_code in ('spam_or_duplicate', 'harassment_or_doxxing_risk', 'private_data_exposure_risk', 'manipulation_indicator')
  ),
  policy_version text not null check (
    policy_version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'
  ),
  signaled_at timestamptz not null,
  signal_hash text not null check (signal_hash ~ '^[a-f0-9]{64}$'),
  target_count integer not null check (target_count between 1 and 20),
  unique (id, finding_id)
);

create table public_verification_moderation_signal_target (
  moderation_signal_id text not null,
  finding_id text not null,
  evidence_id text not null check (evidence_id ~ '^evidence:[a-f0-9]{64}$'),
  ordinal integer not null check (ordinal between 0 and 19),
  foreign key (moderation_signal_id, finding_id)
    references public_verification_moderation_signal(id, finding_id)
    on delete restrict,
  foreign key (finding_id, evidence_id)
    references public_verification_evidence(finding_id, evidence_id)
    on delete restrict,
  primary key (moderation_signal_id, evidence_id),
  unique (moderation_signal_id, ordinal)
);

create function reject_public_verification_moderation_signal_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'Public verification moderation signal records are immutable.';
end;
$$;

create trigger public_verification_moderation_signal_immutable
before update or delete on public_verification_moderation_signal
for each row execute function reject_public_verification_moderation_signal_mutation();

create trigger public_verification_moderation_signal_target_immutable
before update or delete on public_verification_moderation_signal_target
for each row execute function reject_public_verification_moderation_signal_mutation();
