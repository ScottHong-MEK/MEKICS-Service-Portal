-- 결재(상신·검토·승인)는 처리완료(Closed) 건만 가능
create or replace function public.service_case_require_closed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.qa_status in ('pending','reviewed','approved')
     and (tg_op = 'INSERT' or new.qa_status is distinct from old.qa_status)
     and coalesce(new.status,'') <> 'Closed' then
    raise exception '처리완료되지 않은 서비스 건은 결재를 진행할 수 없습니다. 먼저 처리 결과를 입력하고 처리완료로 저장해 주세요.';
  end if;
  return new;
end $$;
revoke execute on function public.service_case_require_closed() from public, anon, authenticated;
drop trigger if exists trg_require_closed_for_qa on public.service_cases;
create trigger trg_require_closed_for_qa before insert or update on public.service_cases
  for each row execute function public.service_case_require_closed();
