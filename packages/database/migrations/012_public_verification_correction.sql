create table public_verification_correction (
  id text primary key check (id ~ '^correction:[a-f0-9]{64}$'),
  finding_id text not null references public_verification_finding(id) on delete restrict,
  proposer_ref text not null check (
    length(proposer_ref) between 1 and 160
    and proposer_ref ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]*$'
  ),
  policy_version text not null check (
    policy_version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'
  ),
  proposed_at timestamptz not null,
  evidence_hash text not null check (evidence_hash ~ '^[a-f0-9]{64}$'),
  target_count integer not null check (target_count between 1 and 20),
  replacement_evidence_count integer not null check (replacement_evidence_count between 1 and 20),
  unique (id, finding_id)
);

create table public_verification_correction_target (
  correction_id text not null,
  finding_id text not null,
  evidence_id text not null check (evidence_id ~ '^evidence:[a-f0-9]{64}$'),
  ordinal integer not null check (ordinal between 0 and 19),
  primary key (correction_id, evidence_id),
  unique (correction_id, ordinal),
  foreign key (correction_id, finding_id)
    references public_verification_correction(id, finding_id) on delete restrict,
  foreign key (finding_id, evidence_id)
    references public_verification_evidence(finding_id, evidence_id) on delete restrict
);

create table public_verification_correction_evidence (
  correction_id text not null references public_verification_correction(id) on delete restrict,
  evidence_id text not null check (evidence_id ~ '^evidence:[a-f0-9]{64}$'),
  ordinal integer not null check (ordinal between 0 and 19),
  category text not null check (
    category in ('chain_state', 'signed_manifest', 'public_document', 'public_official_statement')
  ),
  source_ref text not null check (
    length(source_ref) between 1 and 160
    and source_ref ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]*$'
  ),
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  published_at timestamptz not null,
  evidence_hash text not null check (evidence_hash ~ '^[a-f0-9]{64}$'),
  primary key (correction_id, evidence_id),
  unique (correction_id, ordinal)
);

create function reject_public_verification_correction_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'Public verification correction records are immutable.';
end;
$$;

create trigger public_verification_correction_immutable
before update or delete on public_verification_correction
for each row execute function reject_public_verification_correction_mutation();

create trigger public_verification_correction_target_immutable
before update or delete on public_verification_correction_target
for each row execute function reject_public_verification_correction_mutation();

create trigger public_verification_correction_evidence_immutable
before update or delete on public_verification_correction_evidence
for each row execute function reject_public_verification_correction_mutation();
