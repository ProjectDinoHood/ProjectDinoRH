begin;

lock table public_verification_correction in access exclusive mode;
lock table public_verification_correction_target in access exclusive mode;
lock table public_verification_correction_evidence in access exclusive mode;

do $$
begin
  if exists (select 1 from public_verification_correction)
    or exists (select 1 from public_verification_correction_target)
    or exists (select 1 from public_verification_correction_evidence) then
    raise exception 'Refusing to remove public verification correction records.';
  end if;
end;
$$;

drop trigger public_verification_correction_evidence_immutable on public_verification_correction_evidence;
drop trigger public_verification_correction_target_immutable on public_verification_correction_target;
drop trigger public_verification_correction_immutable on public_verification_correction;
drop function reject_public_verification_correction_mutation();
drop table public_verification_correction_evidence;
drop table public_verification_correction_target;
drop table public_verification_correction;

commit;
