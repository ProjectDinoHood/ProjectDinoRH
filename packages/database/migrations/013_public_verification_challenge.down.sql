begin;

lock table public_verification_challenge in access exclusive mode;
lock table public_verification_challenge_evidence in access exclusive mode;

do $$
begin
  if exists (select 1 from public_verification_challenge)
    or exists (select 1 from public_verification_challenge_evidence) then
    raise exception 'Refusing to remove public verification challenge records.';
  end if;
end;
$$;

drop trigger public_verification_challenge_evidence_immutable on public_verification_challenge_evidence;
drop trigger public_verification_challenge_immutable on public_verification_challenge;
drop function reject_public_verification_challenge_mutation();
drop table public_verification_challenge_evidence;
drop table public_verification_challenge;

commit;
