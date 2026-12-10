-- 📅 서비스 레포트 접수일 수정 (2026-12-10)
--  - received_date 가 있으면 그 날짜를 접수일로 표시, 없으면 created_at(등록 시각) 사용
alter table public.service_cases add column if not exists received_date date;
comment on column public.service_cases.received_date is '접수일 (레포트에서 수정 가능, 비어 있으면 created_at 기준)';
