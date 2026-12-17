# Owner operations checklist

## Supabase password recovery redirects

The web password-reset form calls `/auth/v1/recover` with `redirect_to` set to the origin where the student opened the app. In the Supabase Dashboard, open **Authentication → URL Configuration → Redirect URLs** and allow the production origins currently assigned to the ChapChap Vercel project:

```text
https://chapchapapp.vercel.app/**
https://chapchap-web.vercel.app/**
```

The native app uses this explicit callback URI:

```text
chapchap:///intent/password-recovery
```

Add that URI to the same Supabase redirect allowlist. Also allow each explicitly used preview or local-development origin as a separate entry when testing web password recovery. Do not use a broad `*` wildcard.

After changing the allowlist, request a reset from the deployed web app and confirm the browser returns to the app with `type=recovery` and `access_token` in the URL hash. On iOS and Android, request a reset and confirm the installed ChapChap app opens the password form. Complete one reset on each platform and verify the callback token is cleared from the browser URL (web) or in-memory deep-link state (native).

## Push-token RPCs

Before validating mobile push registration or logout revocation, confirm migration `017_chapchap_direct_chat.sql` is applied in the live Supabase project. It defines `chapchap_register_push_token` and `chapchap_unregister_push_token`; the client now calls those authenticated RPCs rather than the Bluesky notification endpoint. Test registration and logout on a signed-in iOS or Android account, and confirm the token row is removed after logout. Guest and non-ChapChap accounts are intentionally excluded.
