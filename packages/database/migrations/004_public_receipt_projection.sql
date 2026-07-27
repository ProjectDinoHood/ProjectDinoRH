alter table receipt
  add column asset_deltas jsonb not null default '[]'::jsonb,
  add column payment_deltas jsonb not null default '[]'::jsonb,
  add column policy_reference_id text,
  add column record_status text not null default 'not_configured',
  add column source text not null default 'observed_onchain';

alter table receipt
  add constraint receipt_asset_deltas_array
    check (jsonb_typeof(asset_deltas) = 'array'),
  add constraint receipt_payment_deltas_array
    check (jsonb_typeof(payment_deltas) = 'array'),
  add constraint receipt_record_status
    check (record_status in (
      'not_configured', 'pending', 'matched', 'mismatched', 'unavailable'
    )),
  add constraint receipt_source
    check (source = 'observed_onchain');
