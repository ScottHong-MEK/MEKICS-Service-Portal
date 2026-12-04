-- =====================================================================
-- 2026-12-04 품질보증 판단 기록 (심사 대비)
--  * 환자 위해 여부: none(없음) / possible(가능성 있음) / occurred(발생)
--  * 부작용(안정성 정보) 보고 대상 여부: yes(대상) / no(비대상)
--  * 판단 근거, 판단자·일시 (자동 기록)
--  * 입력·수정은 결재권자(품질보증그룹)와 관리자만
-- =====================================================================
alter table public.service_cases
  add column if not exists patient_harm varchar check (patient_harm in ('none','possible','occurred')),
  add column if not exists reportable   varchar check (reportable in ('yes','no')),
  add column if not exists risk_basis   text,
  add column if not exists risk_by      uuid,
  add column if not exists risk_at      timestamptz;

create or replace function public.service_case_risk_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare approver boolean := public.my_role() = 'hq_admin' or public.is_qa_approver();
begin
  if tg_op = 'INSERT' then
    if not approver then
      new.patient_harm := null; new.reportable := null; new.risk_basis := null;
    end if;
    if new.patient_harm is not null or new.reportable is not null or new.risk_basis is not null then
      new.risk_by := auth.uid(); new.risk_at := now();
    else
      new.risk_by := null; new.risk_at := null;
    end if;
    return new;
  end if;

  if not approver then
    new.patient_harm := old.patient_harm; new.reportable := old.reportable; new.risk_basis := old.risk_basis;
    new.risk_by := old.risk_by; new.risk_at := old.risk_at;
  elsif new.patient_harm is distinct from old.patient_harm
     or new.reportable is distinct from old.reportable
     or new.risk_basis is distinct from old.risk_basis then
    new.risk_by := auth.uid(); new.risk_at := now();
  else
    new.risk_by := old.risk_by; new.risk_at := old.risk_at;
  end if;
  return new;
end $$;
revoke execute on function public.service_case_risk_guard() from public, anon, authenticated;

drop trigger if exists service_case_risk_guard on public.service_cases;
create trigger service_case_risk_guard before insert or update on public.service_cases
  for each row execute function public.service_case_risk_guard();
