create table public_verification_challenge (
  id text primary key check (id ~ '^challenge:[a-f0-9]{64}$'),
  finding_id text not null references public_verification_finding(id) on delete restrict,
  challenger_ref text not null check (
    length(challenger_ref) between 1 and 160
    and challenger_ref ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]*$'
  ),
  reason_code text not null check (
    reason_code in ('conflicting_public_evidence', 'material_public_evidence_omitted')
  ),
  policy_version text not null check (
    policy_version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'
  ),
  challenged_at timestamptz not null,
  evidence_hash text not null check (evidence_hash ~ '^[a-f0-9]{64}$'),
  evidence_count integer not null check (evidence_count between 1 and 20),
  unique (id, finding_id)
);

create table public_verification_challenge_evidence (
  challenge_id text not null references public_verification_challenge(id) on delete restrict,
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
  primary key (challenge_id, evidence_id),
  unique (challenge_id, ordinal)
);

create function reject_public_verification_challenge_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'Public verification challenge records are immutable.';
end;
$$;

create trigger public_verification_challenge_immutable
before update or delete on public_verification_challenge
for each row execute function reject_public_verification_challenge_mutation();

create trigger public_verification_challenge_evidence_immutable
before update or delete on public_verification_challenge_evidence
for each row execute function reject_public_verification_challenge_mutation();
