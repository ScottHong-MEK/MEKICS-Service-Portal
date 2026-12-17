create policy part_photos_read on storage.objects for select using (bucket_id = 'part-photos');
