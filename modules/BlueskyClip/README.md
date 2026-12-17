# ChapChap App Clip

The Swift sources live in `modules/BlueskyClip/` for compatibility with the
existing Expo config plugin. The App Clip loads ChapChap's configured web app,
shows supported starter-pack routes, and passes the selected route to the full
app through shared UserDefaults.

## Web origin

`EXPO_PUBLIC_APP_BASE_URL` is the canonical web origin. It is normalized in
`app.config.js` and written to `ChapChapAppBaseURL` in both the main app and App
Clip Info.plists. If it is unset or invalid, the build uses the same default as
the JavaScript app configuration. Set it to the site's HTTPS origin for each
build environment.

The App Clip only recognizes `/start/:name/:rkey` and
`/starter-pack/:name/:rkey` links on that configured origin. It does not load
third-party social-network pages.

## What it does

1. Loads the configured ChapChap app in a `WKWebView` with `splash=true` and
   `clip=true`.
2. Captures supported starter-pack links on the same configured origin.
3. Shows the App Store overlay when requested by the web app.
4. Stores the selected route in the shared app-group UserDefaults suite so the
   full app can resume the onboarding flow.

## Configuration

The Expo plugin in `plugins/starterPackAppClipExtension/` creates the native App
Clip target during `pnpm prebuild`. The plugin writes the configured web origin
to the Clip Info.plist; changing the origin therefore requires a native rebuild.
The App Clip shares the main app's bundle configuration and App Group.

The main app has no associated web domains configured until the selected site
serves verified Apple association files. Configure and verify those files
before relying on universal links to launch the App Clip.
