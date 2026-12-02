-- 포털 서비스 접수번호: CS + 접수일(YYMMDD, 한국시간) + 월별 순번 4자리 (월 최대 9,999건)
--   예) 2026-12-02 첫 접수 → CS2612020001, 12월 5일 두 번째 → CS2612050002
--   MSM에서 가져온 CF… 번호는 그대로 유지. 화면에서 보내는 임시번호(CS-xxxxxx)는 저장 시 자동으로 바뀜
create or replace function public.assign_case_number() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  d    date := (coalesce(new.created_at, now()) at time zone 'Asia/Seoul')::date;
  ym   text := to_char(d, 'YYMM');
  seq  int;
begin
  if new.case_number is not null and new.case_number <> '' and new.case_number not like 'CS-%' then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('case_no_' || ym));
  select coalesce(max(right(case_number, 4)::int), 0) + 1 into seq
    from public.service_cases
   where case_number ~ ('^CS' || ym || '[0-9]{2}[0-9]{4}$');
  if seq > 9999 then raise exception '이번 달 접수번호(9,999건)를 모두 사용했습니다.'; end if;
  new.case_number := 'CS' || to_char(d, 'YYMMDD') || lpad(seq::text, 4, '0');
  return new;
end $$;
revoke execute on function public.assign_case_number() from public, anon, authenticated;
drop trigger if exists trg_assign_case_number on public.service_cases;
create trigger trg_assign_case_number before insert on public.service_cases
  for each row execute function public.assign_case_number();
update public.service_cases set case_number = 'CS' || to_char((created_at at time zone 'Asia/Seoul')::date, 'YYMMDD') || '0001'
 where case_number = 'CS-113626';
