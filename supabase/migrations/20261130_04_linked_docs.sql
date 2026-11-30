-- =====================================================================
-- 고객불만 처리서 / MR 접수증 등록 + 서비스 이력 연계
-- 실행: Supabase > SQL Editor 에 전체 붙여넣고 Run (여러 번 실행해도 안전)
--
--  * linked_docs        : 고객불만 / MR 문서 (번호, 제목, 상태, 내용, 첨부파일)
--  * service_case_links : 서비스 이력 ↔ 문서 연결 (한 MR에 여러 서비스 이력 연결 가능)
--  * 첨부파일은 비공개 저장소 'linked-docs' (본사 계정만 열람)
--  * 연결이 바뀌면 서비스 이력의 연계 구분(단순건/고객불만/MR)과 번호가 자동 갱신
-- =====================================================================

begin;

create table if not exists public.linked_docs (
  id          uuid primary key default gen_random_uuid(),
  doc_type    varchar not null check (doc_type in ('complaint','mr')),
  doc_no      varchar not null,                 -- 고객불만 접수번호 / MR 번호
  title       varchar not null,                 -- 제목
  doc_date    date,                             -- 접수일
  status      varchar,                          -- 접수 / 처리중 / 종결 (MR: 접수 / 검토중 / 반영완료 / 기각)
  summary     text,                             -- 내용 요약
  files       jsonb not null default '[]',      -- [{name, path, size, type}]
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid(),
  updated_at  timestamptz not null default now(),
  unique (doc_type, doc_no)
);

create table if not exists public.service_case_links (
  case_id     uuid not null references public.service_cases(id) on delete cascade,
  doc_id      uuid not null references public.linked_docs(id) on delete cascade,
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid(),
  primary key (case_id, doc_id)
);
create index if not exists service_case_links_doc_idx on public.service_case_links(doc_id);

alter table public.linked_docs        enable row level security;
alter table public.service_case_links enable row level security;

drop policy if exists v2_linked_docs_hq on public.linked_docs;
create policy v2_linked_docs_hq on public.linked_docs for all using (public.is_hq()) with check (public.is_hq());
drop policy if exists v2_case_links_hq on public.service_case_links;
create policy v2_case_links_hq on public.service_case_links for all using (public.is_hq()) with check (public.is_hq());

-- 수정 이력
drop trigger if exists audit_linked_docs on public.linked_docs;
create trigger audit_linked_docs after insert or update or delete on public.linked_docs
  for each row execute function public.write_audit();
drop trigger if exists audit_case_links on public.service_case_links;
create trigger audit_case_links after insert or update or delete on public.service_case_links
  for each row execute function public.write_audit();

-- 서비스 이력의 연계 구분 / 번호 자동 갱신
create or replace function public.sync_case_link_fields(p_case uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.service_cases c set
    link_complaint    = exists (select 1 from service_case_links l join linked_docs d on d.id = l.doc_id where l.case_id = p_case and d.doc_type = 'complaint'),
    complaint_ref     = (select string_agg(d.doc_no, ', ' order by d.doc_no) from service_case_links l join linked_docs d on d.id = l.doc_id where l.case_id = p_case and d.doc_type = 'complaint'),
    complaint_summary = (select string_agg(d.title, ' / ' order by d.doc_no) from service_case_links l join linked_docs d on d.id = l.doc_id where l.case_id = p_case and d.doc_type = 'complaint'),
    link_mr           = exists (select 1 from service_case_links l join linked_docs d on d.id = l.doc_id where l.case_id = p_case and d.doc_type = 'mr'),
    mr_ref            = (select string_agg(d.doc_no, ', ' order by d.doc_no) from service_case_links l join linked_docs d on d.id = l.doc_id where l.case_id = p_case and d.doc_type = 'mr'),
    mr_summary        = (select string_agg(d.title, ' / ' order by d.doc_no) from service_case_links l join linked_docs d on d.id = l.doc_id where l.case_id = p_case and d.doc_type = 'mr')
  where c.id = p_case;
end $$;

create or replace function public.case_links_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.sync_case_link_fields(coalesce(new.case_id, old.case_id));
  return coalesce(new, old);
end $$;

drop trigger if exists case_links_changed on public.service_case_links;
create trigger case_links_changed after insert or delete on public.service_case_links
  for each row execute function public.case_links_changed();

-- 문서 번호/제목이 바뀌면 (승인 전) 연결된 서비스 이력도 갱신
create or replace function public.linked_doc_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists linked_doc_touch on public.linked_docs;
create trigger linked_doc_touch before update on public.linked_docs
  for each row execute function public.linked_doc_touch();

create or replace function public.linked_doc_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if new.doc_no is distinct from old.doc_no or new.title is distinct from old.title or new.doc_type is distinct from old.doc_type then
    for r in select l.case_id from service_case_links l join service_cases c on c.id = l.case_id
              where l.doc_id = new.id and c.qa_status <> 'approved' loop
      perform public.sync_case_link_fields(r.case_id);
    end loop;
  end if;
  return null;
end $$;

drop trigger if exists linked_doc_changed on public.linked_docs;
create trigger linked_doc_changed after update on public.linked_docs
  for each row execute function public.linked_doc_changed();

-- 첨부파일 저장소 (비공개, 본사 계정만)
insert into storage.buckets (id, name, public) values ('linked-docs', 'linked-docs', false)
on conflict (id) do nothing;

drop policy if exists linked_docs_files_read   on storage.objects;
drop policy if exists linked_docs_files_insert on storage.objects;
drop policy if exists linked_docs_files_delete on storage.objects;
create policy linked_docs_files_read   on storage.objects for select to authenticated using (bucket_id = 'linked-docs' and public.is_hq());
create policy linked_docs_files_insert on storage.objects for insert to authenticated with check (bucket_id = 'linked-docs' and public.is_hq());
create policy linked_docs_files_delete on storage.objects for delete to authenticated using (bucket_id = 'linked-docs' and public.is_hq());

commit;
