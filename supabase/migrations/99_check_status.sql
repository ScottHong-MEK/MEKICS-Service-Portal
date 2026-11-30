-- =====================================================================
-- 🩺 포털 DB 점검 (언제든 실행 가능 · 아무것도 바꾸지 않음, 조회만)
--   결과에서 status 가 '❌' 인 줄이 있으면 해당 SQL 파일을 다시 실행하세요.
-- =====================================================================

with expected(item, kind, file) as (values
  ('profiles.approval_level',          'column',   '20261130_03_signoff.sql'),
  ('profiles.signature',               'column',   '20261130_03_signoff.sql'),
  ('service_cases.qa_status',          'column',   '20261130_01_qa_review.sql'),
  ('service_cases.updated_by',         'column',   '20261130_02_updated_by.sql'),
  ('service_cases.qa_checked_by',      'column',   '20261130_03_signoff.sql'),
  ('linked_docs.form',                 'column',   '20261130_05_mr_form.sql'),
  ('linked_docs',                      'table',    '20261130_04_linked_docs.sql'),
  ('service_case_links',               'table',    '20261130_04_linked_docs.sql'),
  ('comments',                         'table',    '20261130_08_comments.sql'),
  ('signature_cards',                  'function', '20261130_03_signoff.sql'),
  ('update_my_profile',                'function', '20261130_03_signoff.sql'),
  ('sync_case_link_fields',            'function', '20261130_04_linked_docs.sql'),
  ('mr_sign',                          'function', '20261130_05_mr_form.sql'),
  ('is_qa_member',                     'function', '20261130_07_mr_number_qa.sql'),
  ('v2_linked_docs_hq',                'policy',   '20261130_04_linked_docs.sql'),
  ('v2_case_links_hq',                 'policy',   '20261130_04_linked_docs.sql'),
  ('v2_comments_read',                 'policy',   '20261130_08_comments.sql'),
  ('v2_cases_hq',                      'policy',   '20261127_v2_foundation.sql'),
  ('linked-docs',                      'bucket',   '20261130_04_linked_docs.sql')
)
select e.item, e.kind,
  case when (
    (e.kind = 'column'   and exists (select 1 from information_schema.columns c where c.table_schema='public' and c.table_name = split_part(e.item,'.',1) and c.column_name = split_part(e.item,'.',2))) or
    (e.kind = 'table'    and exists (select 1 from information_schema.tables t where t.table_schema='public' and t.table_name = e.item)) or
    (e.kind = 'function' and exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname = e.item)) or
    (e.kind = 'policy'   and exists (select 1 from pg_policies p where p.schemaname='public' and p.policyname = e.item)) or
    (e.kind = 'bucket'   and exists (select 1 from storage.buckets b where b.id = e.item))
  ) then '✅' else '❌' end as status,
  e.file as "없으면 실행할 파일"
from expected e
order by status, e.file;

-- 결재 권한 지정 현황
select coalesce(full_name, email) as "이름", role as "역할", "position" as "직책", approval_level as "결재 권한",
       case when signature is not null then '있음' else '-' end as "서명"
from public.profiles order by role, full_name;
