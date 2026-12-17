# Deploying the web app to Vercel

This repository's Vercel setup builds the Expo web export and serves it as a
static single-page app. It does not deploy the Go `bskyweb` server.

## Deploy

1. Push this repository to GitHub, then import it in Vercel.
2. Set the project root directory to the repository root (`.`).
3. Use Node.js 24.x. The checked-in `vercel.json` pins pnpm 12.16.1, runs the
   web export, and publishes `dist/`; leave its install/build/output settings
   unchanged in Vercel unless you have a reason to override them.
4. Before deploying, add the two required Supabase variables listed below. The
   build sets production mode and fills in release version, commit identifier,
   and bundle date defaults; you can override these with Vercel environment
   variables if needed.

The Expo config publishes JavaScript and imported assets under `/static`. The
shared static-host build script mirrors those generated files into `dist/static`,
while retaining the root assets used by the HTML shell. Vercel rewrites app
routes to `index.html` so refreshing a profile or post URL still loads the SPA.

## One project per repository

`chapchap-web` (`prj_EVbBjGflVEIYGua6ZjxcsHaDTm4Q`) is the single Vercel project
for this repository. Its assigned Vercel domains are
[chapchap-web.vercel.app](https://chapchap-web.vercel.app) and
[chapchapapp.vercel.app](https://chapchapapp.vercel.app); use `chapchapapp` as
the canonical app/share origin. Both production origins should be present in
Supabase Auth's redirect allow list because the recovery form redirects back to
the origin the student used.

Do not connect the same GitHub repository to a second Vercel project. A second
project builds every commit and pull request as well, so each push creates two
deployments. On the Hobby plan the team has one build slot, so the duplicate does
not just waste the allowance - it queues behind the real build and delays it.
That is what `chapchap-live` was doing; it has been deleted, and its
`chapchap-live.vercel.app` domain no longer resolves.

If a second project is ever needed for an experiment, point it at a separate
repository or set its Ignored Build Step to `exit 0`, so it never auto-builds.

## Environment variables

Configure `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` in
Vercel's project settings using the ChapChap Supabase project URL and its public
anon/publishable key. These values are embedded in browser code; never use a
service-role key or put server secrets in `EXPO_PUBLIC_*` variables. Optional
`EXPO_PUBLIC_*` variables can be set when needed (for example,
`EXPO_PUBLIC_SENTRY_DSN`). Add the deployed domain to the Supabase Auth URL
configuration and redirect allow list.

Do not set `SENTRY_AUTH_TOKEN` for this fork unless you have first configured
its Sentry upload target: the existing post-build script uploads maps to
Bluesky's Sentry organization and project.

## Deployment scope

This static deployment serves the browser app and its client-side routes. It
does not run the Go `bskyweb` service, so server-rendered social cards and other
Go-server behavior are not included. If you need those, deploy `bskyweb` as a
separate Go service and configure the appropriate routing/domain setup.

The Expo web bundle is large. If Vercel reports an out-of-memory build failure,
use a build machine with more memory; the build script allows Node up to an 8 GB
heap by default, which can be overridden with `NODE_OPTIONS`.
