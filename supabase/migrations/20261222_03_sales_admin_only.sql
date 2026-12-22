-- 2026-12-22 매출은 관리자(hq_admin)만 조회/수정
--  · 출고일이 없는 장비는 매출일로 보증을 판단하므로, 본사 직원에게는 날짜만 돌려주는 함수를 둠 (금액·고객사 제외)
alter policy v2_sales_hq on public.sales_records
  using (my_role()::text = 'hq_admin') with check (my_role()::text = 'hq_admin');
alter policy sales_lines_hq on public.sales_lines
  using (my_role()::text = 'hq_admin') with check (my_role()::text = 'hq_admin');
alter policy sales_customer_map_hq on public.sales_customer_map
  using (my_role()::text = 'hq_admin') with check (my_role()::text = 'hq_admin');

create or replace function public.first_sale_date(p_sn text) returns date
language sql stable security definer set search_path to 'public' as $$
  select min(s.sales_date)::date from public.sales_records s
   where public.is_hq() and s.serial_number = upper(btrim(p_sn))
$$;
revoke execute on function public.first_sale_date(text) from public, anon;
grant execute on function public.first_sale_date(text) to authenticated;
