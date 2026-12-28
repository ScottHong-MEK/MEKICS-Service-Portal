-- 2026-12-28 생산이력 업로드 때 출고처·출고일이 6칸 밀려 부품(MM105, LINE Filter) 칸에 저장된 장비 복구
--  · 출고처가 비어 있는 장비만 채움 / 잘못 저장된 부품 행은 지우지 않고 source = 'import_error' 로 표시해 화면에서 제외
with bad as (
  select * from public.equipment_components
   where source = 'production' and is_current and component in ('MM105 (Vent SpO2 Option)', 'LINE Filter')
     and sw_version ~ '^\d{4}[.]\d{2}[.]\d{2}$' and exists (select 1 from public.dealers d where d.code = lot)
)
update public.equipments e
   set dealer_code = b.lot, shipment_date = replace(b.sw_version, '.', '-')::date,
       return_dealer_code = coalesce(e.return_dealer_code, b.dc_hw_version),
       return_date = coalesce(e.return_date, case when b.remark ~ '^\d{4}[.]\d{2}[.]\d{2}$' then replace(b.remark, '.', '-')::date end),
       status = case when e.status <> 'Installed' and b.remark ~ '^\d{4}[.]\d{2}[.]\d{2}$' and b.remark >= b.sw_version then 'Returned' else e.status end,
       updated_at = now()
  from bad b where b.serial_number = e.serial_number and e.dealer_code is null;

update public.equipment_components c set is_current = false, source = 'import_error'
  from public.equipments e
 where e.serial_number = c.serial_number and c.source = 'production' and c.is_current
   and c.component in ('MM105 (Vent SpO2 Option)', 'LINE Filter')
   and c.sw_version ~ '^\d{4}[.]\d{2}[.]\d{2}$' and e.dealer_code = c.lot and e.shipment_date = replace(c.sw_version, '.', '-')::date;
