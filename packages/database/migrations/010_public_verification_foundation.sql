create table public_verification_finding (
  id text primary key check (id ~ '^finding:[a-f0-9]{64}$'),
  submitter_ref text not null check (
    length(submitter_ref) between 1 and 160
    and submitter_ref ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]*$'
  ),
  type text not null check (type in ('source_conflict', 'manifest_mismatch', 'onchain_discrepancy', 'document_inconsistency')),
  summary_code text not null check (summary_code in ('conflicting_public_source', 'manifest_digest_mismatch')),
  policy_version text not null check (
    policy_version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'
  ),
  state text not null check (state = 'open'),
  opened_at timestamptz not null,
  evidence_hash text not null check (evidence_hash ~ '^[a-f0-9]{64}$'),
  evidence_count integer not null check (evidence_count between 1 and 20)
);

create table public_verification_evidence (
  finding_id text not null references public_verification_finding(id) on delete restrict,
  evidence_id text not null check (evidence_id ~ '^evidence:[a-f0-9]{64}$'),
  ordinal integer not null check (ordinal between 0 and 19),
  category text not null check (category in ('chain_state', 'signed_manifest', 'public_document', 'public_official_statement')),
  source_ref text not null check (
    length(source_ref) between 1 and 160
    and source_ref ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]*$'
  ),
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  published_at timestamptz not null,
  evidence_hash text not null check (evidence_hash ~ '^[a-f0-9]{64}$'),
  primary key (finding_id, evidence_id),
  unique (finding_id, ordinal)
);

create function reject_public_verification_mutation() returns trigger language plpgsql as $$
begin
  raise exception 'Public verification records are immutable.';
end;
$$;

create trigger public_verification_finding_immutable
before update or delete on public_verification_finding
for each row execute function reject_public_verification_mutation();

create trigger public_verification_evidence_immutable
before update or delete on public_verification_evidence
for each row execute function reject_public_verification_mutation();
