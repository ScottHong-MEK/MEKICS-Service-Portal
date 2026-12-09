-- 🔒 서비스 첨부파일 저장소(service-attachments) 비공개 전환 (2026-12-09)
--  - 지금까지는 공개 저장소라 파일 주소만 알면 로그인 없이 열 수 있었음
--  - 비공개로 바꾸고, 화면에서는 로그인 사용자에게 1시간 임시 주소(서명 URL)만 발급
--  - 보기: 본사 전체 / 대리점은 자기가 볼 수 있는 서비스 건에 붙은 파일만
--  - 올리기: 로그인 사용자, cases/ 폴더에만 / 삭제: 본사만

update storage.buckets set public = false where id = 'service-attachments';

drop policy if exists service_attach_read   on storage.objects;
drop policy if exists service_attach_insert on storage.objects;
drop policy if exists service_attach_delete on storage.objects;

create policy service_attach_read on storage.objects for select to authenticated
using (
  bucket_id = 'service-attachments' and (
    public.is_hq()
    -- 이 파일이 붙어 있는 서비스 건을 내가 볼 수 있으면 허용 (service_cases 권한 규칙이 그대로 적용됨)
    or exists (
      select 1 from public.service_cases sc, unnest(sc.file_urls) u
      where u like '%/service-attachments/' || storage.objects.name
    )
    -- 방금 올린 본인 파일 (서비스 건에 저장되기 전 미리보기용)
    or owner_id = auth.uid()::text
  )
);

create policy service_attach_insert on storage.objects for insert to authenticated
with check (bucket_id = 'service-attachments' and name like 'cases/%');

create policy service_attach_delete on storage.objects for delete to authenticated
using (bucket_id = 'service-attachments' and public.is_hq());
