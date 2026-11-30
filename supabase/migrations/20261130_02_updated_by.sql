-- =====================================================================
-- 서비스 이력 최종 수정자 기록 (updated_by)
-- 실행: Supabase > SQL Editor 에 전체 붙여넣고 Run (여러 번 실행해도 안전)
-- =====================================================================

begin;

alter table public.service_cases add column if not exists updated_by uuid;

create or replace function public.service_case_qa_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare approver boolean := public.is_qa_approver();
begin
  -- 승인된 이력: 결재권자만 변경 가능 (승인 취소 포함)
  if old.qa_status = 'approved' and not approver then
    raise exception '품질보증그룹 승인이 끝난 서비스 이력은 수정할 수 없습니다. (QA에 승인 취소 요청)';
  end if;

  if not approver then
    -- 결재 칸은 결재권자만
    new.qa_reviewer    := old.qa_reviewer;
    new.qa_reviewed_by := old.qa_reviewed_by;
    new.qa_reviewed_at := old.qa_reviewed_at;
    new.qa_comment     := old.qa_comment;
    -- 작성자는 '결재 대기'로 상신만 가능 (승인/반려 불가)
    if new.qa_status is distinct from old.qa_status and new.qa_status <> 'pending' then
      new.qa_status := old.qa_status;
    end if;
  end if;

  -- 상신 기록
  if new.qa_status = 'pending' and old.qa_status is distinct from 'pending' then
    new.qa_submitted_at := now();
    new.qa_submitted_by := auth.uid();
    new.qa_reviewer     := null;   -- 재상신 / 승인 취소 → 이전 결재 도장 지움 (의견은 남김)
    new.qa_reviewed_by  := null;
    new.qa_reviewed_at  := null;
  end if;

  -- 결재 기록
  if approver and new.qa_status in ('approved','rejected') and old.qa_status is distinct from new.qa_status then
    new.qa_reviewed_at := now();
    new.qa_reviewed_by := auth.uid();
  end if;

  -- 연계 체크를 끄면 번호/내용도 비움
  if not new.link_complaint then new.complaint_ref := null; new.complaint_summary := null; end if;
  if not new.link_mr then new.mr_ref := null; new.mr_summary := null; end if;

  new.updated_at := now();
  new.updated_by := auth.uid();   -- 최종 수정자
  return new;
end $$;

commit;
