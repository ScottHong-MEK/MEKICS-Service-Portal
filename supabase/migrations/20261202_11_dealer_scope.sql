-- =====================================================================
-- 대리점 계정 공개 범위 (2026-12-02)
--  * 대리점은 "자기 대리점 코드로 출고된 시리얼" 중 "거래처 관리에서 선택한 취급 모델"만 볼 수 있음
--  * 매출·고객불만/MR·결재·감사기록·다른 대리점 정보는 절대 불가 (본사 전용 정책 유지)
--  * 대리점이 할 수 있는 일: 자기 시리얼의 설치 등록, 서비스 접수/처리, 폐기 처리
--  * 거래처 정보(등급·메모)는 직접 조회 불가 → my_dealer_info() 로 이름/취급 모델만 제공
-- =====================================================================

-- 1) 핵심 판정 함수: 이 시리얼을 지금 로그인한 대리점이 볼 수 있나?
create or replace function public.can_see_sn(p_sn text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from public.equipments e
      join public.dealers d on d.code = e.dealer_code
     where upper(trim(e.serial_number)) = upper(trim(p_sn))
       and e.dealer_code = public.my_dealer()
       and coalesce(d.is_active, true)
       and e.model_name = any(coalesce(d.handled_models, '{}'::text[]))
  )
$$;
revoke all on function public.can_see_sn(text) from public, anon;
grant execute on function public.can_see_sn(text) to authenticated;

-- 2) 대리점 본인 정보 (이름/국가/취급 모델만)
drop function if exists public.my_dealer_info();
create function public.my_dealer_info()
returns table(code varchar, name varchar, country varchar, region varchar, handled_models text[])
language sql stable security definer set search_path = public as $$
  select d.code, d.name, d.country, d.region, d.handled_models
    from public.dealers d
   where d.code = public.my_dealer()
$$;
revoke all on function public.my_dealer_info() from public, anon;
grant execute on function public.my_dealer_info() to authenticated;

drop policy if exists v2_dealers_self on public.dealers;              -- 등급·메모 노출 방지

-- 3) 장비: 볼 수 있는 시리얼만
drop policy if exists v2_equipments_dealer on public.equipments;
create policy v2_equipments_dealer on public.equipments for select
  using (public.can_see_sn(serial_number));

-- 3-1) 폐기 처리 (컬럼 추가 + 전용 함수: 대리점은 장비 다른 칸은 못 고침)
alter table public.equipments add column if not exists disposed_date date;
alter table public.equipments add column if not exists disposal_reason text;
alter table public.equipments add column if not exists disposed_by uuid;

create or replace function public.set_equipment_disposal(p_sn text, p_date date, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if not (public.is_hq() or public.can_see_sn(p_sn)) then raise exception '권한이 없습니다.'; end if;
  update public.equipments
     set disposed_date   = p_date,
         disposal_reason = case when p_date is null then null else nullif(trim(p_reason), '') end,
         disposed_by     = case when p_date is null then null else auth.uid() end,
         updated_at      = now()
   where upper(trim(serial_number)) = upper(trim(p_sn));
end $$;
revoke all on function public.set_equipment_disposal(text, date, text) from public, anon;
grant execute on function public.set_equipment_disposal(text, date, text) to authenticated;

-- 4) 설치확인서: 자기 시리얼만 조회/등록/수정 (삭제는 본사만)
drop policy if exists v2_install_dealer on public.installations;
drop policy if exists v2_install_dealer_read on public.installations;
drop policy if exists v2_install_dealer_insert on public.installations;
drop policy if exists v2_install_dealer_update on public.installations;
create policy v2_install_dealer_read   on public.installations for select using (public.can_see_sn(serial_number));
create policy v2_install_dealer_insert on public.installations for insert with check (public.can_see_sn(serial_number));
create policy v2_install_dealer_update on public.installations for update using (public.can_see_sn(serial_number)) with check (public.can_see_sn(serial_number));

-- 5) 워런티 / 구성품
drop policy if exists v2_warranty_dealer on public.warranties;
create policy v2_warranty_dealer on public.warranties for select using (public.can_see_sn(serial_number));

drop policy if exists v2_components_dealer_read on public.equipment_components;
drop policy if exists v2_components_dealer_write on public.equipment_components;
create policy v2_components_dealer_read on public.equipment_components for select using (public.can_see_sn(serial_number));
create policy v2_components_dealer_write on public.equipment_components for insert
  with check (source = 'service' and public.can_see_sn(serial_number));

-- 6) 서비스 이력: 자기 대리점이 처리한 건 + 볼 수 있는 시리얼만
drop policy if exists v2_cases_dealer_read on public.service_cases;
drop policy if exists v2_cases_dealer_insert on public.service_cases;
drop policy if exists v2_cases_dealer_update on public.service_cases;
create policy v2_cases_dealer_read on public.service_cases for select
  using (dealer_code = public.my_dealer() and public.can_see_sn(serial_number));
create policy v2_cases_dealer_insert on public.service_cases for insert
  with check (dealer_code = public.my_dealer() and public.can_see_sn(serial_number));
create policy v2_cases_dealer_update on public.service_cases for update
  using (dealer_code = public.my_dealer() and public.can_see_sn(serial_number))
  with check (dealer_code = public.my_dealer() and public.can_see_sn(serial_number));

-- 7) 설치확인서 첨부파일 (경로 첫 폴더 = 시리얼)
drop policy if exists install_certs_dealer_read on storage.objects;
drop policy if exists install_certs_dealer_insert on storage.objects;
drop policy if exists install_certs_dealer_delete on storage.objects;
create policy install_certs_dealer_read on storage.objects for select to authenticated
  using (bucket_id = 'install-certs' and public.can_see_sn((storage.foldername(name))[1]));
create policy install_certs_dealer_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'install-certs' and public.can_see_sn((storage.foldername(name))[1]));
create policy install_certs_dealer_delete on storage.objects for delete to authenticated
  using (bucket_id = 'install-certs' and public.can_see_sn((storage.foldername(name))[1]));

-- 8) 서명 카드: 본사는 전체, 대리점은 같은 대리점 사람 것만
create or replace function public.signature_cards(ids uuid[])
returns table(user_id uuid, full_name varchar, name_en varchar, "position" varchar, signature text)
language sql stable security definer set search_path = public as $$
  select p.user_id, coalesce(p.full_name, p.name_en, p.email), p.name_en, p."position", p.signature
    from public.profiles p
   where p.user_id = any(ids) and auth.uid() is not null
     and (public.is_hq() or (p.dealer_code is not null and p.dealer_code = public.my_dealer()))
$$;

-- 9) 내부용 함수는 로그인 사용자 직접 호출 금지 (트리거에서만 사용)
revoke execute on function public.sync_case_link_fields(uuid) from authenticated, anon, public;
