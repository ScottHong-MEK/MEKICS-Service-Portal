-- =====================================================================
-- MR 번호는 품질보증그룹(hq_qa)만 부여 / 수정  (본사 관리자 hq_admin 도 가능)
-- 실행: Supabase > SQL Editor 에 전체 붙여넣고 Run (여러 번 실행해도 안전)
--  * 번호가 정해지기 전 MR 은 'MR-임시-…' 번호로 저장되고 화면에는 '품질보증 부여 예정' 으로 표시
-- =====================================================================

begin;

create or replace function public.is_qa_member() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('hq_qa','hq_admin') from public.profiles where user_id = auth.uid()), false)
$$;
grant execute on function public.is_qa_member() to authenticated;

create or replace function public.linked_doc_touch() returns trigger
language plpgsql as $$
declare signing boolean := coalesce(current_setting('mek.mr_signing', true), '') = '1';
begin
  new.updated_at := now();

  -- MR 번호 변경은 품질보증만
  if new.doc_type = 'mr' and new.doc_no is distinct from old.doc_no and not public.is_qa_member() then
    raise exception 'MR 번호는 품질보증그룹만 부여/수정할 수 있습니다.';
  end if;

  if not signing then
    new.form := jsonb_set(coalesce(new.form, '{}'), '{signs}', coalesce(old.form->'signs', '{}'::jsonb), true);
    if (old.form->'signs'->'approved') is not null
       and public.mr_part1(new.form) is distinct from public.mr_part1(old.form) then
      raise exception '승인 서명이 끝난 MR의 의뢰부서 작성란은 수정할 수 없습니다. (승인 서명 취소 후 수정)';
    end if;
  end if;
  return new;
end $$;

-- 새 MR 은 품질보증이 아니면 임시 번호로만 등록
create or replace function public.linked_doc_insert_guard() returns trigger
language plpgsql as $$
begin
  new.form := coalesce(new.form, '{}'::jsonb) - 'signs';
  if new.doc_type = 'mr' and position('임시' in new.doc_no) = 0 and not public.is_qa_member() then
    new.doc_no := 'MR-임시-' || to_char(now(), 'YYYYMMDD-HH24MISS') || '-' || substr(md5(random()::text), 1, 3);
  end if;
  return new;
end $$;

commit;
