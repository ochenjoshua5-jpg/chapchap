# ChapChap fork and rebrand checklist

This is ChapChap's own follow-up list for keeping the fork distinct, supportable, and clear to users. Review it before public releases and whenever upstream code or assets are imported.

## Product identity and user experience

- [ ] Make the ChapChap name and visual identity clear in the app, web experience, store listings, and documentation.
- [ ] Replace inherited upstream brand marks and product-specific artwork with assets ChapChap has permission to use.
- [ ] Review icons and fonts individually; retain only assets covered by applicable licenses or permissions.
- [ ] Update support, feedback, help, terms, privacy, community-guideline, and contact destinations to ChapChap-owned destinations.
- [ ] Review telemetry and crash reporting. Disable it or configure ChapChap-controlled endpoints and document what is collected.
- [ ] Review onboarding, error messages, account flows, notifications, accessibility labels, and translations for ChapChap wording.

## Domains, identifiers, and integrations

- [ ] Confirm ChapChap-owned domains, email addresses, and support contacts are configured consistently.
- [ ] Review URL schemes, universal/app links, OAuth redirects, CAPTCHA allowlists, app association files, and email links before changing domains.
- [ ] Review bundle/package IDs, app groups, widgets, App Clips, keychain groups, push registrations, store records, and upgrade behavior before changing published identifiers.
- [ ] Ensure all supported application backend traffic goes only through ChapChap's Supabase project and `src/chapchap-engine`.
- [ ] Review external services, CI secrets, deployment configuration, and environment-variable examples; remove upstream-owned endpoints and credentials.

## ChapChap-owned setup blockers

- [ ] Create a new EAS project, then replace `TODO_CREATE_NEW_EAS_PROJECT` in `app.config.js` for both `expo.extra.eas.projectId` and `expo.updates.url` with the matching project ID/URL.
- [ ] Configure the EAS/CI environment variables `SENTRY_ORG` and `SENTRY_PROJECT` when enabling Sentry source-map upload/build plugins.
- [ ] Replace the upstream `MCEmojiPicker` git pod with a pinned fork owned by ChapChap. Until that fork exists and is reviewed, this dependency remains a release blocker; current source is fetched from the upstream Bluesky Social repository.

## Rights, attribution, and release review

- [ ] Read [ASSETS.md](../ASSETS.md) and verify rights for every shipped image, icon, font, illustration, and brand asset.
- [ ] Preserve required source attribution and third-party notices in [LICENSE](../LICENSE) and [NOTICE.md](../NOTICE.md).
- [ ] Confirm that screenshots, app-store graphics, OG images, marketing pages, and support pages use approved ChapChap assets and copy.
- [ ] Check for upstream branding in source, generated files, native projects, workflows, Docker images, docs, and localization catalogs.
- [ ] Run the relevant tests, typechecks, translation extraction/compilation, web/native build checks, and `pnpm lint` before release.
