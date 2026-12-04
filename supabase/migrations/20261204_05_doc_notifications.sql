-- 2026-12-04 고객불만 / MR 문서 접수 알림 메일 발송 기록 (같은 문서에 같은 알림 한 번만)
--  * 메일 발송 함수(notify-case, 서버 전용 키)만 기록 → 화면에서는 읽기/쓰기 불가
create table if not exists public.doc_notifications (
  doc_id   uuid not null references public.linked_docs(id) on delete cascade,
  kind     varchar not null check (kind in ('complaint','mr')),
  sent_to  text,
  sent_at  timestamptz not null default now(),
  primary key (doc_id, kind)
);
alter table public.doc_notifications enable row level security;
