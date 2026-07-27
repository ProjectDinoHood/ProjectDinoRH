create table manifest_acceptance (
  manifest_kind text not null check (manifest_kind in ('asset', 'policy', 'capability')),
  subject_id text not null,
  manifest_id text not null,
  publisher_id text not null,
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  payload_sha256 text not null check (payload_sha256 ~ '^[a-f0-9]{64}$'),
  signature_algorithm text not null check (signature_algorithm = 'Ed25519'),
  signer_key_id text not null,
  signature text not null,
  payload jsonb not null,
  accepted_at timestamptz not null default now(),
  primary key (manifest_kind, subject_id),
  check (expires_at > issued_at)
);
