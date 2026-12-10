# Releasing ChapChap to a phone

Two ways to get a real, installable Android build: the GitHub Actions workflow
(no accounts, no setup, what we use today) and EAS (`eas build`, needs Expo
credentials). Both stamp the build, so a phone can prove which commit it runs.

## 1. What the build stamp is

Every build carries three values, written at build time:

| Value   | Source                    | Example            |
| ------- | ------------------------- | ------------------ |
| Version | `package.json` + native build number | `1.140.0.140` |
| Commit  | `EXPO_PUBLIC_BUNDLE_IDENTIFIER` (full git SHA, shown as 7 characters) | `9f2c1ab` |
| Built   | `EXPO_PUBLIC_BUNDLE_DATE` (`YYMMDDHH`, UTC) | `2026-12-08 11:00 UTC` |

Where it shows up (`src/lib/buildInfo.ts`):

- **Settings → About**: the version row's badge is the commit; below it a small
  block reads `Build 9f2c1ab · preview` and `Built 2026-12-08 11:00 UTC`. Long
  press the version row to toggle developer mode; tap it to copy the full
  stamp, device id included.
- **Under the login form**: the same one-line stamp, small and low-contrast.
  It appears on every non-production build (`EXPO_PUBLIC_BUILD_CHANNEL` other
  than `production`), which is exactly the set of builds you install by hand:
  preview APK, dev server, e2e. Store builds hide it.

If the phone shows old wording, the stamp tells you instantly whether the phone
is running the commit you just built or an older one. That is the whole point.

## 2. Build the APK from `main` (GitHub Actions)

```bash
git checkout main
git pull --ff-only
git rev-parse --short HEAD        # note this: it is what About must show

# Trigger the build on main. It also runs automatically on every push to main.
gh workflow run "Build Android APK" --ref main

# Watch it, then wait for success
gh run list --workflow "Build Android APK" --limit 1
gh run watch "$(gh run list --workflow 'Build Android APK' --limit 1 --json databaseId -q '.[0].databaseId')"

# Download the artifact into ./apk
mkdir -p apk
gh run download "$(gh run list --workflow 'Build Android APK' --limit 1 --json databaseId -q '.[0].databaseId')" \
  -n chapchap-android-apk -D apk
ls -lh apk/*.apk
```

The workflow fails early, with an actionable message, if
`EXPO_PUBLIC_SUPABASE_URL` or `EXPO_PUBLIC_SUPABASE_ANON_KEY` is missing from
the repository's Actions secrets or variables. An APK built without them opens
and hangs on the splash screen, so it refuses to ship one.

## 3. Install it on a phone

With USB debugging on and the phone plugged in:

```bash
adb devices                       # the phone must be listed and "device"
adb uninstall ochenjoshua.company.chapchap || true   # remove the old install first
adb install -r apk/*.apk
adb shell monkey -p ochenjoshua.company.chapchap -c android.intent.category.LAUNCHER 1
```

`adb uninstall` first is not optional when the old build came from a different
signing key (EAS vs. CI): Android refuses the install with
`INSTALL_FAILED_UPDATE_INCOMPATIBLE` and nothing else explains why.

No cable? Copy the `.apk` to the phone (Drive, USB storage, `python3 -m http.server`
on the same Wi-Fi), tap it, allow "install unknown apps" for that file manager.
Android shows the version name on the install sheet; it must match the stamp.

## 4. Confirm the phone runs the latest commit

1. Read the expected commit: `git rev-parse --short HEAD` on `main`.
2. On the phone: open the app → **Settings → About** (or just look under the
   sign-in form) → the commit in the stamp must equal step 1.
3. The build date must be within the last hour of UTC time you started the
   build — `EXPO_PUBLIC_BUNDLE_DATE` is hour-resolution, `YYMMDDHH`.

If it does not match, the phone is running an older install: uninstall, then
install the freshly downloaded `.apk` again (§3). Nothing else can cause a
mismatch, because OTA updates are off for these builds (§6).

## 5. Build the APK with EAS (alternative)

`eas.json`'s `preview` profile builds an installable **APK**
(`android.buildType: "apk"`, `distribution: "internal"`). It needs the Supabase
values and the stamp as EAS *environment variables* for the `preview`
environment, because `EXPO_PUBLIC_*` values are inlined into the JS bundle:

```bash
npx eas-cli login

# once per environment (--force overwrites)
npx eas-cli env:create --environment preview --name EXPO_PUBLIC_SUPABASE_URL \
  --value "https://<project-ref>.supabase.co" --visibility plaintext
npx eas-cli env:create --environment preview --name EXPO_PUBLIC_SUPABASE_ANON_KEY \
  --value "sb_publishable_..." --visibility sensitive

# every build: stamp it with the commit you are building
npx eas-cli env:create --environment preview --name EXPO_PUBLIC_BUNDLE_IDENTIFIER \
  --value "$(git rev-parse HEAD)" --visibility plaintext --force
npx eas-cli env:create --environment preview --name EXPO_PUBLIC_BUNDLE_DATE \
  --value "$(date -u +%y%m%d%H)" --visibility plaintext --force

git checkout main && git pull --ff-only
npx eas-cli build --profile preview --platform android
```

EAS prints a build page URL; download the `.apk` from it and install as in §3.
`assertSupabaseConfig` (`src/lib/supabaseConfig.ts`) throws during the first
render if `EXPO_PUBLIC_SUPABASE_URL` or the anon key is missing, so a
misconfigured build shows a red error screen naming the missing variable
instead of a plausible-looking app that cannot sign in — but it is still a
66 MB APK you have to build to find out. Check the two values with
`npx eas-cli env:list --environment preview` before building.

EAS does not read your shell environment; only the values above (or a
committed `.env`, which is not committed here) reach the bundle. That is why
`EXPO_PUBLIC_BUNDLE_IDENTIFIER` is re-stamped on every EAS build.

## 6. OTA updates are off until an EAS Update project exists

`app.config.js` has `updates.url: https://u.expo.dev/TODO_CREATE_NEW_EAS_PROJECT`
and no EAS Update project behind it. Updates are therefore enabled only when
`EXPO_PUBLIC_UPDATES_URL` is set to a real URL **and** the profile does not set
`DISABLE_UPDATES`. Today:

- `preview` sets `DISABLE_UPDATES=1` → the APK runs the JS inside it, always.
- `development` and `development-simulator` never enable updates (a dev client
  rejects unsigned manifests from a local Metro anyway).
- `production` / `testflight` would enable updates only after the URL is fixed.

So an installed APK cannot silently swap to a stale or broken bundle. Without
this, a preview build could ask the placeholder host for a manifest and either
fail on launch or pin an old bundle forever — the exact "device shows older
copy than `main`" symptom this document is about.

When the EAS project exists: run `eas update:configure`, set
`EXPO_PUBLIC_UPDATES_URL` to the printed `https://u.expo.dev/<project-id>` in
the profiles that should receive updates, remove `DISABLE_UPDATES` from
`preview`, and re-sign `code-signing/certificate.pem`.

## 7. Version numbers

`cli.appVersionSource` is `remote`, so EAS increments version codes. CI builds
use `package.json`'s `version` and the Gradle version code. Bump
`package.json` `version` when a release changes what users see; the About screen
and the install sheet read the same value.
