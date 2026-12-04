-- =====================================================================
-- 2026-12-04 QA 미팅 건의사항
--  1) 서비스 레포트 국가코드 (ISO 3166-1 alpha-3, 예: 대한민국 = KOR)
--  2) 초도불량 (출고 후 3개월 이내): 서비스팀 체크 → 품질보증그룹 인정/불인정 → 교체 제품 S/N 기입
--     (이후 영업관리 출고요청 등은 포털 밖에서 처리)
--  4) 고객불만·초도불량 메일 알림: 같은 건에 메일이 두 번 가지 않도록 발송 시각 기록
-- 실행: Supabase > SQL Editor 에 전체 붙여넣고 Run (여러 번 실행해도 안전)
-- =====================================================================

begin;

alter table public.service_cases
  add column if not exists country_code        varchar(3),                       -- ISO 3166-1 alpha-3
  add column if not exists early_failure       boolean not null default false,   -- 초도불량 체크
  add column if not exists ef_status           varchar not null default 'none'
      check (ef_status in ('none','pending','approved','rejected')),            -- 미해당 / QA 판정 대기 / 인정 / 불인정
  add column if not exists ef_decided_by       uuid,
  add column if not exists ef_decided_at       timestamptz,
  add column if not exists ef_comment          text,                             -- QA 판정 의견
  add column if not exists replacement_serial  varchar;                          -- 교체 출고된 제품 S/N

create index if not exists service_cases_ef_status_idx on public.service_cases(ef_status) where early_failure;

-- 초도불량 판정 규칙 (DB에서 강제)
--  * 체크하면 자동으로 'QA 판정 대기', 체크를 풀면 판정 기록도 지움
--  * 인정/불인정과 판정 칸은 결재권자(품질보증그룹·관리자)만 변경
create or replace function public.service_case_ef_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare approver boolean := public.is_qa_approver();
begin
  if new.country_code is not null then
    new.country_code := nullif(upper(trim(new.country_code)), '');
  end if;

  if not new.early_failure then
    new.ef_status := 'none'; new.ef_decided_by := null; new.ef_decided_at := null; new.ef_comment := null;
    return new;
  end if;

  if not approver then
    if tg_op = 'INSERT' then
      new.ef_status := 'pending'; new.ef_decided_by := null; new.ef_decided_at := null; new.ef_comment := null;
    else
      -- 판정이 끝난 뒤 체크를 다시 켠 경우가 아니면 판정 칸은 그대로
      if old.early_failure then
        new.ef_status := old.ef_status; new.ef_decided_by := old.ef_decided_by;
        new.ef_decided_at := old.ef_decided_at; new.ef_comment := old.ef_comment;
      else
        new.ef_status := 'pending'; new.ef_decided_by := null; new.ef_decided_at := null; new.ef_comment := null;
      end if;
    end if;
  else
    if new.ef_status = 'none' then new.ef_status := 'pending'; end if;
    if new.ef_status in ('approved','rejected')
       and (tg_op = 'INSERT' or old.ef_status is distinct from new.ef_status) then
      new.ef_decided_by := auth.uid(); new.ef_decided_at := now();
    elsif new.ef_status = 'pending' then
      new.ef_decided_by := null; new.ef_decided_at := null;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.service_case_ef_guard() from public, anon, authenticated;

drop trigger if exists service_case_ef_guard on public.service_cases;
create trigger service_case_ef_guard before insert or update on public.service_cases
  for each row execute function public.service_case_ef_guard();

-- 알림 메일 발송 기록 (같은 건에 같은 알림이 두 번 가지 않도록)
--  * 메일 발송 함수(notify-case, 서버 전용 키)만 기록 → 화면에서는 읽기/쓰기 불가
create table if not exists public.case_notifications (
  case_id  uuid not null references public.service_cases(id) on delete cascade,
  kind     varchar not null check (kind in ('complaint','early_failure')),
  sent_to  text,
  sent_at  timestamptz not null default now(),
  primary key (case_id, kind)
);
alter table public.case_notifications enable row level security;

commit;
