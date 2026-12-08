# ChapChap

ChapChap is a cross-platform social app for iOS, Android, and the web. It is built with React Native and Expo, and its application backend is Supabase, accessed through the ChapChap engine in `src/chapchap-engine`.

## Stack

- React 19.3, React Native 0.88, and Expo 58
- TypeScript 7
- React Navigation 7
- TanStack Query
- Lingui 5 for localization
- ALF, ChapChap's design system
- Supabase for authentication, data, and backend functions
- Go web server in `bskyweb/` for serving the web application

The required Node.js version is `>=24.22.1` (see `package.json`). The repository uses pnpm through Corepack.

## Getting started

1. Install Node.js 24.22.1 or newer.
2. Enable Corepack and install dependencies:

   ```sh
   corepack enable
   corepack pnpm install
   ```

3. Create `.env.local` in the repository root and configure the required Supabase values (see [Environment variables](#environment-variables)).
4. Start the development server:

   ```sh
   corepack pnpm start
   ```

Use the Expo terminal shortcuts or run `corepack pnpm web`, `corepack pnpm ios`, or `corepack pnpm android` to launch a platform target. Native builds require the corresponding iOS or Android development toolchain.

For additional native/web build setup, see [docs/build.md](docs/build.md). Static web deployments are documented for [Vercel](docs/deploy-vercel.md) and [Netlify](docs/deploy-netlify.md).

## Common package scripts

These commands are defined in `package.json`:

| Command | Purpose |
| --- | --- |
| `corepack pnpm start` | Start Expo with the development client |
| `corepack pnpm web` | Start the web app |
| `corepack pnpm ios` | Run on iOS |
| `corepack pnpm android` | Run on Android |
| `corepack pnpm test` | Run Jest tests |
| `corepack pnpm lint` | Run Oxlint and repository checks, including the backend-target guard |
| `corepack pnpm typecheck` | Typecheck iOS, Android, and web targets |
| `corepack pnpm prettier` | Check formatting |
| `corepack pnpm build-web` | Export and prepare the web build for the Go server |
| `corepack pnpm build:netlify` | Validate Supabase config and build the Netlify static site |
| `corepack pnpm prebuild` | Regenerate native projects |
| `corepack pnpm intl:extract` | Extract English translation messages |
| `corepack pnpm intl:compile` | Compile translation catalogs |

Run `corepack pnpm run` to see the complete script list, including platform builds, E2E/performance tests, and translation workflows.

## Deploying the web app

The web app is a client-rendered Expo export and can be hosted on Netlify. Start
with [the Netlify deployment guide](docs/deploy-netlify.md) for the Git import,
required Supabase public configuration, build settings, and launch smoke tests.
The existing [Vercel guide](docs/deploy-vercel.md) is also available. Both
static-host builds publish `dist/` and support deep links.

## Environment variables

The following variables are required for the app to authenticate with and access its Supabase backend:

- `EXPO_PUBLIC_SUPABASE_URL` — URL of the ChapChap Supabase project.
- `EXPO_PUBLIC_SUPABASE_ANON_KEY` — that project's public/anon key. This is a client key, not a service-role key.

Set these in `.env.local` for local development. Never put a Supabase service-role key or other server secret in a client environment file. Both values are inlined into the bundle at build time, so CI builds need them too: add them as repository secrets or variables named `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` before running the `Build Android APK` workflow. See [docs/supabase-setup.md](docs/supabase-setup.md) for the APK build and splash-screen troubleshooting notes. `EXPO_PUBLIC_ENV` selects the app environment; the app has development defaults for logging and optional service endpoints. Build/release metadata, optional metrics overrides, and development-only worker URLs are documented in `.env.example`.

## Origins

ChapChap is a fork of the MIT-licensed Bluesky social-app. The upstream copyright and license attribution are retained in [LICENSE](LICENSE), and third-party attribution notices remain in [NOTICE.md](NOTICE.md). See [ASSETS.md](ASSETS.md) for asset-specific rights and attribution; the source-code license does not automatically grant rights to every asset.

## ChapChap project checklist

Fork-specific setup and rebrand follow-ups are tracked in [docs/rebrand-checklist.md](docs/rebrand-checklist.md).

## Security

Please report security issues privately through the repository's Security reporting channel. Do not include credentials or personal data in public issues.

## License and attribution

See [LICENSE](LICENSE), [NOTICE.md](NOTICE.md), and [ASSETS.md](ASSETS.md). These files are retained as provided; review their terms before distributing a build or asset.
