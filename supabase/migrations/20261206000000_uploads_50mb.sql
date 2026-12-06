-- File attachments in pages: allow files up to 50MB (Supabase free-plan maximum per file).
update storage.buckets set file_size_limit = 52428800 where id = 'uploads';
