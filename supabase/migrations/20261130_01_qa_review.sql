-- =====================================================================
-- 서비스 이력 ↔ 고객불만 / MR 연계 + 품질보증그룹(QA) 결재
-- 실행: Supabase > SQL Editor 에 전체 붙여넣고 Run (여러 번 실행해도 안전)
--
--  * 새 역할 hq_qa (품질보증그룹): 본사 계정으로 모든 서비스 이력 조회 + 결재(승인/반려)
--  * 서비스 이력마다 연계 구분: 단순건 / 고객불만 연계 / MR 연계 (둘 다 가능)
--      - 고객불만: MDM 고객불만 접수번호 + 접수 내용
--      - MR: MR 번호 + 내용
--  * 결재 흐름: 서비스팀 작성 → 수리 완료 저장 시 '결재 대기' 상신 → 품질보증그룹 승인/반려
--      - 승인/반려와 결재 칸은 품질보증그룹(hq_qa)과 본사 관리자(hq_admin)만 변경 가능
--      - 승인된 이력은 잠김 (수정하려면 QA가 승인 취소 → 재상신)
--      - 반려된 이력은 서비스팀이 수정 후 다시 저장하면 자동으로 재상신
-- =====================================================================

begin;

-- 1. 역할 추가: hq_qa (품질보증그룹)
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('hq_admin','hq_engineer','hq_qa','dealer_admin','dealer_engineer'));

-- 본사 계정 판단에 QA 포함 (전체 서비스 이력 조회)
create or replace function public.is_hq() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('hq_admin','hq_engineer','hq_qa') from public.profiles where user_id = auth.uid()), false)
$$;

-- 결재 권한자: 품질보증그룹 + 본사 관리자
create or replace function public.is_qa_approver() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('hq_qa','hq_admin') from public.profiles where user_id = auth.uid()), false)
$$;

-- 2. 서비스 이력: 연계 구분 + QA 결재 칸
alter table public.service_cases
  add column if not exists link_complaint     boolean not null default false,  -- 고객불만 연계
  add column if not exists complaint_ref      varchar,                         -- 고객불만 접수번호 (MDM)
  add column if not exists complaint_summary  text,                            -- 고객불만 접수 내용
  add column if not exists link_mr            boolean not null default false,  -- MR 연계
  add column if not exists mr_ref             varchar,                         -- MR 번호
  add column if not exists mr_summary         text,                            -- MR 내용
  add column if not exists qa_status          varchar not null default 'none'
      check (qa_status in ('none','pending','approved','rejected')),           -- 미상신 / 결재대기 / 승인 / 반려
  add column if not exists qa_submitted_at    timestamptz,
  add column if not exists qa_submitted_by    uuid,
  add column if not exists qa_reviewer        varchar,                         -- 결재자 이름
  add column if not exists qa_reviewed_by     uuid,
  add column if not exists qa_reviewed_at     timestamptz,
  add column if not exists qa_comment         text;                            -- 결재 의견 / 반려 사유

create index if not exists service_cases_qa_status_idx on public.service_cases(qa_status);

-- 이미 완료(Closed)된 기존 이력은 결재 대기로 올려 둠
update public.service_cases set qa_status = 'pending', qa_submitted_at = coalesce(qa_submitted_at, now())
 where status = 'Closed' and qa_status = 'none';

-- 3. 결재 규칙 (DB에서 강제 → 화면을 우회해도 지켜짐)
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
  return new;
end $$;

drop trigger if exists service_case_qa_guard on public.service_cases;
create trigger service_case_qa_guard before update on public.service_cases
  for each row execute function public.service_case_qa_guard();

-- 신규 접수 시 결재 칸 임의 입력 방지
create or replace function public.service_case_qa_insert_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_qa_approver() then
    if new.qa_status not in ('none','pending') then new.qa_status := 'none'; end if;
    new.qa_reviewer := null; new.qa_reviewed_by := null; new.qa_reviewed_at := null; new.qa_comment := null;
  end if;
  if new.qa_status = 'pending' then new.qa_submitted_at := now(); new.qa_submitted_by := auth.uid(); end if;
  return new;
end $$;

drop trigger if exists service_case_qa_insert_guard on public.service_cases;
create trigger service_case_qa_insert_guard before insert on public.service_cases
  for each row execute function public.service_case_qa_insert_guard();

commit;

-- 품질보증그룹 계정 지정 예시 (관리자 설정 화면에서 '품질보증그룹'으로 바꿔도 됩니다)
-- update public.profiles set role = 'hq_qa' where email = '품질보증담당자@mek-ics.com';
