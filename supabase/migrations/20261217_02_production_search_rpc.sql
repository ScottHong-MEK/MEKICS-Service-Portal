-- 본사 전용 생산이력 조회 함수: 처음에 is_hq() 한 번만 확인 (행마다 RLS 검사하지 않음 → 대량 조회 속도 개선)
create or replace function public.production_catalog()
returns table(model_name text, yr int, cnt int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_hq() then raise exception 'not allowed'; end if;
  return query select e.model_name::text, extract(year from e.manufacture_date)::int, count(*)::int
    from equipments e group by 1, 2;
end $$;

create or replace function public.search_equipments(
  p_models text[] default null, p_year int default null, p_ship text default 'all',
  p_q text default null, p_dealer_codes text[] default null,
  p_limit int default 50, p_offset int default 0)
returns table(serial_number text, model_name text, manufacture_date date, dealer_code text, shipment_date date,
              board_info text, sw_version text, status text, in_stock boolean, matched text, total bigint)
language plpgsql stable security definer set search_path = public as $$
declare like_q text := case when coalesce(trim(p_q), '') = '' then null else '%' || trim(p_q) || '%' end;
begin
  if not is_hq() then raise exception 'not allowed'; end if;
  return query
  with base as (
    select e.*,
      case when like_q is null then null else
        (select string_agg(c.component || ': ' || concat_ws(' / ', c.lot, 'HW ' || c.hw_version, 'SW ' || c.sw_version), ' | ')
           from equipment_components c
          where c.serial_number = e.serial_number and c.is_current
            and (c.lot ilike like_q or c.hw_version ilike like_q or c.sw_version ilike like_q)) end as hit
    from equipments e
    where (p_models is null or e.model_name = any(p_models))
      and (p_year is null or (e.manufacture_date >= make_date(p_year, 1, 1) and e.manufacture_date < make_date(p_year + 1, 1, 1)))
      and (coalesce(p_ship, 'all') = 'all'
           or (p_ship = 'shipped' and e.dealer_code is not null)
           or (p_ship = 'stock' and e.in_stock is true)
           or (p_ship = 'nodata' and e.dealer_code is null and e.in_stock is not true))
  )
  select b.serial_number::text, b.model_name::text, b.manufacture_date, b.dealer_code::text, b.shipment_date,
         b.board_info::text, b.sw_version::text, b.status::text, b.in_stock, b.hit, count(*) over ()
    from base b
   where like_q is null or b.hit is not null
      or b.serial_number ilike like_q or b.model_name ilike like_q or b.dealer_code ilike like_q
      or b.dealer_code = any(coalesce(p_dealer_codes, '{}'))
   order by b.manufacture_date desc nulls last, b.serial_number
   limit p_limit offset p_offset;
end $$;

revoke all on function public.production_catalog() from public, anon;
revoke all on function public.search_equipments(text[], int, text, text, text[], int, int) from public, anon;
grant execute on function public.production_catalog() to authenticated;
grant execute on function public.search_equipments(text[], int, text, text, text[], int, int) to authenticated;

-- 이전 단계에서 만든 뷰는 RLS 때문에 느려서 사용하지 않음
drop view if exists public.component_catalog;
drop view if exists public.equipment_model_year_stats;
