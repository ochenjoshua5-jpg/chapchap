# Rotate a school access code

Migration 022 disables the historical shared access code and revokes all existing
guest grants. Each school now needs an individual code. A rotation replaces the
selected school's code; it does not expose the stored hash. Share the new code
with that school's owner using an approved private channel, never a public issue,
log, or commit.

Run this SQL as a trusted project owner in the Supabase SQL editor. Replace
`<NEW_CODE>` with a newly generated, high-entropy code and
`<HANDLE_SUFFIX>` with the exact suffix assigned to that school (for example,
the value used at the end of its handles). Do not include the angle brackets.
Use a distinct code for each school. Applying this transaction also clears any
configured expiry so the newly rotated code is active without a planned expiry;
set `invite_code_expires_at` separately if the school requires one.

```sql
begin;

update public.chapchap_schools
   set invite_code_hash = sha256(convert_to(lower(btrim('<NEW_CODE>')), 'UTF8')),
       invite_code_expires_at = null
 where handle_suffix = '<HANDLE_SUFFIX>';

-- Require exactly one matching school before committing.
select id, name, handle_suffix
  from public.chapchap_schools
 where handle_suffix = '<HANDLE_SUFFIX>';

commit;
```

Before committing, confirm the `UPDATE` reported exactly one affected row and
the `SELECT` identifies the intended school. If either check fails, roll back
instead of committing. Do not query or print the new code or its hash. This
owner-only procedure is intentionally not exposed through the client API.

After rotation, test guest redemption and signup using a disposable test account
and the selected school's code. Never place an actual school code in source,
fixtures, smoke-test output, or repository documentation; use dummy fixture codes
in automated tests.
