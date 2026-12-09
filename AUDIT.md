# ChapChap production audit — 2026-12-08

Hand-off document. Everything below is either **verified by a tool call** (evidence included) or
**explicitly marked unverified**. Read section 1, then work the hypotheses in section 3 in order.

Site: <https://chapchapapp.vercel.app> · Repo: `ochenjoshua5-jpg/chapchap` · Backend: Supabase
project `ttvlxrordwzsfuekxtpm` (`https://ttvlxrordwzsfuekxtpm.supabase.co`).

---

## 1. Verdict

**The frontend deployment is healthy. The "site isn't working" report is almost certainly the
Supabase side — missing provisioned school access codes (H1), and/or an unapplied migration (H2)
and/or anonymous sign-ins switched off (H3).**

The frontend cannot be blamed for a blank/blocked page any more:

- The production deployment of `main` (`76b0cd11b`) is `READY`, `readySubstate: PROMOTED`,
  alias assigned — i.e. it is what `chapchapapp.vercel.app` serves (verified via Vercel API).
- The served page boots, renders real app UI, and shows the **new** round-15 welcome sheet
  ("Explore with school code"), so the build is not stale and `EXPO_PUBLIC_*` was present at
  build time (a build missing them renders a `MissingConfigError` screen instead — it does not).

What is still unproven is **whether any school in the live database has an access code**, because
that is the one thing every entry path (sign up *and* guest) depends on, and it cannot be read
from outside the database.

> Fastest single test (30 seconds, in the Supabase SQL editor) — see H1:
> `select handle_suffix, invite_code_hash is not null as has_code from public.chapchap_schools;`
> If every row is `false`, **that is the bug**: nobody can sign up and nobody can enter as a guest.

---

## 2. What is verified working

| # | Check | Evidence |
|---|-------|----------|
| V1 | Production deploy of merge commit `76b0cd11b` is live | `dpl_6t7gJ46Vw5Sn69yuNVimazcABEjS`, `state: READY`, `readySubstate: PROMOTED`, `aliasAssigned: 1796838106982`, built 1796837398456 → 1796838106699 (~12 min) |
| V2 | Custom domain resolves and serves the app | `GET https://chapchapapp.vercel.app` → HTTP 200, title `Home — ChapChap` |
| V3 | The page renders the new first-run UI, not an error screen | Rendered text: `Create account` / `Sign in` / `Explore with school code` / `Exploring shows your school's feed without an account.`; signed-out feed pane: `Sign in to see your feed` + `ChapChap shows posts from your school and the people you follow once you have an account.` |
| V4 | Build-time Supabase config was present | Same as V3: `src/lib/supabaseConfig.ts` throws `MissingConfigError` (line 54) which the startup boundary renders *instead of* the app; the app rendered, so both env vars were inlined |
| V5 | Domain is verified and not misconfigured | `get_domain_config` → `verified: true`, `misconfigured: false`, Vercel nameservers |
| V6 | Backend API gateway is up | `GET /rest/v1/` → `401 {"message":"No API key found in request"}` (expected without a key; proves PostgREST is serving) |
| V7 | Schools data is readable and seeded | `GET /rest/v1/chapchap_schools?select=name,handle_suffix&apikey=<publishable>` → 6 rows: `.naalyass.ug`, `.bweyogerere.naalyass.ug`, `.lugazi.naalyass.ug`, `.hillside.ug`, `.quality.ug`, `.viennacollege.ug` |
| V8 | Migration 010 **is applied** | `GET /rest/v1/chapchap_code_attempts` → `42501 permission denied for table chapchap_code_attempts`. PostgREST resolves table names before permissions; a missing table answers `PGRST205 Could not find the table`. So the table exists, RLS/grants are as designed (no anon SELECT) |
| V9 | Guest grant table exists (migration 009) | same probe against `chapchap_guest_grants` → `42501 permission denied` (exists, correctly locked down) |
| V10 | Local repo is green | `npx tsc --project ./tsconfig.check.web.json --noEmit` → exactly 2 pre-existing errors (see F3). `npx jest src/chapchap-engine/auth-client.test.ts` → 16/16. Full suite at merge: 3032 pass / 34 fail across 8 pre-existing suites. Playwright 13/13 (access-code 4, first-run 4, guest 5) |

Environment facts (still current):

- Vercel project `chapchap-web` = `prj_EVbBjGflVEIYGua6ZjxcsHaDTm4Q`, team `team_MKDivS0SjtPch3P1bvNbhlrD`.
- Build command `node ./scripts/static-host-build.js`, install `corepack pnpm@12.16.1 install --frozen-lockfile`, output `dist`, `type: LAMBDAS`.
- Env var IDs: `EXPO_PUBLIC_SUPABASE_URL` = `ToxXMQ1ko8i039jT`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` = `koemI4H0tuPKL8bi`.
- Publishable key (client-safe, inlined in the bundle): `sb_publishable_jt7XOKJIS9L9MDLq5PjPzQ_anxqu-Qd`.
- Rewrites: `/static/*`, `/icons/*`, `/assets/*` immutable; SPA fallback `^/(.*)$ → /index.html` (200); `/sw.js`, `/manifest.json` routed.

---

## 3. Hypotheses, in the order to test them

### H1 — No school has a provisioned access code (most likely root cause)

`docs/supabase-setup.md` line 76 says it plainly: *"The initial school rows have no invite-code
hash; an authorized administrator must provision an invite code … before new-user enrollment will
succeed."* Both entry paths need it:

- sign up → `chapchap_enroll` / the 001/003 signup trigger compares `sha256(convert_to(code,'UTF8'))`
  to `chapchap_schools.invite_code_hash` and refuses when it is `null`
  (`supabase/migrations/001_chapchap.sql:105`);
- guest → `chapchap_guest_redeem` refuses on the same null comparison
  (`supabase/migrations/009_chapchap_guest_access.sql:107`).

So with no codes provisioned the site *looks* fine (V3) and then:
"Create account" fails, and "Explore with school code" always answers
`That school access code was not accepted. Check it and try again.`

**Confirm** (SQL editor):

```sql
select handle_suffix, invite_code_hash is not null as has_code from public.chapchap_schools order by 1;
```

**Fix** (pick a real, long, random code per school; it must be lowercase — `normalizeAccessCode`
is `trim().toLowerCase()`, `src/lib/accessCode.ts:19`):

```sql
update public.chapchap_schools
   set invite_code_hash = sha256(convert_to('bweyogerere-4f19c2', 'UTF8'))
 where handle_suffix = '.bweyogerere.naalyass.ug';
```

**Verify:** `select handle_suffix, invite_code_hash is not null from public.chapchap_schools;`
then run the guest flow at 390 px with that school + code and expect the feed to appear with the
banner `Exploring as a guest. Create an account to post, like, reply and follow.`

### H2 — Migration 011 not applied

010 (verified applied, V8) answers a rejected code with **zero rows**; 011 changes the answer to
`table(granted boolean, locked boolean, school_id, network_id, expires_at)`
(`supabase/migrations/011_chapchap_code_attempts_answer.sql:34`). The client shipped in `76b0cd11b`
expected 011's shape:

```ts
const answer = Array.isArray(granted) ? granted[0] : undefined
if (!answer) throw new Error(ACCESS_CODE_REJECTED_MESSAGE)   // 010-style "no rows" = rejection
if (answer.locked) throw new Error(ACCESS_CODE_LOCKED_MESSAGE)
if (!answer.granted) throw new Error(ACCESS_CODE_REJECTED_MESSAGE)
```

On a 010-only database `answer` is the grant row with **no** `granted` field, so
`answer.granted` is falsy → a *correct* code is reported as `That school access code was not
accepted. Check it and try again.` This exactly matches the "site isn't working" symptom and it is
invisible to every local test (the PGlite suites apply 001–011).

**Confirm** (SQL editor):

```sql
select pg_get_function_result(p.oid)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'chapchap_guest_redeem';
```

Expect `TABLE(granted boolean, locked boolean, school_id uuid, network_id uuid, expires_at timestamptz)`.
If it says `SETOF chapchap_guest_grants`, 011 is missing.

**Fix:** apply `supabase/migrations/011_chapchap_code_attempts_answer.sql` (after 010; order matters).

**Already mitigated in the branch:** working-tree patch (committed locally on
`arena/7c06d285-chapchap`, not yet pushed) makes the client accept both shapes —

```ts
const accepted =
  answer.granted === true ||
  (answer.granted === undefined && Boolean(answer.school_id))
```

so the deployed site works on a 010-only database too. Ship it or apply 011; ideally both.

### H3 — Anonymous sign-ins disabled on the project

The guest path creates a GoTrue anonymous user with an empty `POST /auth/v1/signup`
(`src/chapchap-engine/auth-client.ts:150`). If **Authentication → Providers/Settings → Allow
anonymous sign-ins** is off, the client maps the failure to
`Guest access is not available right now. Sign in or create an account.`
(lines 160–171) — the guest button appears to do nothing useful.

**Confirm** (from any machine with network access — the sandbox cannot reach `*.supabase.co`):

```bash
curl -s -X POST "https://ttvlxrordwzsfuekxtpm.supabase.co/auth/v1/signup" \
  -H "apikey: sb_publishable_jt7XOKJIS9L9MDLq5PjPzQ_anxqu-Qd" \
  -H "Content-Type: application/json" -d '{}'
```

`200` with a session → enabled. `422 {"error_code":"anonymous_provider_disabled"}` → H3 confirmed.
**Fix:** turn anonymous sign-ins on and keep the per-IP anonymous sign-in rate limit at a sane
value (that limit is the *second* layer of boot-guess protection; the first is migrations 010/011,
which cap 5 wrong codes per session per 15 minutes).

### H4 — Sign-up returns no session (email confirmation on / no SMTP)

If "Confirm email" is on, `POST /auth/v1/signup` returns a user but no session; the app then has no
logged-in state after "Create account" and the visitor bounces back to the logged-out screen — read
as "signup is broken". **Confirm:** the response body of the curl above with a real
`{"email":…,"password":…}` should include `access_token`. **Fix:** either configure SMTP and show
the "check your email" state, or turn confirmation off for the pilot.

### H5 — A shared link was a *preview* deployment (very common false alarm)

Preview deployments on this project are SSO-protected: `https://chapchap-ex3ahh525-ochenjoshua5-5227.vercel.app`
returns **"Log in to Vercel / Protected Deployment"**. Only the custom domain
`chapchapapp.vercel.app` is public (observed: the preview URL redirects to `vercel.com/login`, so deployment
protection covers preview URLs and exempts the custom domain). If the "site"
someone tested was `chapchap-web-git-*` or a `dpl_` URL, they hit Vercel's login wall, not ChapChap.
**Fix:** always test `https://chapchapapp.vercel.app`; if a public preview is genuinely needed,
change the project's Deployment Protection → Vercel Authentication scope.

---

## 4. Frontend findings (lower priority, none of them explain V1–V3)

- **F1 — guest-code response shape** — see H2. Only real code defect found in this pass; patched
  locally.
- **F2 — no timeout/offline state on the guest form.** `request()` in
  `src/chapchap-engine/auth-client.ts:39` has no `AbortSignal`; a blocked network (school wifi,
  content filter, DNS hijack) leaves the button spinning forever. Consider a 15 s timeout mapped to
  `Couldn't reach ChapChap. Check your connection and try again.`
- **F3 — 2 pre-existing type errors** (not from this work, don't chase them unless cheap):
  `src/components/PolicyUpdateOverlay/updates/202508/index.tsx:137` (`Property 'blog' does not exist`)
  and `src/view/icons/Logo.tsx:22` (`ForwardedRef<…>` not assignable to `Ref<ReactNativeElement>`).
- **F4 — 34 failing jest tests in 8 pre-existing suites** — they were red before PR #28; the engine,
  auth-client and RLS suites are green. Do not treat them as new breakage.
- **F5 — build takes ~12–13 min** on Vercel for a web-only static export. Not a bug, but it makes
  "I pushed, it's not live yet" look like a failure. Poll `state` before judging.

---

## 5. Reproduction harness (local, offline, no Supabase needed)

```bash
# from the repo root
npx tsc --project ./tsconfig.check.web.json --noEmit   # 2 known errors only
npx jest --silent                                      # 3032 pass / 34 known failures
node scripts/static-host-build.js                      # writes dist/
npx serve dist -l 8091 &                               # or any static server on 0.0.0.0:8091

E2E_GUEST_SCHOOL='Naalya SS Bweyogerere' \
E2E_GUEST_CODE=bwey123 \
E2E_SCHOOL_SUFFIX='.bweyogerere.naalyass.ug' \
PW_BASE_URL=http://127.0.0.1:8091 \
npx playwright test --config=/tmp/pw-acc.config.ts     # 13/13 expected
```

The Playwright suites stub Supabase (`e2e/fixtures/supabase-stub.cjs`) — they prove the UI and the
engine, **not** the deployed database. That gap is exactly where H1/H2/H3 live.

Sandbox note: this environment cannot reach `*.supabase.co` or the Vercel deployment hosts directly
(`curl` returns `000`). Probe Supabase through the text proxy instead:
`https://r.jina.ai/https://<project>.supabase.co/rest/v1/<table>?apikey=<publishable key>`.
PostgREST is reachable with the publishable key **only for tables that grant anon/authenticated
SELECT** (`chapchap_schools` yes; attempts/grants correctly no).

---

## 6. Acceptance checklist for "it works"

- [ ] H1 SQL returns `has_code = true` for at least one school you have the code for.
- [ ] H2 SQL returns the `TABLE(granted …)` signature (or the client patch is deployed).
- [ ] H3 curl returns a session with `is_anonymous: true`.
- [ ] At 390 px on `https://chapchapapp.vercel.app`: welcome sheet → **Explore with school code** →
      school + code → feed loads with `Exploring as a guest. Create an account to post, like, reply and follow.`
- [ ] Wrong code ×4 → `That school access code was not accepted. Check it and try again.`;
      5th → `Too many attempts. Wait 15 minutes, then try again.`
- [ ] **Create account** with the same code → real session (or a clear "check your email" state).
- [ ] H5: the URL under test is the custom domain, not a `dpl_`/`git-` preview.

## 7. Do not touch

- Migrations `001`–`009` (frozen; 010 and 011 are the only ones still meant to be applied, in that
  order). `chapchap_code_attempts` RLS on, no direct grants to `anon`/`authenticated`.
- Don't disable RLS to make the client work; don't put a service-role key in any `EXPO_PUBLIC_*`.
- Don't point test runs at production credentials.
- Keep the student-facing copy verbatim (it is asserted by tests): `That school access code was
  not accepted. Check it and try again.` · `Enter your school access code.` ·
  `Too many attempts. Wait 15 minutes, then try again.` ·
  `Exploring as a guest. Create an account to post, like, reply and follow.`
