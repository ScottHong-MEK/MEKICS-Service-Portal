-- =====================================================================
-- 삭제 권한: 서비스 이력 / 고객불만·MR 문서
-- 실행: Supabase > SQL Editor 에 전체 붙여넣고 Run (여러 번 실행해도 안전)
--  * 본인이 등록한 것만 삭제 가능, 관리자(hq_admin)는 전부 삭제 가능
--  * QA 최종 승인된 서비스 이력은 관리자만 삭제
--  * 삭제하면 그 건의 댓글도 함께 삭제 (연결 정보·부품 기록은 원래 자동 삭제)
--  * 삭제 내용은 audit_log 에 그대로 남아 필요하면 복구 가능
--  * 로그인 안 한 사람도 서비스 이력을 읽고 넣을 수 있던 예전 정책 삭제
-- =====================================================================

begin;

-- ---------- 서비스 이력 ----------
drop policy if exists "Allow public insert access on service_cases" on public.service_cases;
drop policy if exists "Allow public read access on service_cases"   on public.service_cases;

drop policy if exists v2_cases_hq        on public.service_cases;
drop policy if exists v2_cases_hq_select on public.service_cases;
drop policy if exists v2_cases_hq_insert on public.service_cases;
drop policy if exists v2_cases_hq_update on public.service_cases;
drop policy if exists v2_cases_hq_delete on public.service_cases;
create policy v2_cases_hq_select on public.service_cases for select using (public.is_hq());
create policy v2_cases_hq_insert on public.service_cases for insert with check (public.is_hq());
create policy v2_cases_hq_update on public.service_cases for update using (public.is_hq()) with check (public.is_hq());
create policy v2_cases_hq_delete on public.service_cases for delete using (
  public.is_hq() and (
    public.my_role() = 'hq_admin'
    or (created_by = auth.uid() and coalesce(qa_status, 'none') <> 'approved')
  ));

-- ---------- 고객불만 / MR 문서 ----------
drop policy if exists v2_linked_docs_hq        on public.linked_docs;
drop policy if exists v2_linked_docs_hq_select on public.linked_docs;
drop policy if exists v2_linked_docs_hq_insert on public.linked_docs;
drop policy if exists v2_linked_docs_hq_update on public.linked_docs;
drop policy if exists v2_linked_docs_hq_delete on public.linked_docs;
create policy v2_linked_docs_hq_select on public.linked_docs for select using (public.is_hq());
create policy v2_linked_docs_hq_insert on public.linked_docs for insert with check (public.is_hq());
create policy v2_linked_docs_hq_update on public.linked_docs for update using (public.is_hq()) with check (public.is_hq());
create policy v2_linked_docs_hq_delete on public.linked_docs for delete using (
  public.is_hq() and (public.my_role() = 'hq_admin' or created_by = auth.uid()));

-- ---------- 삭제 시 댓글 정리 ----------
create or replace function public.delete_target_comments() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.comments
   where target_type = tg_argv[0] and target_id::text = old.id::text;
  return null;
end $$;
drop trigger if exists cases_delete_comments on public.service_cases;
create trigger cases_delete_comments after delete on public.service_cases
  for each row execute function public.delete_target_comments('case');
drop trigger if exists docs_delete_comments on public.linked_docs;
create trigger docs_delete_comments after delete on public.linked_docs
  for each row execute function public.delete_target_comments('doc');

commit;
