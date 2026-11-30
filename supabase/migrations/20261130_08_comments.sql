-- =====================================================================
-- 댓글 (서비스 이력 / 고객불만 / MR 건별로 주고받은 내용 기록)
-- 실행: Supabase > SQL Editor 에 전체 붙여넣고 Run (여러 번 실행해도 안전)
--  * 본사 계정은 모두 읽고 쓰기, 수정·삭제는 본인 댓글만 (본사 관리자는 삭제 가능)
--  * 삭제해도 기록은 남기고 화면에는 '삭제된 댓글'로 표시 (수정 이력도 audit_log 에 남음)
-- =====================================================================

begin;

create table if not exists public.comments (
  id           bigint generated always as identity primary key,
  target_type  varchar not null check (target_type in ('case','doc')),   -- case: 서비스 이력 / doc: 고객불만·MR
  target_id    uuid not null,
  body         text not null,
  author       uuid not null default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz,
  deleted      boolean not null default false
);
create index if not exists comments_target_idx on public.comments(target_type, target_id, created_at);

alter table public.comments enable row level security;
drop policy if exists v2_comments_read   on public.comments;
drop policy if exists v2_comments_insert on public.comments;
drop policy if exists v2_comments_update on public.comments;
create policy v2_comments_read   on public.comments for select using (public.is_hq());
create policy v2_comments_insert on public.comments for insert with check (public.is_hq() and author = auth.uid());
create policy v2_comments_update on public.comments for update
  using (author = auth.uid() or public.my_role() = 'hq_admin')
  with check (author = auth.uid() or public.my_role() = 'hq_admin');
-- 물리 삭제는 허용하지 않음 (deleted = true 로 표시)

create or replace function public.comment_guard() returns trigger
language plpgsql as $$
begin
  new.author := old.author; new.target_type := old.target_type; new.target_id := old.target_id; new.created_at := old.created_at;
  if new.body is distinct from old.body then new.updated_at := now(); end if;
  return new;
end $$;
drop trigger if exists comment_guard on public.comments;
create trigger comment_guard before update on public.comments for each row execute function public.comment_guard();

drop trigger if exists audit_comments on public.comments;
create trigger audit_comments after insert or update or delete on public.comments
  for each row execute function public.write_audit();

commit;
