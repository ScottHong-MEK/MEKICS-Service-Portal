-- 2026-12-22 정밀 점검 후속 조치
--  1) MR '승인' 서명은 최종 승인 권한자(그룹장/팀장)와 관리자만
--  2) QA 승인이 끝난 고객불만은 작성자가 삭제할 수 없음 (관리자만)
--  3) 유로 가격 = 달러와 같은 숫자 (eur_rate 0.9 → 1.0, 2027년 기준)
--  4) 백업용: 표 구조 / 권한 규칙 / 함수 내보내기 (관리자만)
--  5) 트리거 함수를 외부에서 직접 호출하지 못하게 정리

create or replace function public.mr_sign(p_doc uuid, p_slot text, p_on boolean)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare
  cur jsonb;
  me record;
begin
  if not public.is_hq() then raise exception '권한이 없습니다.'; end if;
  if p_slot not in ('prepared','reviewed','approved','dev_lead','dev_head') then raise exception '잘못된 서명 칸입니다.'; end if;
  if p_on and p_slot = 'approved' and coalesce(public.my_role(), '') <> 'hq_admin' and coalesce(public.my_approval_level(), '') <> 'final' then
    raise exception '승인 서명은 최종 승인 권한자(그룹장/팀장)만 할 수 있습니다.';
  end if;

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
end $function$;

alter policy v2_linked_docs_hq_delete on public.linked_docs
  using (is_hq() and (my_role()::text = 'hq_admin' or (created_by = auth.uid() and qa_approval <> 'approved')));

update public.price_settings set value = '1.0', updated_at = now() where key = 'eur_rate';

create or replace function public.portal_backup_schema() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if coalesce(public.my_role(), '') <> 'hq_admin' then raise exception '관리자만 사용할 수 있습니다.'; end if;
  return jsonb_build_object(
    'schema_columns', (select jsonb_agg(jsonb_build_object('t',table_name,'c',column_name,'type',data_type,'null',is_nullable,'def',column_default) order by table_name, ordinal_position) from information_schema.columns where table_schema='public'),
    'constraints', (select jsonb_agg(jsonb_build_object('t',conrelid::regclass::text,'n',conname,'d',pg_get_constraintdef(oid))) from pg_constraint where connamespace='public'::regnamespace),
    'indexes', (select jsonb_agg(indexdef) from pg_indexes where schemaname='public'),
    'functions', (select jsonb_agg(pg_get_functiondef(oid)) from pg_proc where pronamespace='public'::regnamespace and prokind='f'),
    'triggers', (select jsonb_agg(pg_get_triggerdef(oid)) from pg_trigger where not tgisinternal and tgrelid in (select oid from pg_class where relnamespace='public'::regnamespace)),
    'views', (select jsonb_agg(jsonb_build_object('n',viewname,'d',definition)) from pg_views where schemaname='public'),
    'policies', (select jsonb_agg(to_jsonb(p)) from pg_policies p where schemaname in ('public','storage')),
    'buckets', (select jsonb_agg(jsonb_build_object('id',id,'public',public)) from storage.buckets));
end $function$;
revoke execute on function public.portal_backup_schema() from public, anon;
grant execute on function public.portal_backup_schema() to authenticated;

revoke execute on function public.complaint_insert_guard() from public, anon, authenticated;
revoke execute on function public.complaint_update_guard() from public, anon, authenticated;
revoke execute on function public.doc_relation_guard() from public, anon, authenticated;
revoke execute on function public.log_price_change() from public, anon, authenticated;
