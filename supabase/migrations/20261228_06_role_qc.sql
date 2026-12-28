-- 2026-12-28 역할 추가: 품질관리팀 (QC) = hq_qc
--  · 본사 계정으로 조회·등록 가능, 품질보증그룹(QA) 결재 권한은 없음 / 매출은 관리자가 체크한 경우만
alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('hq_admin','hq_engineer','hq_qa','hq_qc','dealer_admin','dealer_engineer'));
create or replace function public.is_hq() returns boolean language sql stable security definer set search_path to 'public' as $function$
  select coalesce((select role in ('hq_admin','hq_engineer','hq_qa','hq_qc') from public.profiles where user_id = auth.uid()), false)
$function$;
create or replace function public.can_see_sales() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select role = 'hq_admin' or (role in ('hq_engineer','hq_qa','hq_qc') and 'sales' = any(menu_granted))
                     from public.profiles where user_id = auth.uid()), false)
$$;
