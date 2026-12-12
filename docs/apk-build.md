# Android APK

`.github/workflows/build-android-apk.yml` builds an installable APK and uploads
it as the `chapchap-android-apk` artifact.

## Getting one

- **From the Actions tab:** open *Build Android APK* -> *Run workflow*, pick a
  branch, run. When it finishes, open the run and download
  `chapchap-android-apk` from the *Artifacts* panel.
- **Automatically:** it runs on every push to `main` and to `arena/**`
  branches, so a branch can be tested on a device before it is merged.

The artifact is a `.zip` containing `app-release.apk`. Unzip it, transfer the
APK to the device, and allow installation from unknown sources.

## What is in it

`assembleRelease`, `arm64-v8a` only - every phone from roughly 2017 onwards.
The JS is bundled into the APK (`expo prebuild` + Gradle), so it runs without a
Metro server. `DISABLE_UPDATES=1` keeps `expo-updates` out: this ad-hoc APK is
not published to an EAS project, and an unreachable update URL can stall launch.

## Signing

Expo prebuild generates a debug keystore and applies it to the release build
type when no signing config is supplied, so the APK installs as-is with no
secrets configured. The consequence: **it is signed with the debug key**, so it
will not upgrade over a build from Play, and a build from Play will not upgrade
over it. Uninstall the old copy first when swapping between the two.

To produce a properly signed release APK, add these repository secrets, then
generate a `signingConfig` in `android/app/build.gradle` after prebuild:

| Secret | Meaning |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | `base64 -w0 release.jks` |
| `ANDROID_KEYSTORE_PASSWORD` | keystore password |
| `ANDROID_KEY_ALIAS` | key alias |
| `ANDROID_KEY_PASSWORD` | key password |

`build-submit-android.yml` already consumes the same names for `eas submit`.

## Environment

`EXPO_PUBLIC_*` values are inlined into the JS bundle at build time, so the
Supabase URL and client key must be present when Gradle runs. The workflow
reads them from repository *secrets or variables*, fails the build with an
actionable message when either is missing, and probes
`/auth/v1/settings` to catch a mistyped URL or a service-role key. An APK built
without them opens and hangs on the splash screen, because the app cannot
construct its initial logged-out session.

## When it fails

The usual causes, in order of how often they have actually happened:

1. **Supabase secrets missing or wrong.** Fails at *Verify Supabase
   configuration* with the specific reason - read that step's log first.
2. **Gradle out of memory.** Raise `NODE_OPTIONS` / `org.gradle.jvmargs`; the
   workflow already sets 4 GB for the bundler.
3. **Prebuild drift.** If `android/` is committed and stale, delete it locally
   - it is generated, and `expo prebuild --no-install` rewrites it.

The log ends with `/android/app/build/outputs/apk/release/app-release.apk` on
success, and the step summary lists the artifact and its size.
