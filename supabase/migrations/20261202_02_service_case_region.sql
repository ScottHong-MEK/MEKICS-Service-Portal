-- 2026-12-02 서비스 접수 국내/해외 구분
--  - 값이 없는 기존 건은 화면에서 출고처(거래처) 구분으로 자동 표시
alter table public.service_cases add column if not exists region varchar(10);
alter table public.service_cases drop constraint if exists service_cases_region_chk;
alter table public.service_cases add constraint service_cases_region_chk check (region is null or region in ('domestic','overseas'));
