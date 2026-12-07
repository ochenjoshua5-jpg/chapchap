# Claude Code guidance for ChapChap

Follow the repository-wide instructions in [AGENTS.md](AGENTS.md). In particular:

- ChapChap's backend is Supabase, accessed through `src/chapchap-engine`.
- Do not use Bluesky or atproto endpoints, DIDs, feeds, or network services. Do not add a fallback to a Bluesky/PDS service. Protocol identifiers that remain for compatibility are not network targets.
- Before finishing any task, run `pnpm lint` and ensure it passes. This includes `scripts/check-no-bluesky-backend.sh`; do not bypass or weaken the guard.
- Follow the project structure, TypeScript, accessibility, localization, styling, and testing practices documented in `AGENTS.md`.
