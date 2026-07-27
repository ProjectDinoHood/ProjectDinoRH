begin;

lock table economic_plan_step_state in access exclusive mode;
lock table economic_transaction_observation in access exclusive mode;
lock table economic_log_projection in access exclusive mode;
lock table economic_projection_checkpoint in access exclusive mode;
lock table economic_projection_checkpoint_history in access exclusive mode;

do $$
begin
  if exists (select 1 from economic_transaction_observation)
    or exists (select 1 from economic_log_projection)
    or exists (select 1 from economic_projection_checkpoint_history) then
    raise exception 'Refusing to remove retained economic projection evidence.';
  end if;
end;
$$;

drop trigger economic_projection_checkpoint_history_immutable on economic_projection_checkpoint_history;
drop trigger economic_log_projection_immutable on economic_log_projection;
drop trigger economic_transaction_observation_immutable on economic_transaction_observation;
drop function reject_economic_projection_mutation();
drop table economic_projection_checkpoint_history;
drop table economic_projection_checkpoint;
drop table economic_log_projection;
drop table economic_transaction_observation;
drop table economic_plan_step_state;

commit;
