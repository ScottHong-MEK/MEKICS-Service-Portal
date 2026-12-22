-- 2026-12-22 초도불량을 고객불만의 유형으로 통합 + 고객불만 QA 승인
--  · 서비스 이력의 초도불량 컬럼(early_failure, ef_*, replacement_serial)은 화면에서만 빼고 기존 기록은 보존
--  · 고객불만: QA 승인 상태(대기/승인/반려), 교체 장비 S/N 추가. 승인은 품질보증그룹(hq_qa)과 관리자(hq_admin)만 가능

alter table public.linked_docs
  add column if not exists replacement_serial  varchar,
  add column if not exists qa_approval         varchar not null default 'none'
      check (qa_approval in ('none','pending','approved','rejected')),
  add column if not exists qa_approval_by      uuid,
  add column if not exists qa_approval_name    varchar,
  add column if not exists qa_approval_at      timestamptz,
  add column if not exists qa_approval_comment text;

update public.linked_docs set qa_approval = 'pending' where doc_type = 'complaint' and qa_approval = 'none';

create or replace function public.complaint_z_approval_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare approver boolean := public.is_qa_member();
begin
  if new.doc_type <> 'complaint' then
    new.qa_approval := 'none'; new.qa_approval_by := null; new.qa_approval_name := null;
    new.qa_approval_at := null; new.qa_approval_comment := null; new.replacement_serial := null;
    return new;
  end if;

  new.replacement_serial := nullif(upper(btrim(new.replacement_serial)), '');
  if new.form->>'category' = '초도불량' and coalesce(btrim(new.form->>'serial_number'), '') = '' then
    raise exception '초도불량은 시리얼 번호가 필요합니다.';
  end if;

  if tg_op = 'INSERT' then
    new.qa_approval := 'pending'; new.qa_approval_by := null; new.qa_approval_name := null;
    new.qa_approval_at := null; new.qa_approval_comment := null;
    if not public.is_hq() then new.replacement_serial := null; end if;
    return new;
  end if;

  if not public.is_hq() then new.replacement_serial := old.replacement_serial; end if;

  if approver and new.qa_approval is distinct from old.qa_approval then
    if new.qa_approval in ('approved','rejected') then
      if new.qa_approval = 'rejected' and coalesce(btrim(new.qa_approval_comment), '') = '' then
        raise exception '반려 사유를 입력해 주세요.';
      end if;
      new.qa_approval_by   := auth.uid();
      new.qa_approval_name := (select full_name from public.profiles where user_id = auth.uid());
      new.qa_approval_at   := now();
    else
      new.qa_approval := 'pending'; new.qa_approval_by := null; new.qa_approval_name := null;
      new.qa_approval_at := null; new.qa_approval_comment := null;
    end if;
  else
    new.qa_approval := old.qa_approval; new.qa_approval_by := old.qa_approval_by;
    new.qa_approval_name := old.qa_approval_name; new.qa_approval_at := old.qa_approval_at;
    new.qa_approval_comment := old.qa_approval_comment;
  end if;

  -- 승인된 건의 유형 / 시리얼은 승인자만 변경
  if old.qa_approval = 'approved' and not approver
     and (new.form->>'category' is distinct from old.form->>'category'
       or new.form->>'serial_number' is distinct from old.form->>'serial_number') then
    raise exception 'QA 승인이 끝난 건의 유형과 시리얼 번호는 수정할 수 없습니다.';
  end if;
  return new;
end $$;
revoke execute on function public.complaint_z_approval_guard() from public, anon, authenticated;

drop trigger if exists complaint_z_approval_guard on public.linked_docs;
create trigger complaint_z_approval_guard before insert or update on public.linked_docs
  for each row execute function public.complaint_z_approval_guard();
