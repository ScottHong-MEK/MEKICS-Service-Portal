-- 생산이력조회 속도 개선 (서버 페이지 조회) + 구성품/모델 목록 뷰
create index if not exists equipments_mfg_date_idx on public.equipments (manufacture_date desc nulls last, serial_number);
create index if not exists equipments_model_idx on public.equipments (model_name);
create index if not exists equipment_components_sn_idx on public.equipment_components (serial_number) where is_current;

-- 모델별 현재 장착 구성품 목록 (LOT 역추적 드롭다운용)
create or replace view public.component_catalog with (security_invoker = true) as
select e.model_name, c.component, count(*)::int as cnt
from public.equipment_components c
join public.equipments e on e.serial_number = c.serial_number
where c.is_current
group by e.model_name, c.component;
grant select on public.component_catalog to authenticated;

-- 모델 x 생산연도 대수 (필터 드롭다운용)
create or replace view public.equipment_model_year_stats with (security_invoker = true) as
select model_name, extract(year from manufacture_date)::int as yr, count(*)::int as cnt
from public.equipments
group by 1, 2;
grant select on public.equipment_model_year_stats to authenticated;

-- 데이터 정리 (2026-12-17 실행): OMEGA 재고유무(Y/N)가 출고거래처코드로 들어간 3,209대 보정, 가짜 거래처 Y/N 삭제
-- update equipments set in_stock = (dealer_code = 'Y'),
--   status = case when status in ('Installed','Returned') then status when dealer_code='Y' then 'In Stock' else 'Shipped' end,
--   dealer_code = null where dealer_code in ('Y','N');
-- delete from dealers where code in ('Y','N') and name in ('Y','N');
