-- 부품 가격표 (모델별 품목 + 등급별 가격 + 사진), 2026-12-17 적용
-- 대리점 등급(dealers.grade): exclusive = Exclusive Distributor, non_exclusive = Authorized Distributor, partner = Business Partner, branch = 지사
create table if not exists public.price_items (
  id bigserial primary key, model text not null, section text, order_code text not null, parts_name text, cycle text, unit text,
  description text, set_with text, sort_order int, photo_url text,
  price_exclusive numeric, price_authorized numeric, price_partner numeric, price_branch numeric,
  active boolean not null default true, updated_at timestamptz not null default now(), updated_by uuid,
  unique (model, order_code)
);
alter table public.price_items enable row level security;
create policy price_items_hq on public.price_items for all using (public.is_hq()) with check (public.is_hq());

create or replace function public.my_price_list()
returns table(model text, section text, order_code text, parts_name text, cycle text, unit text,
              description text, set_with text, sort_order int, photo_url text, price numeric, grade text)
language sql stable security definer set search_path = public as $$
  select p.model, p.section, p.order_code, p.parts_name, p.cycle, p.unit, p.description, p.set_with, p.sort_order, p.photo_url,
         case d.grade when 'exclusive' then p.price_exclusive when 'non_exclusive' then p.price_authorized
                      when 'partner' then p.price_partner when 'branch' then p.price_branch end,
         d.grade::text
    from public.price_items p
    join public.dealers d on d.code = public.my_dealer()
   where p.active and d.grade is not null
     and (d.handled_models is null or cardinality(d.handled_models) = 0 or p.model = any(d.handled_models))
   order by p.model, p.sort_order
$$;
revoke all on function public.my_price_list() from public, anon;
grant execute on function public.my_price_list() to authenticated;

insert into storage.buckets (id, name, public) values ('part-photos', 'part-photos', true) on conflict (id) do nothing;
create policy part_photos_hq_insert on storage.objects for insert to authenticated with check (bucket_id = 'part-photos' and public.is_hq());
create policy part_photos_hq_update on storage.objects for update to authenticated using (bucket_id = 'part-photos' and public.is_hq());
create policy part_photos_hq_delete on storage.objects for delete to authenticated using (bucket_id = 'part-photos' and public.is_hq());
-- HFT700 33개 품목 데이터는 SQL로 별도 입력 (사진은 public/parts/hft700/)
