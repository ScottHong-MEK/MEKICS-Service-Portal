-- =====================================================================
-- 고객불만 / MR 분리 + 대리점 고객불만 접수
-- 실행: Supabase > SQL Editor 에 전체 붙여넣고 Run (여러 번 실행해도 안전)
--
--  * 고객불만 : 대리점(또는 본사가 대리점 대신)이 접수하는 성능/기능/불편사항/개선요청
--               → 본사 내부 검토 → 필요하면 MR 로 진행
--  * MR       : 품질회의에서 결정된 사항만 MR 로 등록 (기존과 동일, 본사 전용)
--  * 대리점 계정 : 자기 대리점의 고객불만만 조회·등록 (같은 대리점 직원끼리 공유)
--                  접수 상태일 때만 수정 가능, 본사 답변/상태/번호는 수정 불가
--                  본사 내부 검토 의견은 댓글(본사 전용)로 남기므로 대리점에 보이지 않음
--  * 고객불만 번호 : CC-YYMM-### 자동 부여
--  * doc_relations : 고객불만 ↔ MR 연결 (본사 전용, 고객불만 여러 건 → MR 1건 가능)
-- =====================================================================

begin;

-- 1) 고객불만 전용 칼럼
alter table public.linked_docs add column if not exists dealer_code   varchar;
alter table public.linked_docs add column if not exists hq_response   text;          -- 본사 처리 내용 (대리점 공개)
alter table public.linked_docs add column if not exists response_date date;
alter table public.linked_docs add column if not exists response_by   varchar;
create index if not exists linked_docs_dealer_idx on public.linked_docs(dealer_code) where doc_type = 'complaint';

-- 2) 고객불만 번호 자동 부여 (CC-YYMM-###) + 대리점 등록 시 대리점/상태 고정
create or replace function public.complaint_insert_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  ym text := to_char(coalesce(new.doc_date, (now() at time zone 'Asia/Seoul')::date), 'YYMM');
  n  int;
begin
  if new.doc_type <> 'complaint' then return new; end if;

  if not public.is_hq() then
    new.dealer_code   := public.my_dealer();
    new.status        := '접수';
    new.hq_response   := null;
    new.response_date := null;
    new.response_by   := null;
  end if;

  if new.doc_no is null or btrim(new.doc_no) = '' or new.doc_no like 'CC-자동%' then
    perform pg_advisory_xact_lock(hashtext('complaint_no_' || ym));
    select coalesce(max(substring(doc_no from '^CC-' || ym || '-(\d+)$')::int), 0) + 1 into n
      from linked_docs where doc_type = 'complaint' and doc_no ~ ('^CC-' || ym || '-\d+$');
    new.doc_no := 'CC-' || ym || '-' || lpad(n::text, 3, '0');
  end if;
  return new;
end $$;

drop trigger if exists complaint_insert_guard on public.linked_docs;
create trigger complaint_insert_guard before insert on public.linked_docs
  for each row execute function public.complaint_insert_guard();

-- 3) 대리점이 수정할 때 본사 칸은 그대로 유지
create or replace function public.complaint_update_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.doc_type = 'complaint' and not public.is_hq() then
    new.doc_type      := old.doc_type;
    new.doc_no        := old.doc_no;
    new.dealer_code   := old.dealer_code;
    new.status        := old.status;
    new.hq_response   := old.hq_response;
    new.response_date := old.response_date;
    new.response_by   := old.response_by;
    new.created_by    := old.created_by;
  end if;
  return new;
end $$;

drop trigger if exists complaint_update_guard on public.linked_docs;
create trigger complaint_update_guard before update on public.linked_docs
  for each row execute function public.complaint_update_guard();

-- 4) 대리점 권한 (자기 대리점 고객불만만)
drop policy if exists v2_linked_docs_dealer_select on public.linked_docs;
drop policy if exists v2_linked_docs_dealer_insert on public.linked_docs;
drop policy if exists v2_linked_docs_dealer_update on public.linked_docs;
create policy v2_linked_docs_dealer_select on public.linked_docs for select to authenticated
  using (doc_type = 'complaint' and dealer_code is not null and dealer_code = public.my_dealer());
create policy v2_linked_docs_dealer_insert on public.linked_docs for insert to authenticated
  with check (doc_type = 'complaint' and public.my_dealer() is not null and dealer_code = public.my_dealer());
create policy v2_linked_docs_dealer_update on public.linked_docs for update to authenticated
  using (doc_type = 'complaint' and dealer_code = public.my_dealer() and status = '접수')
  with check (doc_type = 'complaint' and dealer_code = public.my_dealer());

-- 5) 첨부파일: 대리점은 자기 고객불만 폴더({문서 id}/...)만
create or replace function public.can_access_doc_folder(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_hq() or exists (
    select 1 from linked_docs d
     where d.id::text = split_part(p_name, '/', 1)
       and d.doc_type = 'complaint' and d.dealer_code is not null and d.dealer_code = public.my_dealer())
$$;
revoke all on function public.can_access_doc_folder(text) from public, anon;
grant execute on function public.can_access_doc_folder(text) to authenticated;

drop policy if exists linked_docs_files_read   on storage.objects;
drop policy if exists linked_docs_files_insert on storage.objects;
drop policy if exists linked_docs_files_delete on storage.objects;
create policy linked_docs_files_read   on storage.objects for select to authenticated using (bucket_id = 'linked-docs' and public.can_access_doc_folder(name));
create policy linked_docs_files_insert on storage.objects for insert to authenticated with check (bucket_id = 'linked-docs' and public.can_access_doc_folder(name));
create policy linked_docs_files_delete on storage.objects for delete to authenticated using (bucket_id = 'linked-docs' and public.can_access_doc_folder(name));

-- 6) 고객불만 ↔ MR 연결 (본사 전용)
create table if not exists public.doc_relations (
  complaint_id uuid not null references public.linked_docs(id) on delete cascade,
  mr_id        uuid not null references public.linked_docs(id) on delete cascade,
  created_at   timestamptz not null default now(),
  created_by   uuid default auth.uid(),
  primary key (complaint_id, mr_id)
);
create index if not exists doc_relations_mr_idx on public.doc_relations(mr_id);

create or replace function public.doc_relation_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from linked_docs where id = new.complaint_id and doc_type = 'complaint') then
    raise exception '고객불만 문서만 연결할 수 있습니다.';
  end if;
  if not exists (select 1 from linked_docs where id = new.mr_id and doc_type = 'mr') then
    raise exception 'MR 문서만 연결할 수 있습니다.';
  end if;
  return new;
end $$;

drop trigger if exists doc_relation_guard on public.doc_relations;
create trigger doc_relation_guard before insert or update on public.doc_relations
  for each row execute function public.doc_relation_guard();

alter table public.doc_relations enable row level security;
drop policy if exists doc_relations_hq on public.doc_relations;
create policy doc_relations_hq on public.doc_relations for all to authenticated
  using (public.is_hq()) with check (public.is_hq());

drop trigger if exists audit_doc_relations on public.doc_relations;
create trigger audit_doc_relations after insert or update or delete on public.doc_relations
  for each row execute function public.write_audit();

commit;
