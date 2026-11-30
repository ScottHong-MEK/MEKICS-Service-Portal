-- =====================================================================
-- 설치확인서 등록 (보증 시작일 = 설치확인서 설치일, 없으면 출고일)
-- 실행: Supabase > SQL Editor 에 전체 붙여넣고 Run (여러 번 실행해도 안전)
--  * 양식 MSF-751-001 (Rev.02) 항목 기준 (국문 / 영문 Declaration of installation 동일)
--  * installations 에 작성자 / 보증 시작·만료일 / 동작 테스트 / 양식 내용 / 스캔 파일 / 등록자 추가
--  * 설치확인서 파일은 비공개 저장소 'install-certs' (본사만 읽기·쓰기)
--  * 등록·수정·삭제하면 장비의 설치일(equipments.installed_date)과 상태가 자동 갱신
--  * 누구나(로그인 안 한 사람 포함) 넣고 읽을 수 있던 예전 정책은 삭제
-- =====================================================================

begin;

alter table public.installations
  add column if not exists writer          varchar,                 -- 작성자
  add column if not exists warranty_start  date,                    -- 보증 시작일 (비우면 설치일)
  add column if not exists warranty_end    date,                    -- 보증 만료일 (비우면 시작일 + 2년 - 1일)
  add column if not exists test_result     varchar,                 -- 동작 테스트: PASS / ELSE
  add column if not exists note            text,                    -- 비고
  add column if not exists form            jsonb not null default '{}'::jsonb,  -- 제품명·H/W·S/W Option·Accessory·병원 주소/전화/부서·설치 S/W 버전·검수자·전달 방법
  add column if not exists cert_files  jsonb not null default '[]'::jsonb,   -- [{path, name}]
  add column if not exists created_by  uuid default auth.uid(),
  add column if not exists updated_at  timestamptz,
  add column if not exists updated_by  uuid;

-- 예전 컬럼 2개(installation_date / install_date) 중 하나만 채워진 경우 맞춰 둠
update public.installations set install_date = installation_date where install_date is null and installation_date is not null;
update public.installations set installation_date = install_date where installation_date is null and install_date is not null;
create index if not exists installations_sn_idx on public.installations(serial_number, install_date desc);

-- 정책: 본사 전체 / 대리점은 자기 장비만 읽기 (예전 public 정책 제거)
alter table public.installations enable row level security;
drop policy if exists "Allow public insert access on installations" on public.installations;
drop policy if exists "Allow public read access on installations"   on public.installations;
alter table public.warranties enable row level security;
drop policy if exists "Allow public insert access on warranties" on public.warranties;
drop policy if exists "Allow public read access on warranties"   on public.warranties;

-- 저장 전 정리: 날짜 컬럼 맞추기, 수정자·수정시각
create or replace function public.installation_touch() returns trigger
language plpgsql as $$
begin
  new.serial_number := upper(trim(new.serial_number));
  if tg_op = 'UPDATE' and new.install_date is not distinct from old.install_date
     and new.installation_date is distinct from old.installation_date then
    new.install_date := new.installation_date;
  end if;
  new.install_date := coalesce(new.install_date, new.installation_date);
  new.installation_date := new.install_date;
  if new.install_date is null then raise exception '설치일을 입력해주세요.'; end if;
  new.warranty_start := coalesce(new.warranty_start, new.install_date);
  new.warranty_end := coalesce(new.warranty_end, (new.warranty_start + interval '2 years' - interval '1 day')::date);
  if new.warranty_end < new.warranty_start then raise exception '보증 만료일이 시작일보다 빠릅니다.'; end if;
  if tg_op = 'UPDATE' then
    new.created_by := old.created_by; new.created_at := old.created_at;
    new.updated_at := now(); new.updated_by := auth.uid();
  else
    new.created_by := coalesce(new.created_by, auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists installation_touch on public.installations;
create trigger installation_touch before insert or update on public.installations
  for each row execute function public.installation_touch();

-- 저장 후: 장비 설치일·상태 갱신 (가장 최근 설치확인서 기준)
create or replace function public.installation_sync() returns trigger
language plpgsql security definer set search_path = public as $$
declare sn varchar; d date;
begin
  foreach sn in array array_remove(array[
      case when tg_op <> 'INSERT' then old.serial_number end,
      case when tg_op <> 'DELETE' then new.serial_number end], null) loop
    select max(install_date) into d from public.installations where serial_number = sn;
    update public.equipments e
       set installed_date = d,
           status = case when d is not null then 'Installed'
                         when e.status = 'Installed' then 'Shipped' else e.status end
     where e.serial_number = sn;
  end loop;
  return null;
end $$;
drop trigger if exists installation_sync on public.installations;
create trigger installation_sync after insert or update or delete on public.installations
  for each row execute function public.installation_sync();

drop trigger if exists audit_installations on public.installations;
create trigger audit_installations after insert or update or delete on public.installations
  for each row execute function public.write_audit();

-- 기존 설치 건: 보증 기간 채우기 + 장비에 반영
update public.installations set warranty_start = warranty_start where warranty_end is null;
update public.equipments e set installed_date = x.d, status = 'Installed'
  from (select serial_number, max(install_date) d from public.installations group by serial_number) x
 where e.serial_number = x.serial_number and x.d is not null;

-- 설치확인서 파일 저장소 (비공개)
insert into storage.buckets (id, name, public) values ('install-certs', 'install-certs', false)
  on conflict (id) do nothing;
drop policy if exists install_certs_read   on storage.objects;
drop policy if exists install_certs_insert on storage.objects;
drop policy if exists install_certs_delete on storage.objects;
create policy install_certs_read   on storage.objects for select to authenticated using (bucket_id = 'install-certs' and public.is_hq());
create policy install_certs_insert on storage.objects for insert to authenticated with check (bucket_id = 'install-certs' and public.is_hq());
create policy install_certs_delete on storage.objects for delete to authenticated using (bucket_id = 'install-certs' and public.is_hq());

commit;
