-- ChapChap reports review view.
-- A read-only SQL view so a named teacher/moderator can review incoming
-- reports alongside the reporter, the reported subject (post or account), and
-- the reason. No writes: reviewers act through the app's existing moderation
-- flows; this view only surfaces what has already been reported.
create view public.chapchap_reports_review as
select
  r.id,
  r.created_at,
  r.reason,
  reporter.id as reporter_id,
  reporter.handle as reporter_handle,
  reporter.display_name as reporter_display_name,
  subject.id as subject_id,
  subject.handle as subject_handle,
  subject.display_name as subject_display_name,
  subject.role as subject_role,
  post.id as post_id,
  post.body as post_body,
  post.created_at as post_created_at
from public.chapchap_reports r
join public.chapchap_profiles reporter on reporter.id = r.reporter_id
left join public.chapchap_profiles subject on subject.id = r.subject_id
left join public.chapchap_posts post on post.id = r.post_id
order by r.created_at desc;

grant select on public.chapchap_reports_review to authenticated;

comment on view public.chapchap_reports_review is
  'Read-only reports review surface for teachers/moderators. A named teacher
   can query this view to see who reported what, why, and which post or
   account is involved.';
