-- 🔁 보상판매 관리 (2026-12-09)
--  - trade_in_policies : 보상판매 기준표 (연도 / 기존 모델 → 보상판매 모델 / 공급가)
--      * 연도별로 행을 추가 (2027년 가격 인상 → 2027년 행 추가, 2026년 기준은 기록으로 남음)
--      * 수정은 마스터 관리자(hq_admin)만
--  - trade_ins         : 보상판매 처리 건 (기존 장비 모델·S/N → 보상판매 장비 모델·S/N)
--      * 같은 기존 S/N 은 한 번만 등록 가능
--      * 라벨 제거 사진 필수 (trade-in-photos 비공개 저장소)
--  - 본사 계정만 사용 (대리점 계정은 볼 수 없음)

create table if not exists public.trade_in_policies (
  id uuid primary key default gen_random_uuid(),
  year int not null,
  old_model text not null,
  new_model text not null,
  price int not null,                    -- 공급가 (원)
  note text,
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  unique (year, old_model, new_model)
);

create table if not exists public.trade_ins (
  id uuid primary key default gen_random_uuid(),
  case_no text unique,
  policy_id uuid references public.trade_in_policies(id),
  year int not null,
  old_model text not null,
  old_sn text not null,
  new_model text not null,
  new_sn text not null,
  price int,
  dealer_code text,
  dealer_name text,
  hospital_name text not null,
  delivery_date date,
  photos jsonb not null default '[]'::jsonb,
  note text,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  updated_at timestamptz,
  updated_by uuid
);
create unique index if not exists trade_ins_old_sn_uq on public.trade_ins (upper(old_sn));

-- 접수번호 TI-YYMM-### (월별 순번)
create or replace function public.trade_in_case_no() returns trigger language plpgsql set search_path = public as $$
declare pre text; n int;
begin
  if new.case_no is null or new.case_no = '' then
    pre := 'TI-' || to_char(now() at time zone 'Asia/Seoul', 'YYMM') || '-';
    select coalesce(max(substring(case_no from length(pre) + 1)::int), 0) + 1 into n
      from public.trade_ins where case_no like pre || '%';
    new.case_no := pre || lpad(n::text, 3, '0');
  end if;
  new.old_sn := upper(trim(new.old_sn));
  new.new_sn := upper(trim(new.new_sn));
  return new;
end $$;
drop trigger if exists trg_trade_in_case_no on public.trade_ins;
create trigger trg_trade_in_case_no before insert on public.trade_ins for each row execute function public.trade_in_case_no();

create or replace function public.trade_in_touch() returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now(); new.updated_by := auth.uid();
  new.old_sn := upper(trim(new.old_sn)); new.new_sn := upper(trim(new.new_sn));
  return new;
end $$;
drop trigger if exists trg_trade_in_touch on public.trade_ins;
create trigger trg_trade_in_touch before update on public.trade_ins for each row execute function public.trade_in_touch();

alter table public.trade_in_policies enable row level security;
alter table public.trade_ins enable row level security;

drop policy if exists trade_in_policies_read on public.trade_in_policies;
drop policy if exists trade_in_policies_admin on public.trade_in_policies;
create policy trade_in_policies_read on public.trade_in_policies for select to authenticated using (public.is_hq());
create policy trade_in_policies_admin on public.trade_in_policies for all to authenticated
  using (public.my_role() = 'hq_admin') with check (public.my_role() = 'hq_admin');

drop policy if exists trade_ins_hq on public.trade_ins;
create policy trade_ins_hq on public.trade_ins for all to authenticated using (public.is_hq()) with check (public.is_hq());

-- 사진 저장소 (비공개)
insert into storage.buckets (id, name, public) values ('trade-in-photos', 'trade-in-photos', false)
  on conflict (id) do update set public = false;
drop policy if exists trade_in_photos_read on storage.objects;
drop policy if exists trade_in_photos_insert on storage.objects;
drop policy if exists trade_in_photos_delete on storage.objects;
create policy trade_in_photos_read on storage.objects for select to authenticated using (bucket_id = 'trade-in-photos' and public.is_hq());
create policy trade_in_photos_insert on storage.objects for insert to authenticated with check (bucket_id = 'trade-in-photos' and public.is_hq());
create policy trade_in_photos_delete on storage.objects for delete to authenticated using (bucket_id = 'trade-in-photos' and public.is_hq());

-- 2026년 기준 (영업지원팀-202512-0014, 2026년 한시 교체·보상판매 정책)
insert into public.trade_in_policies (year, old_model, new_model, price, note, sort) values
  (2026, 'MP1300',  'MP12',          1000000, '''12~''15년 장비', 10),
  (2026, 'EVO2',    'MV2000 EVO5',   4000000, '''17~''19년 장비', 20),
  (2026, 'SUM2',    'MV2000 EVO5',   4000000, '''15~''18년 장비', 30),
  (2026, 'SUM2',    'MV2000 EVO5 (중고)', 3000000, '중고장비 3대 한정', 31),
  (2026, 'MTV1000', 'MTV1000',       2000000, '''13~''17년 / ''17~''20년 장비', 40),
  (2026, 'MTV1000', 'MV50',          2800000, '''13~''17년 / ''17~''20년 장비', 41),
  (2026, 'MP800',   'MP800W',         800000, '''13~''19년 장비, 2026년 6월까지 한정', 50),
  (2026, 'MP800',   'MP10',           750000, '''13~''19년 장비', 51)
on conflict (year, old_model, new_model) do nothing;

-- 2026-12-09: 요청 담당자
alter table public.trade_ins add column if not exists requester text;
