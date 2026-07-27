begin;

lock table public_verification_response in access exclusive mode;
lock table public_verification_response_evidence in access exclusive mode;

do $$
begin
  if exists (select 1 from public_verification_response)
    or exists (select 1 from public_verification_response_evidence) then
    raise exception 'Refusing to remove public verification response records.';
  end if;
end;
$$;

drop trigger public_verification_response_evidence_immutable on public_verification_response_evidence;
drop trigger public_verification_response_immutable on public_verification_response;
drop function reject_public_verification_response_mutation();
drop table public_verification_response_evidence;
drop table public_verification_response;

commit;
