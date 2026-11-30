-- =====================================================================
-- 결재 규칙 보완: '검토 완료' 후 작성자가 내용을 고치면 자동으로 '결재 대기'로 되돌림
--   (팀원이 검토한 내용과 최종 승인하는 내용이 달라지는 것을 막음)
-- 실행: Supabase > SQL Editor 에 전체 붙여넣고 Run (여러 번 실행해도 안전)
-- =====================================================================

begin;

create or replace function public.service_case_qa_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  lvl varchar := public.my_approval_level();
  approver boolean := lvl in ('review','final');
  me varchar := (select coalesce(full_name, email) from public.profiles where user_id = auth.uid());
begin
  -- 승인된 이력: 최종 승인권자만 변경 (승인 취소 포함)
  if old.qa_status = 'approved' and lvl <> 'final' then
    raise exception '최종 승인이 끝난 서비스 이력은 수정할 수 없습니다. (그룹장/팀장에게 승인 취소 요청)';
  end if;

  if not approver then
    -- 결재 칸은 결재권자만
    new.qa_reviewer := old.qa_reviewer; new.qa_reviewed_by := old.qa_reviewed_by; new.qa_reviewed_at := old.qa_reviewed_at;
    new.qa_checker  := old.qa_checker;  new.qa_checked_by  := old.qa_checked_by;  new.qa_checked_at  := old.qa_checked_at;
    new.qa_comment  := old.qa_comment;
    if new.qa_status is distinct from old.qa_status and new.qa_status <> 'pending' then
      new.qa_status := old.qa_status;          -- 작성자는 상신만 가능
    end if;
  elsif lvl = 'review' and new.qa_status = 'approved' and old.qa_status is distinct from 'approved' then
    raise exception '최종 승인은 그룹장/팀장(최종 승인 권한)만 할 수 있습니다.';
  end if;

  -- 검토 완료 후 작성자가 내용을 고치면 다시 결재 대기 (검토 서명 초기화)
  if not approver and old.qa_status = 'reviewed' and new.qa_status = 'reviewed'
     and (to_jsonb(new) - array['updated_at','updated_by','qa_status','qa_submitted_at','qa_submitted_by','qa_checker','qa_checked_by','qa_checked_at','qa_reviewer','qa_reviewed_by','qa_reviewed_at','qa_comment'])
         is distinct from
         (to_jsonb(old) - array['updated_at','updated_by','qa_status','qa_submitted_at','qa_submitted_by','qa_checker','qa_checked_by','qa_checked_at','qa_reviewer','qa_reviewed_by','qa_reviewed_at','qa_comment']) then
    new.qa_status := 'pending';
  end if;

  -- 상신 / 재상신 / 승인 취소 → 결재 도장 초기화 (의견은 남김)
  if new.qa_status = 'pending' and old.qa_status is distinct from 'pending' then
    new.qa_submitted_at := now(); new.qa_submitted_by := auth.uid();
    new.qa_reviewer := null; new.qa_reviewed_by := null; new.qa_reviewed_at := null;
    new.qa_checker  := null; new.qa_checked_by  := null; new.qa_checked_at  := null;
  end if;

  -- 검토 완료 (팀원 서명)
  if approver and new.qa_status = 'reviewed' and old.qa_status is distinct from 'reviewed' then
    new.qa_checker := me; new.qa_checked_by := auth.uid(); new.qa_checked_at := now();
  end if;

  -- 최종 승인 / 반려 (승인권자 서명)
  if approver and new.qa_status in ('approved','rejected') and old.qa_status is distinct from new.qa_status then
    new.qa_reviewer := me; new.qa_reviewed_by := auth.uid(); new.qa_reviewed_at := now();
  end if;

  if not new.link_complaint then new.complaint_ref := null; new.complaint_summary := null; end if;
  if not new.link_mr then new.mr_ref := null; new.mr_summary := null; end if;

  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

commit;
