-- 자료실(SW/매뉴얼) 파일 보관함: 비공개, 로그인 계정만 (본사 업로드·삭제, 대리점은 공개 범위에 맞는 자료만 다운로드)
insert into storage.buckets (id, name, public)
values ('download-files', 'download-files', false)
on conflict (id) do nothing;

create policy download_files_hq_all on storage.objects for all
  using (bucket_id = 'download-files' and public.is_hq())
  with check (bucket_id = 'download-files' and public.is_hq());

create policy download_files_dealer_read on storage.objects for select
  using (bucket_id = 'download-files' and exists (
    select 1 from public.download_files d
    where d.file_url like '%/download-files/' || storage.objects.name
  ));
