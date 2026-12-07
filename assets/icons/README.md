**The SVG glyphs in [`ui/`](./ui/) are adapted from Phosphor Icons** by Phosphor Icons, released under the MIT License. The complete license text is in [`NOTICE.md`](../../NOTICE.md#phosphor-icons). Their original filenames remain unchanged so `pnpm icons:generate` can continue to generate the same export names.

This notice covers the SVG files in `ui/`. It does not cover:

| Not covered here | Rights holder | See |
|---|---|---|
| Central glyphs still present in `bskyembed/assets/` and any raw Central artwork in `custom/` | Iconists (David & Storm GbR) | [`ASSETS.md`](../../ASSETS.md#2-licensed-icon-system--not-ours-to-pass-on) |
| `flags/` | @catamphetamine, MIT licensed | [`flags/README.md`](./flags/README.md) |
| `community/` | Third-party services | [`community/README.md`](./community/README.md) |
| `brands/` | Bluesky Social PBC, Apple Inc., and Google LLC | [`ASSETS.md`](../../ASSETS.md#3-bluesky-trademarks-and-brand-assets) and [`ASSETS.md`](../../ASSETS.md#5-third-party-trademarks) |
| Non-Central artwork in `custom/` | Its respective rights holder | [`ASSETS.md`](../../ASSETS.md) |

Adding an icon? Give the SVG its exact TypeScript export name, place it in the policy directory
that describes it, and run `pnpm icons:generate`. Names in `ui/` must include their style tokens,
for example `ArrowTop_Stroke2_Corner0_Rounded.svg`; codegen rejects bare or incomplete names. If
it came from Phosphor, this notice already covers it. If it came from anywhere else, add it to
[`ASSETS.md`](../../ASSETS.md) so the notice does not go stale.
