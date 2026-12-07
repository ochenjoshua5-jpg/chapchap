-- Report-review authorization is scoped to an explicit, trusted school
-- membership. Profile.role is intentionally not consulted: users cannot grant
-- themselves reviewer status by changing their profile.

create table public.chapchap_report_moderator_memberships (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.chapchap_profiles(id) on delete cascade,
  school_id uuid not null references public.chapchap_schools(id) on delete cascade,
  role text not null check (role in ('teacher', 'moderator')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (user_id, school_id)
);

alter table public.chapchap_report_moderator_memberships enable row level security;
revoke all on public.chapchap_report_moderator_memberships from public, anon, authenticated;
grant select on public.chapchap_report_moderator_memberships to authenticated;
create policy read_own_report_moderator_memberships
  on public.chapchap_report_moderator_memberships for select to authenticated
  using (user_id = auth.uid());
-- There are deliberately no authenticated INSERT/UPDATE/DELETE grants or
-- policies. Manage memberships only through trusted database administration.

create function public.chapchap_can_review_report(p_report_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.chapchap_reports r
    join public.chapchap_profiles reporter on reporter.id = r.reporter_id
    join public.chapchap_report_moderator_memberships m
      on m.school_id = reporter.school_id
     and m.user_id = auth.uid()
     and m.active
     and m.role in ('teacher', 'moderator')
    where r.id = p_report_id
  )
$$;
revoke all on function public.chapchap_can_review_report(uuid) from public;
grant execute on function public.chapchap_can_review_report(uuid) to authenticated;

create function public.chapchap_can_assign_report_moderator(
  p_report_id uuid,
  p_assignee uuid
) returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_assignee is null or exists (
    select 1
    from public.chapchap_reports r
    join public.chapchap_profiles reporter on reporter.id = r.reporter_id
    join public.chapchap_report_moderator_memberships m
      on m.school_id = reporter.school_id
     and m.user_id = p_assignee
     and m.active
     and m.role in ('teacher', 'moderator')
    where r.id = p_report_id
  )
$$;
revoke all on function public.chapchap_can_assign_report_moderator(uuid, uuid) from public;
grant execute on function public.chapchap_can_assign_report_moderator(uuid, uuid) to authenticated;

-- Replace submitter-only reads with submitter OR authorized school reviewer.
drop policy if exists own_reports on public.chapchap_reports;
create policy read_own_or_authorized_school_reports
  on public.chapchap_reports for select to authenticated
  using (reporter_id = auth.uid() or public.chapchap_can_review_report(id));

-- Keep report submission limited to the authenticated reporter and valid
-- in-network targets; there is no UPDATE/DELETE grant to ordinary users.
drop policy if exists insert_own_report on public.chapchap_reports;
create policy insert_own_report
  on public.chapchap_reports for insert to authenticated
  with check (
    reporter_id = auth.uid()
    and public.chapchap_my_network() is not null
    and (post_id is null or exists (
      select 1 from public.chapchap_posts p where p.id = post_id
    ))
    and (subject_id is null or exists (
      select 1 from public.chapchap_profiles p where p.id = subject_id
    ))
  );

create table public.chapchap_report_reviews (
  report_id uuid primary key references public.chapchap_reports(id) on delete cascade,
  status text not null default 'open'
    check (status in ('open', 'under_review', 'resolved', 'dismissed')),
  moderation_notes text,
  assigned_to uuid references public.chapchap_profiles(id) on delete set null,
  reviewer_id uuid not null references public.chapchap_profiles(id),
  updated_at timestamptz not null default now()
);

alter table public.chapchap_report_reviews enable row level security;
revoke all on public.chapchap_report_reviews from public, anon, authenticated;
grant select, insert on public.chapchap_report_reviews to authenticated;
grant update (status, moderation_notes, assigned_to, reviewer_id, updated_at)
  on public.chapchap_report_reviews to authenticated;
create policy review_reports_in_authorized_school
  on public.chapchap_report_reviews for select to authenticated
  using (public.chapchap_can_review_report(report_id));
create policy insert_report_review_in_authorized_school
  on public.chapchap_report_reviews for insert to authenticated
  with check (
    reviewer_id = auth.uid()
    and public.chapchap_can_review_report(report_id)
    and public.chapchap_can_assign_report_moderator(report_id, assigned_to)
  );
create policy update_report_review_in_authorized_school
  on public.chapchap_report_reviews for update to authenticated
  using (public.chapchap_can_review_report(report_id))
  with check (
    reviewer_id = auth.uid()
    and public.chapchap_can_review_report(report_id)
    and public.chapchap_can_assign_report_moderator(report_id, assigned_to)
  );

-- Views are security-invoker so underlying report/profile/post RLS is applied.
-- This replaces the earlier definer-context review view that was selectable by
-- every authenticated user.
drop view if exists public.chapchap_reports_review;
create view public.chapchap_reports_review
with (security_invoker = true)
as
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
  post.created_at as post_created_at,
  review.status,
  review.moderation_notes,
  review.assigned_to,
  review.reviewer_id,
  review.updated_at
from public.chapchap_reports r
join public.chapchap_profiles reporter on reporter.id = r.reporter_id
left join public.chapchap_profiles subject on subject.id = r.subject_id
left join public.chapchap_posts post on post.id = r.post_id
left join public.chapchap_report_reviews review on review.report_id = r.id
where public.chapchap_can_review_report(r.id)
order by r.created_at desc;
revoke all on public.chapchap_reports_review from public, anon, authenticated;
grant select on public.chapchap_reports_review to authenticated;

comment on table public.chapchap_report_moderator_memberships is
  'Trusted reviewer assignments; never writable by app users. Provision via privileged administration.';
comment on table public.chapchap_report_reviews is
  'School-scoped report decisions, assignments, and private moderation notes.';
