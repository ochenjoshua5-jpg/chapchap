# REST smoke test

Use two disposable enrolled accounts in the same network. This script talks directly to Supabase Auth and PostgREST; it is not a test of the app's XRPC adapter or an actual PostgREST SQL trace. It refuses to run when A already follows B and attempts cleanup even after a failed step. It restores A's existing avatar and banner paths.

**Cleanup constraint:** migration 008 deliberately gives authenticated users no DELETE privilege on blobs. Therefore the six requested environment variables alone cannot both upload a blob and delete it. The script requires `SUPABASE_SERVICE_ROLE_KEY` **only for deleting the unique smoke-test blob** and refuses to mutate anything without it. Run only in a trusted server-side environment, never expose the service role key to the app or browser. Cleanup failures are reported and cause a nonzero exit; a network failure can still leave data requiring administrative cleanup.

With all seven values already exported in your shell, run:

```sh
node scripts/live-smoke.mjs
```

The script prints a PASS/FAIL line per REST operation with HTTP status and any PostgREST code. It creates three posts, tests follow/unfollow and like/unlike, then deletes the posts and restores the profile. The profile lookups exercise the backing REST queries, not the engine's `resolveHandle` or `getProfile` implementations. No live run is implied by this documentation.

The smoke additionally reads A's avatar and banner paths and bytes as B and checks B's profile counts and author-post query. These are direct REST checks, not a device picker/crop/compression or XRPC profile-navigation test. The smoke has not run unless its PASS/FAIL output is captured from an actual project.

When migration 020 is applied, the smoke checks that A can read a newly uploaded, unpublished image while B cannot, before linking it to A’s profile. A live run is still required; this is not proof until executed against a designated disposable environment.
