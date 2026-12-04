-- =====================================================================
-- 2026-12-04 고객서비스요청서(MSF-820-001) 항목 반영
--  * MEK 검토 구분 4분류: vigilance(의료사고·부작용) / complaint(고객불만) / feedback(고객 요구사항) / service(단순 서비스)
--    (값이 비어 있는 기존 건은 화면에서 '고객불만 연계 → 고객불만, 그 외 → 단순 서비스'로 표시)
--  * 문서번호, 고객 요청사항, 환자 상태에 대한 의료진 의견
--  * 알림 메일 종류에 의료사고(vigilance) 추가
-- =====================================================================
alter table public.service_cases
  add column if not exists mek_category    varchar check (mek_category in ('vigilance','complaint','feedback','service')),
  add column if not exists mek_doc_no      varchar,   -- 문서번호 (부작용 보고 / 고객불만 처리 등)
  add column if not exists customer_request text,     -- 고객 요청사항
  add column if not exists medical_opinion text;      -- 환자 상태에 대한 의료진 의견

alter table public.case_notifications drop constraint if exists case_notifications_kind_check;
alter table public.case_notifications add constraint case_notifications_kind_check
  check (kind in ('complaint','early_failure','vigilance'));
