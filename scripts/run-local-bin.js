const path = require('node:path')
const {spawnSync} = require('node:child_process')

const projectRoot = path.join(__dirname, '..')

/** Run a project-local CLI without depending on the package manager on PATH. */
function runLocalBin(name, args, env = process.env) {
  const executable = path.join(
    projectRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? `${name}.cmd` : name,
  )
  const result = spawnSync(executable, args, {
    cwd: projectRoot,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })

  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

module.exports = {projectRoot, runLocalBin}
