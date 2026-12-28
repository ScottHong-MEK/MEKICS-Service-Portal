-- 2026-12-28 3D Exploded View (제품 3D 분해도)
--  · 3D 모델 파일은 비공개 저장소(exploded-models)에 보관 → 본사 로그인 계정만 조회, 올리기/교체/삭제는 관리자만
--  · 품명·품번은 exploded_parts 표에 저장 → 관리자가 고치면 모두에게 같이 보임
--  · 메뉴 권한에서 '3D Exploded View'를 숨기면 조회도 막힘
insert into storage.buckets (id, name, public) values ('exploded-models', 'exploded-models', false) on conflict (id) do nothing;

create policy exploded_models_read on storage.objects for select to authenticated
  using (bucket_id = 'exploded-models' and public.is_hq() and public.can_menu('exploded'));
create policy exploded_models_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'exploded-models' and public.my_role()::text = 'hq_admin');
create policy exploded_models_update on storage.objects for update to authenticated
  using (bucket_id = 'exploded-models' and public.my_role()::text = 'hq_admin') with check (bucket_id = 'exploded-models' and public.my_role()::text = 'hq_admin');
create policy exploded_models_delete on storage.objects for delete to authenticated
  using (bucket_id = 'exploded-models' and public.my_role()::text = 'hq_admin');

create table if not exists public.exploded_parts (
  id uuid primary key default gen_random_uuid(),
  model_key text not null,              -- 예: MV50/monitor
  cad_name text not null,
  name_ko text, name_en text, drawing_no text, order_no text,
  updated_at timestamptz not null default now(),
  unique (model_key, cad_name)
);
alter table public.exploded_parts enable row level security;
revoke all on public.exploded_parts from anon;
create policy exploded_parts_read on public.exploded_parts for select to authenticated using (public.is_hq() and public.can_menu('exploded'));
create policy exploded_parts_admin on public.exploded_parts for all to authenticated
  using (public.my_role()::text = 'hq_admin') with check (public.my_role()::text = 'hq_admin');
