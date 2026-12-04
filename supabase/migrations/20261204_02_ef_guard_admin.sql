-- 2026-12-04 초도불량 판정: 관리자(hq_admin)도 판정 가능 (결재 가드와 같은 마스터 규칙)
create or replace function public.service_case_ef_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare approver boolean := public.my_role() = 'hq_admin' or public.is_qa_approver();
begin
  if new.country_code is not null then
    new.country_code := nullif(upper(trim(new.country_code)), '');
  end if;

  if not new.early_failure then
    new.ef_status := 'none'; new.ef_decided_by := null; new.ef_decided_at := null; new.ef_comment := null;
    return new;
  end if;

  if not approver then
    if tg_op = 'INSERT' then
      new.ef_status := 'pending'; new.ef_decided_by := null; new.ef_decided_at := null; new.ef_comment := null;
    else
      if old.early_failure then
        new.ef_status := old.ef_status; new.ef_decided_by := old.ef_decided_by;
        new.ef_decided_at := old.ef_decided_at; new.ef_comment := old.ef_comment;
      else
        new.ef_status := 'pending'; new.ef_decided_by := null; new.ef_decided_at := null; new.ef_comment := null;
      end if;
    end if;
  else
    if new.ef_status = 'none' then new.ef_status := 'pending'; end if;
    if new.ef_status in ('approved','rejected')
       and (tg_op = 'INSERT' or old.ef_status is distinct from new.ef_status) then
      new.ef_decided_by := auth.uid(); new.ef_decided_at := now();
    elsif new.ef_status = 'pending' then
      new.ef_decided_by := null; new.ef_decided_at := null;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.service_case_ef_guard() from public, anon, authenticated;
