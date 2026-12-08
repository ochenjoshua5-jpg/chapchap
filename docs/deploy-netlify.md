# Deploying ChapChap to Netlify

This deploys the Expo web client as a static single-page app. It does not deploy
any iOS/Android apps or run the Go server in `bskyweb/`.

## Before connecting Netlify

1. Set up the ChapChap Supabase project and apply its database migrations using
   [the Supabase setup guide](./supabase-setup.md). A static web build without
   backend configuration cannot sign in or load app data.
2. Have the Supabase **Project URL** and **anon/publishable key** ready. These
   are browser-facing values. Never use a Supabase `service_role` or secret key
   as an `EXPO_PUBLIC_*` value.
3. Push this branch to GitHub.

## Create and configure the site

1. In Netlify, choose **Add new site → Import an existing project** and connect
   this GitHub repository.
2. Use the repository root (`.`) as the base directory. The checked-in
   `netlify.toml` configures the build command, `dist` publish directory, SPA
   route fallback, immutable asset caching, and basic response headers; leave
   those settings at their defaults.
3. In **Site configuration → Environment variables**, add:

   | Name | Value |
   | --- | --- |
   | `EXPO_PUBLIC_SUPABASE_URL` | Project URL from the ChapChap Supabase project |
   | `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Public anon/publishable key from that project |

   The Netlify build checks these before compiling and fails early with a clear
   message if they are missing or still example placeholders. `EXPO_PUBLIC_*`
   variables are bundled into the browser app; do not place secrets in them.
4. Deploy. Netlify reads Node.js 24.22.1 and pnpm 12.16.1 from the repository
   deployment configuration, installs the locked workspace dependencies, builds
   the production Expo web export, and publishes `dist/`.
5. After Netlify assigns a hostname, add the deployed origin (and any custom
   domain) to the Supabase Auth URL configuration / redirect allow list. Also
   configure any email confirmation or password recovery redirect destinations
   to use the live ChapChap domain. Repeat this when testing Deploy Previews if
   those previews need to authenticate.
6. Smoke-test the deployed root page and a nested route (for example, refresh a
   profile or post URL), then test sign-up/sign-in, email confirmation, feed
   loading, uploads, and sign-out against the intended Supabase project.

## Build and test locally

```sh
corepack enable
corepack pnpm@12.16.1 install --frozen-lockfile
EXPO_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co \
EXPO_PUBLIC_SUPABASE_ANON_KEY=YOUR_PROJECT_ANON_OR_PUBLISHABLE_KEY \
corepack pnpm@12.16.1 build:netlify
```

Replace the placeholders with the values from your own project. The deploy
command writes the production static site to `dist/`; preview it with a static
HTTP server rather than opening `index.html` directly, since the app uses
client-side routing and browser APIs.

## Deployment notes

- Netlify builds only the web target. The standard Supabase anon key is public
  by design; database access must remain protected by the project's row-level
  security policies and server-side functions. Never ship a service-role key.
- `/static/` mirrors Expo's generated JavaScript and media output because this
  app's Expo configuration uses `/static` as its bundle base URL. The build
  verifies the generated shell and static files before it succeeds.
- App routes are rewritten to `index.html`, so deep links and browser refreshes
  continue to work. Hashed bundles and static assets receive long-lived cache
  headers; the app shell and manifest do not.
- This static deployment does not provide server-rendered profile/post pages,
  server-generated social cards, or the Go server behavior. Deploy `bskyweb/`
  separately only if those server features are needed.
- The web bundle is large. If a Netlify build runs out of memory, raise the
  build image resources or adjust `NODE_OPTIONS` in Netlify's build environment.
- Optional `EXPO_PUBLIC_*` configuration can be set in Netlify when required,
  but values are public once included in the JavaScript bundle. Do not configure
  Sentry upload credentials unless its upload target has been changed to a
  ChapChap-owned Sentry organization and project.
