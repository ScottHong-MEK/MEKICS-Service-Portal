-- =====================================================================
-- MR (Modification Request, MSF-730-026 Rev.06) 웹 작성 + 서명
-- 실행: Supabase > SQL Editor 에 전체 붙여넣고 Run (여러 번 실행해도 안전)
--
--  * linked_docs.form : MR 양식 내용 (1. 의뢰부서 / 2. 검토부서 / 3. 검토사항 / 4. 회의 / 비고)
--  * 서명은 mr_sign() 함수로만 가능 → 로그인한 본인 이름/서명으로만 찍힘
--  * '승인' 서명 후에는 1. 의뢰부서 작성란이 잠김 (승인 서명 취소 시 다시 수정 가능)
-- =====================================================================

begin;

alter table public.linked_docs add column if not exists form jsonb not null default '{}';

-- 1. 의뢰부서 작성란 항목 (승인 후 잠김)
create or replace function public.mr_part1(f jsonb) returns jsonb
language sql immutable as $$
  select coalesce(jsonb_object_agg(k, f->k), '{}'::jsonb)
    from unnest(array['writer_name','writer_dept','write_date','title','model','part_name','req_types','priority','content','request','attachments_note']) k
   where f ? k
$$;

-- 저장 규칙: 서명 칸은 mr_sign() 으로만 변경, 승인 후 1번 작성란 잠금
create or replace function public.linked_doc_touch() returns trigger
language plpgsql as $$
declare signing boolean := coalesce(current_setting('mek.mr_signing', true), '') = '1';
begin
  new.updated_at := now();
  if not signing then
    new.form := jsonb_set(coalesce(new.form, '{}'), '{signs}', coalesce(old.form->'signs', '{}'::jsonb), true);
    if (old.form->'signs'->'approved') is not null
       and public.mr_part1(new.form) is distinct from public.mr_part1(old.form) then
      raise exception '승인 서명이 끝난 MR의 의뢰부서 작성란은 수정할 수 없습니다. (승인 서명 취소 후 수정)';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists linked_doc_touch on public.linked_docs;
create trigger linked_doc_touch before update on public.linked_docs
  for each row execute function public.linked_doc_touch();

-- 신규 등록 시 서명 칸 임의 입력 방지
create or replace function public.linked_doc_insert_guard() returns trigger
language plpgsql as $$
begin
  new.form := coalesce(new.form, '{}'::jsonb) - 'signs';
  return new;
end $$;

drop trigger if exists linked_doc_insert_guard on public.linked_docs;
create trigger linked_doc_insert_guard before insert on public.linked_docs
  for each row execute function public.linked_doc_insert_guard();

-- 서명 / 서명 취소
--  slot: prepared(작성) / reviewed(검토) / approved(승인) / dev_lead(개발 팀장) / dev_head(개발 본부장)
create or replace function public.mr_sign(p_doc uuid, p_slot text, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  cur jsonb;
  me record;
begin
  if not public.is_hq() then raise exception '권한이 없습니다.'; end if;
  if p_slot not in ('prepared','reviewed','approved','dev_lead','dev_head') then raise exception '잘못된 서명 칸입니다.'; end if;

  select form->'signs'->p_slot into cur from public.linked_docs where id = p_doc and doc_type = 'mr' for update;
  if not found then raise exception 'MR을 찾을 수 없습니다.'; end if;
  select p.user_id, coalesce(p.full_name, p.email) as name, p."position" as pos into me from public.profiles p where p.user_id = auth.uid();

  perform set_config('mek.mr_signing', '1', true);
  if p_on then
    if cur is not null then raise exception '이미 서명된 칸입니다.'; end if;
    update public.linked_docs
       set form = jsonb_set(case when coalesce(form, '{}') ? 'signs' then form else coalesce(form, '{}') || '{"signs":{}}' end,
                            array['signs', p_slot],
                            jsonb_build_object('uid', me.user_id, 'name', me.name, 'position', me.pos, 'at', now()), true)
     where id = p_doc;
  else
    if cur is null then return (select form from public.linked_docs where id = p_doc); end if;
    if (cur->>'uid')::uuid is distinct from auth.uid() and public.my_role() <> 'hq_admin' then
      raise exception '본인 서명만 취소할 수 있습니다.';
    end if;
    update public.linked_docs set form = form #- array['signs', p_slot] where id = p_doc;
  end if;
  perform set_config('mek.mr_signing', '', true);
  return (select form from public.linked_docs where id = p_doc);
end $$;

grant execute on function public.mr_sign(uuid, text, boolean) to authenticated;

commit;
