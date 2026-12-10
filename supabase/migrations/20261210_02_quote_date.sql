-- 📅 서비스 레포트 견적일 (2026-12-10) — 비어 있으면 접수일 기준으로 표시
alter table public.service_cases add column if not exists quote_date date;
comment on column public.service_cases.quote_date is '견적일 (레포트에서 수정 가능, 비어 있으면 접수일 기준)';
