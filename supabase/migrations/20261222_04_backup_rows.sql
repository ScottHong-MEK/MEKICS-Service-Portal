-- 2026-12-22 백업 속도 개선: 행마다 권한을 다시 확인하지 않고, 관리자 확인 1회 후 마지막 키 다음부터 이어서 읽음
create or replace function public.portal_backup_rows(p_table text, p_after text default null, p_limit int default 4000)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare
  rel oid; keys text[]; keytype text; filt text; res jsonb;
begin
  if coalesce(public.my_role(), '') <> 'hq_admin' then raise exception '관리자만 사용할 수 있습니다.'; end if;
  select c.oid into rel from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname = p_table;
  if rel is null then raise exception '표를 찾을 수 없습니다: %', p_table; end if;
  select array_agg(a.attname::text order by a.attnum), min(format_type(a.atttypid, a.atttypmod)) into keys, keytype
    from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
   where i.indrelid = rel and i.indisprimary;
  -- 부품 구성의 최초 업로드 이력은 용량 때문에 제외
  filt := case when p_table = 'audit_log' then 'table_name <> ''equipment_components''' else 'true' end;

  if coalesce(array_length(keys, 1), 0) = 1 then
    execute format(
      'with r as (select * from public.%1$I where %2$s and ($1 is null or %3$I > $1::%4$s) order by %3$I limit $2)
       select jsonb_build_object(''rows'', coalesce((select json_agg(r order by r.%3$I) from r), ''[]''::json), ''last'', (select r.%3$I::text from r order by r.%3$I desc limit 1),
         ''total'', case when $1 is null then (select count(*) from public.%1$I where %2$s) end)', p_table, filt, keys[1], keytype)
      into res using p_after, p_limit;
  else
    execute format('select jsonb_build_object(''rows'', coalesce(json_agg(r), ''[]''::json), ''last'', null, ''total'', count(*)) from public.%I r', p_table) into res;
  end if;
  return res;
end $function$;
revoke execute on function public.portal_backup_rows(text, text, int) from public, anon;
grant execute on function public.portal_backup_rows(text, text, int) to authenticated;
