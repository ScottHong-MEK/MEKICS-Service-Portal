-- 2026-12-28 계정별 메뉴 숨김 (관리자 설정 > 계정별 메뉴 권한)
--  · profiles.menu_hidden = 숨길 메뉴 키 목록 (기본: 없음 → 지금과 동일하게 전부 보임)
--  · 가격표 / 보상판매는 메뉴를 숨기면 DB 조회·수정도 막음
alter table public.profiles add column if not exists menu_hidden text[] not null default '{}';

create or replace function public.can_menu(p_key text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select role = 'hq_admin' or not (p_key = any(menu_hidden)) from public.profiles where user_id = auth.uid()), false)
$$;
revoke execute on function public.can_menu(text) from public, anon;
grant execute on function public.can_menu(text) to authenticated;

-- restrictive: 기존 권한 규칙은 그대로 두고 조건만 추가
create policy price_items_menu on public.price_items as restrictive for all to authenticated
  using (public.can_menu('pricelist')) with check (public.can_menu('pricelist'));
create policy price_special_menu on public.price_special as restrictive for all to authenticated
  using (public.can_menu('pricelist')) with check (public.can_menu('pricelist'));
create policy price_history_menu on public.price_history as restrictive for all to authenticated
  using (public.can_menu('pricelist')) with check (public.can_menu('pricelist'));
create policy trade_ins_menu on public.trade_ins as restrictive for all to authenticated
  using (public.can_menu('tradein')) with check (public.can_menu('tradein'));
create policy trade_in_policies_menu on public.trade_in_policies as restrictive for all to authenticated
  using (public.can_menu('tradein')) with check (public.can_menu('tradein'));

-- 대리점 가격표 (security definer 함수라 위 규칙이 적용되지 않아 함수 안에서 확인)
create or replace function public.my_price_list()
 returns table(model text, section text, order_code text, parts_name text, cycle text, unit text, description text, set_with text, sort_order integer, photo_url text, price numeric, currency text, grade text, special boolean)
 language sql stable security definer set search_path to 'public'
as $function$
  with d as (select * from dealers where code = public.my_dealer()),
       r as (select coalesce((select value::numeric from price_settings where key = 'eur_rate'), 0.9) as eur)
  select p.model, p.section, p.order_code, p.parts_name, p.cycle, p.unit, p.description, p.set_with, p.sort_order, p.photo_url,
         round(coalesce(s.price_usd,
                 case d.grade when 'exclusive' then p.price_exclusive when 'non_exclusive' then p.price_authorized
                              when 'partner' then p.price_partner when 'branch' then p.price_branch end)
               * case when d.price_currency = 'EUR' then r.eur else 1 end, 2),
         d.price_currency, d.grade::text, s.price_usd is not null
    from price_items p cross join d cross join r
    left join price_special s on s.dealer_code = d.code and s.model = p.model and s.order_code = p.order_code
   where p.active and d.grade is not null and public.can_menu('pricelist')
     and (d.handled_models is null or cardinality(d.handled_models) = 0 or p.model = any(d.handled_models))
   order by p.model, p.sort_order
$function$;
