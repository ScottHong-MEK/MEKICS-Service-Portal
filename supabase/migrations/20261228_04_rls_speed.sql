-- 2026-12-28 생산이력 조회 시간 초과(statement timeout) 해결
--  · 권한 확인 함수를 행마다 부르던 것을 조회당 1번만 부르도록 변경 (보이는 범위는 동일)
create or replace function public.my_dealer_models() returns text[] language sql stable security definer set search_path to 'public' as $f$
  select coalesce((select handled_models::text[] from dealers where code = my_dealer() and coalesce(is_active, true)), '{}'::text[])
$f$;
revoke execute on function public.my_dealer_models() from public, anon;
grant execute on function public.my_dealer_models() to authenticated;
alter policy v2_equipments_hq on public.equipments to authenticated using ((select public.is_hq())) with check ((select public.is_hq()));
alter policy v2_equipments_dealer on public.equipments to authenticated using (dealer_code = (select public.my_dealer()) and model_name = any((select public.my_dealer_models())::text[]));
alter policy v2_components_hq on public.equipment_components using ((select public.is_hq())) with check ((select public.is_hq()));
alter policy v2_audit_hq on public.audit_log using ((select public.is_hq()));
alter policy v2_sales_hq on public.sales_records using ((select public.my_role())::text = 'hq_admin') with check ((select public.my_role())::text = 'hq_admin');
alter policy sales_lines_hq on public.sales_lines using ((select public.my_role())::text = 'hq_admin') with check ((select public.my_role())::text = 'hq_admin');
analyze public.equipments;
analyze public.equipment_components;
