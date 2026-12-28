-- 2026-12-28 매출 조회를 계정별로 허용 (관리자 설정 > 계정별 메뉴 권한에서 체크한 본사 계정만)
--  · 기본은 허용 안 함. 허용해도 조회만 가능하고 업로드·수정·삭제는 관리자만 (기존 규칙 유지)
alter table public.profiles add column if not exists menu_granted text[] not null default '{}';

create or replace function public.can_see_sales() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select role = 'hq_admin' or (role in ('hq_engineer','hq_qa') and 'sales' = any(menu_granted))
                     from public.profiles where user_id = auth.uid()), false)
$$;
revoke execute on function public.can_see_sales() from public, anon;
grant execute on function public.can_see_sales() to authenticated;

create policy sales_records_granted_read on public.sales_records for select to authenticated using ((select public.can_see_sales()));
create policy sales_lines_granted_read on public.sales_lines for select to authenticated using ((select public.can_see_sales()));
create policy sales_customer_map_granted_read on public.sales_customer_map for select to authenticated using ((select public.can_see_sales()));
