-- 2026-12-29 병원 목록 (병원명 통일)
--  · 서비스 접수 때 병원을 목록에서 고름 → service_cases.hospital_id 로 연결 (통계 기준)
--  · hospital_name 은 화면·레포트 표시용으로 계속 저장
--  · 거래처(dealers)에 있는 병원은 처음 고를 때 자동으로 병원 목록에 연결됨
--  · 본사 계정: 조회·등록·수정 / 합치기·이름 정리: 관리자만 / 대리점 계정: 접근 불가 (기존처럼 직접 입력)
create table if not exists public.hospitals (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  area text,                                      -- 지역 (예: 서울 송파) — 이름이 같은 병원 구분용
  country_code varchar(3) not null default 'KOR',
  dealer_code varchar unique references public.dealers(code) on update cascade on delete set null,
  aliases text[] not null default '{}',           -- 별칭 (예: 아산병원, 서울아산)
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.hospitals enable row level security;
revoke all on public.hospitals from anon;
create policy hospitals_hq_select on public.hospitals for select to authenticated using ((select public.is_hq()));
create policy hospitals_hq_insert on public.hospitals for insert to authenticated with check ((select public.is_hq()));
create policy hospitals_hq_update on public.hospitals for update to authenticated using ((select public.is_hq())) with check ((select public.is_hq()));
create policy hospitals_admin_delete on public.hospitals for delete to authenticated using ((select public.my_role())::text = 'hq_admin');
create trigger audit_hospitals after insert or update or delete on public.hospitals for each row execute function public.write_audit();

alter table public.service_cases add column if not exists hospital_id uuid references public.hospitals(id) on delete set null;
alter table public.service_cases add column if not exists hospital_dept text;   -- 부서 (예: 방사선과) — 병원명과 분리
create index if not exists service_cases_hospital_idx on public.service_cases(hospital_id);

-- 병원별 장비: 병원으로 직접 출고된 장비 + 서비스 이력 + 설치확인서 (조회한 사람의 권한으로 실행)
create or replace function public.hospital_equipments(p_hospital uuid)
returns table(serial_number text, model_name text, shipment_date date, last_service date, service_count int, source text)
language sql stable security invoker set search_path to 'public' as $$
  with h as (select * from hospitals where id = p_hospital),
  hit as (
    select e.serial_number::text sn, 1 as rnk from equipments e join h on e.dealer_code = h.dealer_code where e.disposed_date is null
    union all
    select c.serial_number::text, 2 from service_cases c, h where c.hospital_id = h.id and coalesce(c.serial_number, '') <> ''
    union all
    select i.serial_number::text, 3 from installations i, h where i.hospital_name = h.name
  ),
  s as (select sn, array_agg(distinct rnk) r from hit group by sn)
  select s.sn, e.model_name::text, e.shipment_date,
         (select max(coalesce(c.received_date, (c.created_at at time zone 'Asia/Seoul')::date)) from service_cases c where c.serial_number = s.sn),
         (select count(*)::int from service_cases c where c.serial_number = s.sn),
         case when 3 = any(s.r) then 'install' when 1 = any(s.r) then 'shipment' else 'service' end
    from s left join equipments e on e.serial_number = s.sn
   where e.disposed_date is null
   order by 4 desc nulls last, 1
$$;

-- 시리얼 → 가장 최근 서비스 때의 병원 (접수 화면 자동 입력용)
create or replace function public.last_hospital_of(p_sn text)
returns table(id uuid, name text) language sql stable security invoker set search_path to 'public' as $$
  select h.id, h.name from service_cases c join hospitals h on h.id = c.hospital_id
   where c.serial_number = upper(btrim(p_sn)) order by c.created_at desc limit 1
$$;

-- 병원 합치기: p_from 의 이력·별칭을 p_to 로 옮기고 p_from 은 목록에서 삭제
create or replace function public.merge_hospitals(p_from uuid, p_to uuid) returns int
language plpgsql security definer set search_path to 'public' as $$
declare f hospitals; g hospitals; n int;
begin
  if coalesce(public.my_role(), '') <> 'hq_admin' then raise exception '관리자만 사용할 수 있습니다.'; end if;
  if p_from = p_to then raise exception '같은 병원입니다.'; end if;
  select * into f from hospitals where id = p_from for update;
  if not found then raise exception '병원을 찾을 수 없습니다.'; end if;
  select * into g from hospitals where id = p_to for update;
  if not found then raise exception '병원을 찾을 수 없습니다.'; end if;
  if f.dealer_code is not null and g.dealer_code is not null then
    raise exception '두 병원 모두 거래처로 등록되어 있어 합칠 수 없습니다. (% / %)', f.dealer_code, g.dealer_code;
  end if;
  update service_cases set hospital_id = g.id, hospital_name = g.name where hospital_id = f.id;
  get diagnostics n = row_count;
  -- 설치확인서·보상판매는 이름으로 저장되므로, 같은 이름의 다른 병원이 없을 때만 이름을 바꿈
  if not exists (select 1 from hospitals where name = f.name and id <> f.id) then
    update installations set hospital_name = g.name where hospital_name = f.name;
    update trade_ins set hospital_name = g.name where hospital_name = f.name;
  end if;
  delete from hospitals where id = f.id;
  update hospitals set dealer_code = coalesce(g.dealer_code, f.dealer_code), area = coalesce(g.area, f.area), updated_at = now(),
         aliases = (select coalesce(array_agg(distinct a), '{}') from unnest(g.aliases || f.aliases || f.name) a where a <> g.name)
   where id = g.id;
  return n;
end $$;

-- 예전에 직접 입력한 병원명 정리: 그 이름으로 저장된 이력을 병원에 연결 (이름은 별칭으로 남김)
create or replace function public.link_hospital_name(p_name text, p_hospital uuid, p_dept text default null, p_alias boolean default true) returns int
language plpgsql security definer set search_path to 'public' as $$
declare g hospitals; n int;
begin
  if coalesce(public.my_role(), '') <> 'hq_admin' then raise exception '관리자만 사용할 수 있습니다.'; end if;
  select * into g from hospitals where id = p_hospital for update;
  if not found then raise exception '병원을 찾을 수 없습니다.'; end if;
  update service_cases set hospital_id = g.id, hospital_name = g.name, hospital_dept = coalesce(nullif(btrim(p_dept), ''), hospital_dept)
   where hospital_id is null and hospital_name = p_name;
  get diagnostics n = row_count;
  if p_alias and p_name <> g.name and not (p_name = any(g.aliases)) then
    update hospitals set aliases = aliases || p_name, updated_at = now() where id = g.id;
  end if;
  return n;
end $$;
revoke execute on function public.hospital_equipments(uuid), public.last_hospital_of(text), public.merge_hospitals(uuid, uuid), public.link_hospital_name(text, uuid, text, boolean) from public, anon;
grant execute on function public.hospital_equipments(uuid), public.last_hospital_of(text), public.merge_hospitals(uuid, uuid), public.link_hospital_name(text, uuid, text, boolean) to authenticated;
