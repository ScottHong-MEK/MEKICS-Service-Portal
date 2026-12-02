-- 2026-12-02 거래처 관리
--  - dealers 테이블에 국내/해외, 대리점 등급(독점/비독점/파트너), 주소, 메모 추가
--  - 거래처별 담당자 여러 명 등록 (dealer_contacts) — 대표 담당자 1명 지정
--  - 기존 계정-대리점 연결(profiles.dealer_code)은 그대로 유지

alter table public.dealers
  add column if not exists region     varchar(10),   -- 'domestic' | 'overseas'
  add column if not exists grade      varchar(20),   -- 'exclusive' | 'non_exclusive' | 'partner'
  add column if not exists address    text,
  add column if not exists note       text,
  add column if not exists updated_at timestamptz default now();

alter table public.dealers drop constraint if exists dealers_region_chk;
alter table public.dealers add constraint dealers_region_chk check (region is null or region in ('domestic','overseas'));
alter table public.dealers drop constraint if exists dealers_grade_chk;
alter table public.dealers add constraint dealers_grade_chk check (grade is null or grade in ('exclusive','non_exclusive','partner'));

-- 기존 거래처: 코드가 A로 시작하면 국내, 그 외 해외 (화면에서 수정 가능)
update public.dealers set region = case when code like 'A%' then 'domestic' else 'overseas' end where region is null;

create table if not exists public.dealer_contacts (
  id          uuid primary key default gen_random_uuid(),
  dealer_code varchar not null references public.dealers(code) on update cascade on delete cascade,
  name        varchar not null,
  position    varchar,          -- 직책/역할 (대표, 서비스, 구매 등)
  phone       varchar,
  email       varchar,
  is_primary  boolean not null default false,
  note        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists dealer_contacts_dealer_idx on public.dealer_contacts(dealer_code);

alter table public.dealer_contacts enable row level security;
drop policy if exists dealer_contacts_hq on public.dealer_contacts;
create policy dealer_contacts_hq on public.dealer_contacts for all using (public.is_hq()) with check (public.is_hq());
drop policy if exists dealer_contacts_self on public.dealer_contacts;
create policy dealer_contacts_self on public.dealer_contacts for select using (dealer_code = public.my_dealer());
