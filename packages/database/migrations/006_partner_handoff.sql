create table partner_handoff (
  handoff_id text primary key,
  tenant_id text not null,
  partner_id text not null,
  offering_id text not null,
  opaque_session_id text not null,
  partner_origin text not null,
  state_token_sha256 text not null check (state_token_sha256 ~ '^[a-f0-9]{64}$'),
  callback_key_id text not null,
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  status text not null check (
    status in (
      'prepared', 'redirected', 'completed', 'declined', 'cancelled',
      'unavailable', 'expired'
    )
  ),
  redirected_at timestamptz,
  unavailable_at timestamptz,
  expired_at timestamptz,
  callback_nonce text,
  callback_issued_at timestamptz,
  callback_expires_at timestamptz,
  payload_sha256 text check (
    payload_sha256 is null or payload_sha256 ~ '^[a-f0-9]{64}$'
  ),
  signer_key_id text,
  opaque_partner_reference text,
  mode text not null check (mode = 'local_synthetic'),
  production_enabled boolean not null check (production_enabled = false),
  check (
    expires_at > issued_at
    and expires_at <= issued_at + interval '15 minutes'
  ),
  check (
    (
      status = 'prepared'
      and redirected_at is null
      and unavailable_at is null
      and expired_at is null
      and callback_nonce is null
      and callback_issued_at is null
      and callback_expires_at is null
      and payload_sha256 is null
      and signer_key_id is null
      and opaque_partner_reference is null
    )
    or (
      status = 'redirected'
      and redirected_at is not null
      and redirected_at >= issued_at
      and redirected_at < expires_at
      and unavailable_at is null
      and expired_at is null
      and callback_nonce is null
      and callback_issued_at is null
      and callback_expires_at is null
      and payload_sha256 is null
      and signer_key_id is null
      and opaque_partner_reference is null
    )
    or (
      status in ('completed', 'declined', 'cancelled')
      and redirected_at is not null
      and redirected_at >= issued_at
      and redirected_at < expires_at
      and unavailable_at is null
      and expired_at is null
      and callback_nonce is not null
      and callback_issued_at is not null
      and callback_issued_at >= issued_at
      and callback_expires_at is not null
      and callback_expires_at > callback_issued_at
      and callback_expires_at <= expires_at
      and callback_expires_at <= callback_issued_at + interval '15 minutes'
      and payload_sha256 is not null
      and signer_key_id is not null
      and signer_key_id = callback_key_id
      and (
        (status = 'completed' and opaque_partner_reference is not null)
        or (status in ('declined', 'cancelled') and opaque_partner_reference is null)
      )
    )
    or (
      status = 'unavailable'
      and (redirected_at is null or (
        redirected_at >= issued_at and redirected_at < expires_at
      ))
      and unavailable_at is not null
      and unavailable_at >= issued_at
      and unavailable_at < expires_at
      and expired_at is null
      and callback_nonce is null
      and callback_issued_at is null
      and callback_expires_at is null
      and payload_sha256 is null
      and signer_key_id is null
      and opaque_partner_reference is null
    )
    or (
      status = 'expired'
      and (redirected_at is null or (
        redirected_at >= issued_at and redirected_at < expires_at
      ))
      and unavailable_at is null
      and expired_at is not null
      and expired_at >= expires_at
      and callback_nonce is null
      and callback_issued_at is null
      and callback_expires_at is null
      and payload_sha256 is null
      and signer_key_id is null
      and opaque_partner_reference is null
    )
  )
);

create table partner_callback_nonce (
  partner_id text not null,
  signer_key_id text not null,
  callback_nonce text not null,
  handoff_id text not null references partner_handoff(handoff_id),
  payload_sha256 text not null check (payload_sha256 ~ '^[a-f0-9]{64}$'),
  consumed_at timestamptz not null default now(),
  primary key (partner_id, signer_key_id, callback_nonce),
  unique (handoff_id)
);
