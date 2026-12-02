-- 2026-12-02 관리자(hq_admin) = 마스터 권한
--  1) 결재 가드: 관리자는 최종 승인권자와 같게 취급 (승인 취소·승인 건 수정 가능)
--  2) 처리완료 규칙: 관리자는 예외, 그리고 승인/검토 '취소'(→ 결재 대기)는 누구든 막지 않음
create or replace function public.service_case_qa_guard() returns trigger
language plpgsql security definer set search_path = public as $function$
declare
  lvl varchar := case when public.my_role() = 'hq_admin' then 'final' else public.my_approval_level() end;
  approver boolean := lvl in ('review','final');
  me varchar := (select coalesce(full_name, email) from public.profiles where user_id = auth.uid());
begin
  -- 승인된 이력: 최종 승인권자(관리자 포함)만 변경 (승인 취소 포함)
  if old.qa_status = 'approved' and lvl <> 'final' then
    raise exception '최종 승인이 끝난 서비스 이력은 수정할 수 없습니다. (그룹장/팀장에게 승인 취소 요청)';
  end if;

  if not approver then
    new.qa_reviewer := old.qa_reviewer; new.qa_reviewed_by := old.qa_reviewed_by; new.qa_reviewed_at := old.qa_reviewed_at;
    new.qa_checker  := old.qa_checker;  new.qa_checked_by  := old.qa_checked_by;  new.qa_checked_at  := old.qa_checked_at;
    new.qa_comment  := old.qa_comment;
    if new.qa_status is distinct from old.qa_status and new.qa_status <> 'pending' then
      new.qa_status := old.qa_status;
    end if;
  elsif lvl = 'review' and new.qa_status = 'approved' and old.qa_status is distinct from 'approved' then
    raise exception '최종 승인은 그룹장/팀장(최종 승인 권한)만 할 수 있습니다.';
  end if;

  if new.qa_status = 'pending' and old.qa_status is distinct from 'pending' then
    new.qa_submitted_at := now(); new.qa_submitted_by := auth.uid();
    new.qa_reviewer := null; new.qa_reviewed_by := null; new.qa_reviewed_at := null;
    new.qa_checker  := null; new.qa_checked_by  := null; new.qa_checked_at  := null;
  end if;

  if approver and new.qa_status = 'reviewed' and old.qa_status is distinct from 'reviewed' then
    new.qa_checker := me; new.qa_checked_by := auth.uid(); new.qa_checked_at := now();
  end if;

  if approver and new.qa_status in ('approved','rejected') and old.qa_status is distinct from new.qa_status then
    new.qa_reviewer := me; new.qa_reviewed_by := auth.uid(); new.qa_reviewed_at := now();
  end if;

  if not new.link_complaint then new.complaint_ref := null; new.complaint_summary := null; end if;
  if not new.link_mr then new.mr_ref := null; new.mr_summary := null; end if;

  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $function$;

create or replace function public.service_case_require_closed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() = 'hq_admin' then return new; end if;                 -- 관리자는 예외
  if tg_op = 'UPDATE' and new.qa_status = 'pending' and old.qa_status in ('approved','reviewed') then
    return new;                                                              -- 승인/검토 취소는 허용
  end if;
  if new.qa_status in ('pending','reviewed','approved')
     and (tg_op = 'INSERT' or new.qa_status is distinct from old.qa_status)
     and coalesce(new.status,'') <> 'Closed' then
    raise exception '처리완료되지 않은 서비스 건은 결재를 진행할 수 없습니다. 먼저 처리 결과를 입력하고 처리완료로 저장해 주세요.';
  end if;
  return new;
end $$;
revoke execute on function public.service_case_qa_guard() from public, anon, authenticated;
revoke execute on function public.service_case_require_closed() from public, anon, authenticated;
