begin;

lock table public_verification_moderation_signal in access exclusive mode;
lock table public_verification_moderation_signal_target in access exclusive mode;

do $$
begin
  if exists (select 1 from public_verification_moderation_signal)
    or exists (select 1 from public_verification_moderation_signal_target) then
    raise exception 'Refusing to remove public verification moderation signal records.';
  end if;
end;
$$;

drop trigger public_verification_moderation_signal_target_immutable on public_verification_moderation_signal_target;
drop trigger public_verification_moderation_signal_immutable on public_verification_moderation_signal;
drop function reject_public_verification_moderation_signal_mutation();
drop table public_verification_moderation_signal_target;
drop table public_verification_moderation_signal;

commit;
