-- 2026-12-02 보안 강화
-- 1) 로그인 없이(공개 키만으로) 장비·매출 데이터를 읽고 넣을 수 있던 예전 규칙 삭제
--    → 본사 계정(is_hq)과 대리점 본인 장비(v2_equipments_dealer) 규칙만 남김
drop policy if exists "Allow public read access on equipments"    on public.equipments;
drop policy if exists "Allow public insert access on equipments"  on public.equipments;
drop policy if exists "Allow public read access on sales_records"   on public.sales_records;
drop policy if exists "Allow public insert access on sales_records" on public.sales_records;

-- 2) 관리자 권한으로 도는 함수(SECURITY DEFINER)를 로그인 안 한 사람이 직접 호출하지 못하게
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.prorettype = 'trigger'::regtype as is_trigger
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    if f.is_trigger then
      -- 트리거 함수는 화면에서 직접 부를 일이 없음
      execute format('revoke execute on function %s from authenticated', f.sig);
    else
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;

-- 3) 함수 search_path 고정 (다른 스키마의 같은 이름 객체로 바꿔치기 방지)
alter function public.linked_doc_touch()        set search_path = public;
alter function public.linked_doc_insert_guard() set search_path = public;
alter function public.comment_guard()           set search_path = public;
alter function public.installation_touch()      set search_path = public;
alter function public.mr_part1(jsonb)           set search_path = public;
