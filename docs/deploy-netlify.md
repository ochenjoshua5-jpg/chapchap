# Deploying the web app to Netlify

This repository's web build is an Expo web export served as a static
single-page app. It does not deploy the Go `bskyweb` server, so server-rendered
social cards and other Go-server behaviour are not included.

Everything Netlify needs is checked in as [`netlify.toml`](../netlify.toml), so
no build settings have to be typed into the Netlify UI.

## Import the repository

1. Netlify → **Add new site → Import an existing project → GitHub**.
2. If `ochenjoshua5-jpg/chapchap` is not listed, the Netlify GitHub App does not
   have access to it yet: open
   <https://github.com/settings/applications> → **Netlify** → **Configure** →
   **Repository access** → add the repository, then reload the Netlify import
   screen. This is the most common reason Netlify "refuses" a repository, and it
   cannot be fixed from this repo.
3. Choose the repository, pick the **`main`** branch, then **Deploy**.

Leave the build command and publish directory empty / unset in the UI. A value
typed there overrides `netlify.toml`, and Netlify's auto-detection cannot build
this repo by itself:

| Setting | Value |
| --- | --- |
| Build command | `node ./scripts/netlify-build.js` (from `netlify.toml`) |
| Publish directory | `dist` (from `netlify.toml`) |
| Node | 24.x (`NODE_VERSION`) |
| pnpm | 12.16.1 (`PNPM_VERSION`) |

## Required environment variables

The app cannot start without its Supabase client configuration, and
`EXPO_PUBLIC_*` values are inlined at build time. In Netlify go to
**Site configuration → Environment variables → Add a variable**, scope *All
deploy contexts* (or at least *Production* and *Deploy previews*):

| Name | Value |
| --- | --- |
| `EXPO_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | the project's anon/public or publishable key |

Notes:

- Use the **anon/public** or **publishable** key. Never a `service_role` or
  secret key: every `EXPO_PUBLIC_*` value ships to browsers.
- Do not add quotes or a trailing slash to the URL.
- Changing these requires a redeploy (**Deploys → Trigger deploy → Clear cache
  and deploy site**); the values are baked into the JavaScript bundle.
- The build sets `EXPO_PUBLIC_ENV=production`, the release version from
  `package.json`, the commit SHA, and a bundle date automatically. Override any
  of them with environment variables if needed.

If the values are missing, a current build shows a
"This build is missing its backend configuration" screen instead of hanging on
the splash screen.

## What the build does

`node ./scripts/netlify-build.js` → `scripts/build-web-static.js`:

1. Sets the production defaults above.
2. Runs `pnpm build-web`, i.e. `expo export --platform web --source-maps`
   followed by `scripts/post-web-build.js` (bskyweb static templates, font path
   rewriting, optional Sentry source-map upload).
3. Copies `dist/_expo` and `dist/assets` into `dist/static`, because
   `app.config.js` publishes them under `/static` (`experiments.baseUrl`).
4. Fails loudly if the expected output folders are missing, rather than
   deploying a broken site.

`netlify.toml` rewrites unknown paths to `index.html` for client-side routing
and marks `/static/*`, `/icons/*`, the manifest and the icons as immutable.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Repository missing from the import list, or "GitHub access" error | Grant the Netlify GitHub App access to the repo (see step 2 above). |
| `Build script returned non-zero exit code: 1` / `run build` fails | Netlify is running its auto-detected command. Clear any build command typed in the UI so `netlify.toml` applies. |
| `ERR_PNPM_OUTDATED_LOCKFILE` | `package.json` and `pnpm-lock.yaml` disagree. Regenerate with `pnpm install --lockfile-only` and commit both files. |
| `ERR_PNPM_UNSUPPORTED_ENGINE`, `SyntaxError`, or odd Metro errors | Node too old. Keep `NODE_VERSION = "24"`. |
| `Cannot find module '@lingui/cli'` or postinstall failures | The build ran with `NODE_ENV=production`, so devDependencies were skipped. Keep `NODE_ENV = "development"` in `netlify.toml`; `expo export` still bundles for production. |
| `JavaScript heap out of memory` | Raise `NODE_OPTIONS` (`--max-old-space-size=8192`, or more on a larger plan). |
| Deploy succeeds, page is blank, console shows 404s for `/_expo/...` | `/static` mirroring did not run: use the `netlify-build.js` command, not plain `expo export`. |
| Deploy succeeds, deep links 404 | The `/*` → `/index.html` rewrite was overridden or removed from `netlify.toml`. |
| App shows "This build is missing its backend configuration" | The two Supabase environment variables are missing for that deploy context. Add them, clear the build cache, redeploy. |
| App shows a login screen but sign-in fails | The Supabase project has no migrations applied, or the school invite code has not been provisioned. See [supabase-setup.md](./supabase-setup.md). |
