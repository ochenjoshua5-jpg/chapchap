-- Uploaded blobs currently have no verified published-post attachment or
-- read-serving route. Treat them as private owner files; do not infer access
-- from authentication or from a client-supplied path.

alter table public.chapchap_blobs
  add column owner_id uuid references public.chapchap_profiles(id) on delete cascade;

-- Backfill owners only from legacy paths emitted by data.ts (`<profile UUID>/<hash>.<ext>`).
-- Malformed/unknown legacy paths remain NULL and are inaccessible until handled
-- through a trusted administrative migration.
update public.chapchap_blobs
set owner_id = split_part(path, '/', 1)::uuid
where path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/';

-- Remove the former policies, which let every authenticated user read and
-- insert every object's bytes and allowed arbitrary object paths.
drop policy if exists blob_read on public.chapchap_blobs;
drop policy if exists blob_insert on public.chapchap_blobs;

create policy read_own_blob
  on public.chapchap_blobs for select to authenticated
  using (owner_id = auth.uid());

create policy insert_own_blob
  on public.chapchap_blobs for insert to authenticated
  with check (
    owner_id = auth.uid()
    and path ~ (
      '^' || auth.uid()::text || '/[0-9a-f]{64}\.[A-Za-z0-9+_-]+$'
    )
    and octet_length(bytes) = size
  );

revoke all on public.chapchap_blobs from public, anon, authenticated;
grant select (id, owner_id, content_type, size, path, bytes, created_at)
  on public.chapchap_blobs to authenticated;
grant insert (owner_id, content_type, size, path, bytes)
  on public.chapchap_blobs to authenticated;
-- No client UPDATE or DELETE grant is given. No bucket or public URL is created.
