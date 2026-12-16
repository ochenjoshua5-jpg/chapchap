-- Restrict 019's same-network access to visible owner-published content.
-- A restrictive policy survives reapplication of the older 019 repair SQL.
-- Keep existing permissive policies and all table grants unchanged.

-- Convert the app's SHA-256 path digest into the CIDv1/raw/base32 form emitted
-- by the engine. No extension or privileged execution is required.
create or replace function public.chapchap_blob_raw_cid(p_digest text)
returns text language plpgsql immutable strict set search_path = '' as $$
declare
  data bytea;
  alphabet constant text := 'abcdefghijklmnopqrstuvwxyz234567';
  result text := 'b';
  accumulator integer := 0;
  bits integer := 0;
  i integer;
begin
  if p_digest !~ '^[0-9a-f]{64}$' then return null; end if;
  data := decode('01551220' || p_digest, 'hex');
  for i in 0..octet_length(data)-1 loop
    -- Keep only remaining bits to avoid integer overflow.
    accumulator := (accumulator << 8) | get_byte(data, i);
    bits := bits + 8;
    while bits >= 5 loop
      bits := bits - 5;
      result := result || substr(alphabet, ((accumulator >> bits) & 31) + 1, 1);
    end loop;
    accumulator := accumulator & ((1 << bits) - 1);
  end loop;
  if bits > 0 then
    result := result || substr(alphabet, ((accumulator << (5 - bits)) & 31) + 1, 1);
  end if;
  return result;
end $$;

-- Table subqueries execute as the caller, so existing profile and post RLS
-- decides visibility. A post can only publish its own author's blob: another
-- user's guessed digest or path cannot make an unpublished upload readable.
drop policy if exists read_published_blob on public.chapchap_blobs;
create policy read_published_blob on public.chapchap_blobs as restrictive for select to authenticated
using (
  chapchap_blobs.owner_id = auth.uid()
  or exists (
    select 1 from public.chapchap_profiles p
    where p.id = chapchap_blobs.owner_id
      and (p.avatar_path = chapchap_blobs.path or p.banner_path = chapchap_blobs.path)
  )
  or exists (
    select 1 from public.chapchap_posts p
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(p.record->'embed'->'images') = 'array'
        then p.record->'embed'->'images' else '[]'::jsonb end
    ) image
    where p.author_id = chapchap_blobs.owner_id
      and p.record->'embed'->>'$type' = 'app.bsky.embed.images'
      and (
        coalesce(image->'image'->'ref'->>'$link', image->'image'->>'$link', image->'image'->>'ref')
          = public.chapchap_blob_raw_cid(substring(chapchap_blobs.path from '/([0-9a-f]{64})\.'))
        or lower(coalesce(image->'image'->'ref'->>'$link', image->'image'->>'$link', image->'image'->>'ref', ''))
          = 'urn:sha256:' || substring(chapchap_blobs.path from '/([0-9a-f]{64})\.')
      )
  )
);
