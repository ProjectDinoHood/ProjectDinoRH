create table public_verification_response (
  id text primary key check (id ~ '^response:[a-f0-9]{64}$'),
  finding_id text not null references public_verification_finding(id) on delete restrict,
  responder_ref text not null check (
    length(responder_ref) between 1 and 160
    and responder_ref ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]*$'
  ),
  kind text not null check (
    kind in ('acknowledgement', 'evidence_submission')
  ),
  policy_version text not null check (
    policy_version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'
  ),
  responded_at timestamptz not null,
  evidence_hash text not null check (evidence_hash ~ '^[a-f0-9]{64}$'),
  evidence_count integer not null check (evidence_count between 1 and 20)
);

create table public_verification_response_evidence (
  response_id text not null references public_verification_response(id) on delete restrict,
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
  primary key (response_id, evidence_id),
  unique (response_id, ordinal)
);

create function reject_public_verification_response_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'Public verification response records are immutable.';
end;
$$;

create trigger public_verification_response_immutable
before update or delete on public_verification_response
for each row execute function reject_public_verification_response_mutation();

create trigger public_verification_response_evidence_immutable
before update or delete on public_verification_response_evidence
for each row execute function reject_public_verification_response_mutation();
