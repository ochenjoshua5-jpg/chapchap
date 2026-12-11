const fs = require('node:fs')
const path = require('node:path')
const isCI = require('is-ci')
const {projectRoot, runLocalBin} = require('./run-local-bin')

// Keep postinstall independent of a `pnpm` executable being on PATH. Netlify
// and other CI installers may invoke pnpm through Corepack, but package-local
// CLIs are available once dependencies have been linked.
runLocalBin('lex', ['build', '--clear', '--index-file', '--import-ext', ''])

const englishCatalog = path.join(
  projectRoot,
  'src',
  'locale',
  'locales',
  'en',
  'messages.ts',
)

// Keep routine CI installs cheap; production EAS and web build entry points run
// intl:prepare before bundling, so they never trust this cache.
if (!isCI && !fs.existsSync(englishCatalog)) {
  runLocalBin('lingui', ['compile'])
}
