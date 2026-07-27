begin;

lock table public_verification_finding in access exclusive mode;
lock table public_verification_evidence in access exclusive mode;

do $$
begin
  if exists (select 1 from public_verification_finding)
    or exists (select 1 from public_verification_evidence) then
    raise exception 'Refusing to remove public verification records.';
  end if;
end;
$$;

drop trigger public_verification_evidence_immutable on public_verification_evidence;
drop trigger public_verification_finding_immutable on public_verification_finding;
drop function reject_public_verification_mutation();
drop table public_verification_evidence;
drop table public_verification_finding;

commit;
