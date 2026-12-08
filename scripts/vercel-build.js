const {buildWebStatic} = require('./build-web-static')

/*
 * Vercel's install/build settings live in vercel.json. The shared builder pins
 * pnpm 12.16.1 through corepack so the checked-in lockfile is honoured exactly.
 */
buildWebStatic({command: 'corepack', commandArgs: ['pnpm@12.16.1']})
