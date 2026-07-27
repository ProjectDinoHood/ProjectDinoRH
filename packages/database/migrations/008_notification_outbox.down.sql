do $$
begin
  if exists (select 1 from notification_outbox) then
    raise exception 'Refusing to remove notification outbox evidence.';
  end if;
end
$$;

drop trigger notification_outbox_immutable on notification_outbox;
drop function reject_notification_outbox_mutation();
drop table notification_outbox;
