-- =====================================================================
-- 결재 권한(계정별) + 서명 + 마이페이지
-- 실행: Supabase > SQL Editor 에 전체 붙여넣고 Run (여러 번 실행해도 안전)
--
--  결재 권한 (profiles.approval_level)
--    none   : 결재 불가
--    review : 검토 (팀원)        → 레포트 '검토' 칸에 서명
--    final  : 최종 승인 (그룹장/팀장) → 레포트 '승인' 칸에 서명
--  결재 흐름: 결재 대기 → (팀원) 검토 완료 → (그룹장/팀장) 최종 승인
--            그룹장/팀장은 결재 대기 상태에서 바로 최종 승인도 가능
-- =====================================================================

begin;

-- 1. 프로필: 직책 / 부서 / 연락처 / 결재 권한 / 서명
alter table public.profiles
  add column if not exists "position"     varchar,
  add column if not exists department     varchar,
  add column if not exists phone          varchar,
  add column if not exists approval_level varchar not null default 'none',
  add column if not exists signature      text;          -- 서명 이미지 (PNG data URL)

alter table public.profiles drop constraint if exists profiles_approval_level_check;
alter table public.profiles add constraint profiles_approval_level_check
  check (approval_level in ('none','review','final'));

-- 기본값: 본사 관리자 = 최종 승인, 품질보증그룹 = 검토 (관리자 설정에서 변경)
update public.profiles set approval_level = 'final'  where role = 'hq_admin' and approval_level = 'none';
update public.profiles set approval_level = 'review' where role = 'hq_qa'    and approval_level = 'none';

create or replace function public.my_approval_level() returns varchar
language sql stable security definer set search_path = public as $$
  select coalesce((select approval_level from public.profiles where user_id = auth.uid()), 'none')
$$;

-- 결재권자 = 결재 권한이 있는 계정
create or replace function public.is_qa_approver() returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_approval_level() in ('review','final')
$$;

-- 2. 서비스 이력: '검토 완료' 단계 + 검토자 칸
alter table public.service_cases drop constraint if exists service_cases_qa_status_check;
alter table public.service_cases add constraint service_cases_qa_status_check
  check (qa_status in ('none','pending','reviewed','approved','rejected'));

alter table public.service_cases
  add column if not exists qa_checker     varchar,      -- 검토자 이름
  add column if not exists qa_checked_by  uuid,
  add column if not exists qa_checked_at  timestamptz;

-- 3. 결재 규칙 (DB에서 강제)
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

-- 신규 접수: 접수자 = 로그인 계정 (자동), 결재 칸 임의 입력 방지
create or replace function public.service_case_qa_insert_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then new.created_by := auth.uid(); end if;
  if new.qa_status not in ('none','pending') then new.qa_status := 'none'; end if;
  new.qa_reviewer := null; new.qa_reviewed_by := null; new.qa_reviewed_at := null;
  new.qa_checker  := null; new.qa_checked_by  := null; new.qa_checked_at  := null;
  new.qa_comment  := null;
  if new.qa_status = 'pending' then new.qa_submitted_at := now(); new.qa_submitted_by := auth.uid(); end if;
  return new;
end $$;

-- 4. 레포트 서명란용: 이름 / 직책 / 서명 (로그인한 사용자 누구나 조회 — 대리점 레포트 출력 포함)
create or replace function public.signature_cards(ids uuid[])
returns table(user_id uuid, full_name varchar, "position" varchar, signature text)
language sql stable security definer set search_path = public as $$
  select p.user_id, coalesce(p.full_name, p.email), p."position", p.signature
    from public.profiles p
   where p.user_id = any(ids) and auth.uid() is not null
$$;

-- 5. 마이페이지: 본인 정보 수정 (역할 / 결재 권한은 관리자만)
create or replace function public.update_my_profile(p_full_name text, p_phone text, p_department text, p_signature text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if p_signature is not null and length(p_signature) > 300000 then raise exception '서명 이미지가 너무 큽니다.'; end if;
  update public.profiles
     set full_name = nullif(trim(p_full_name), ''), phone = nullif(trim(p_phone), ''),
         department = nullif(trim(p_department), ''), signature = p_signature
   where user_id = auth.uid();
end $$;

grant execute on function public.signature_cards(uuid[]) to authenticated;
grant execute on function public.update_my_profile(text, text, text, text) to authenticated;
grant execute on function public.my_approval_level() to authenticated;

commit;
