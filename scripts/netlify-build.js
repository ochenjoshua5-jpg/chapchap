const {buildWebStatic} = require('./build-web-static')

/*
 * Netlify provides the pnpm version pinned in netlify.toml (PNPM_VERSION) on
 * PATH, so use it directly rather than going through corepack.
 */
buildWebStatic()
