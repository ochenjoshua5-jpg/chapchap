-- Permit an owner to remove their own uploaded blob. The client normally uses
-- chapchap_delete_unreferenced_blob so shared references are checked atomically.
create policy delete_own_blob
  on public.chapchap_blobs for delete to authenticated
  using (owner_id = auth.uid());
grant delete on public.chapchap_blobs to authenticated;

-- Delete only the caller's blob and only after its last post/profile reference
-- is gone. SECURITY DEFINER avoids RLS hiding references elsewhere; explicit
-- owner matching keeps this from becoming a cross-user delete capability.
create or replace function public.chapchap_delete_unreferenced_blob(p_path text)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare deleted boolean := false;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  delete from public.chapchap_blobs b
   where b.path = p_path
     and b.owner_id = auth.uid()
     and not exists (
       select 1 from public.chapchap_profiles p
        where p.avatar_path = b.path or p.banner_path = b.path
     )
     and not exists (
       select 1
         from public.chapchap_posts post
         cross join lateral jsonb_array_elements(
           case when jsonb_typeof(post.record->'embed'->'images') = 'array'
             then post.record->'embed'->'images' else '[]'::jsonb end
         ) image
        where coalesce(
                image->'image'->'ref'->>'$link',
                image->'image'->>'$link',
                image->'image'->>'ref'
              ) in (
                public.chapchap_blob_raw_cid(
                  substring(b.path from '/([0-9a-f]{64})[.]')
                ),
                'urn:sha256:' || substring(b.path from '/([0-9a-f]{64})[.]')
              )
     )
  returning true into deleted;

  return coalesce(deleted, false);
end $$;
revoke all on function public.chapchap_delete_unreferenced_blob(text) from public;
grant execute on function public.chapchap_delete_unreferenced_blob(text) to authenticated;
