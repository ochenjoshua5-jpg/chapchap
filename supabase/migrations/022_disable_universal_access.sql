-- The previously distributed shared code is compromised because it is in the
-- public repository history. Only school-specific hashes may authorize access.
update public.chapchap_access_config
   set universal_code_enabled = false,
       universal_code_hash = null,
       updated_at = now()
 where id;

-- Existing guest sessions derived from any code are no longer trusted. Users
-- must redeem their school's own code again to receive a new grant.
delete from public.chapchap_guest_grants;
