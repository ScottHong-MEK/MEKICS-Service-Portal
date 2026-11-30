-- =====================================================================
-- 영문 이름 (한국어 화면 → 한글 이름, EN 화면 → 영문 이름 자동 표시)
-- 실행: Supabase > SQL Editor 에 전체 붙여넣고 Run (여러 번 실행해도 안전)
--  * profiles.full_name = 한글 이름 (기존 칸), profiles.name_en = 영문 이름 (새 칸)
--  * 영문 이름이 비어 있으면 EN 화면에서도 한글 이름 표시
--  * 마이페이지에서 본인이 영문 이름 입력
-- =====================================================================

begin;

alter table public.profiles add column if not exists name_en varchar;

-- 서명/이름 카드: 영문 이름도 함께 반환 (반환 형태가 바뀌어 다시 만듦)
drop function if exists public.signature_cards(uuid[]);
create function public.signature_cards(ids uuid[])
returns table(user_id uuid, full_name varchar, name_en varchar, "position" varchar, signature text)
language sql stable security definer set search_path = public as $$
  select p.user_id, coalesce(p.full_name, p.name_en, p.email), p.name_en, p."position", p.signature
    from public.profiles p
   where p.user_id = any(ids) and auth.uid() is not null
$$;
grant execute on function public.signature_cards(uuid[]) to authenticated;

-- 마이페이지 저장: 영문 이름 추가
drop function if exists public.update_my_profile(text, text, text, text);
drop function if exists public.update_my_profile(text, text, text, text, text);
create function public.update_my_profile(p_full_name text, p_phone text, p_department text, p_signature text, p_name_en text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if p_signature is not null and length(p_signature) > 300000 then raise exception '서명 이미지가 너무 큽니다.'; end if;
  update public.profiles
     set full_name = nullif(trim(p_full_name), ''), name_en = nullif(trim(p_name_en), ''),
         phone = nullif(trim(p_phone), ''), department = nullif(trim(p_department), ''), signature = p_signature
   where user_id = auth.uid();
end $$;
grant execute on function public.update_my_profile(text, text, text, text, text) to authenticated;

-- 영어 이름만 들어가 있던 2명 정리 (한글 이름 / 영문 이름)
update public.profiles set full_name = '홍선우', name_en = 'Scott Hong'
 where email = 'schong@mek-ics.com' and name_en is null;
update public.profiles set full_name = '윤병인', name_en = 'Ethan Yoon'
 where email = 'biyoon@mek-ics.com' and name_en is null;

commit;
