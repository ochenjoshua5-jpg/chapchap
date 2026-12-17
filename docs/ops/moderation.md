# Moderation operations

## Trusted teacher assignment and daily report review

Report visibility is enforced by RLS. Pupils can read only reports they filed;
active teachers/moderators with an explicit `chapchap_report_moderator_memberships`
row can read reports filed within their school. `Profile.role` alone does not
grant reviewer access. Membership changes have no authenticated-user grants and
must be made through a trusted, audited database administration channel.

Assign a verified teacher to a school by replacing the placeholders with the
teacher's profile UUID and the school's UUID. Confirm school employment and
identity out of band first.

```sql
insert into public.chapchap_report_moderator_memberships
  (user_id, school_id, role, active)
values
  ('<TEACHER_PROFILE_UUID>'::uuid, '<SCHOOL_UUID>'::uuid, 'teacher', true)
on conflict (user_id, school_id)
do update set role = excluded.role, active = true;
```

To revoke access, set `active = false` for that teacher and school. Report
handling assignments are separate: an authorized reviewer can update
`chapchap_report_reviews.assigned_to` only to an active, authorized reviewer in
the same school.

Daily routine:

1. Each school moderator checks the review queue at the start of the school day.
2. Triage new reports for immediate safety risk; escalate urgent child-safety
   concerns using the school's established safeguarding process.
3. Review context, record the outcome using the approved school procedure, and
   follow up with the reporter or affected pupil without exposing other
   reporters' identities.
4. Recheck unresolved reports before the end of the day, assign an authorized
   teacher where needed, and document handoff and next action.
5. Audit reviewer memberships weekly and remove access no longer required.

## Blocked words

The `chapchap_blocked_words` table is private to the database. The BEFORE
INSERT/UPDATE trigger checks post text and profile display names/bios using
case-insensitive whole-word matching. The application seed in
`supabase/seed/blocked_words.sql` is a small English starter list, not a
migration.

To extend coverage for local languages, maintain a reviewed dictionary of
lowercase words as a trusted database operator. Add translations and common
orthographic variants only with local educator input; use a transaction and
`ON CONFLICT (word) DO NOTHING`. Test likely benign substrings and punctuation
before deployment to reduce false positives. Do not make this table readable
or writable by app roles.
