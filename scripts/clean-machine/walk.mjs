// The walk half of the clean-machine check: build, dev, one run on fakes, Ctrl+C and the deploy program, on the project
// the install half made. It needs no network.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'

import { playRun, startDev, stopDev, stopNpx } from './dev.mjs'
import { need } from './machine.mjs'

const here = `${process.platform}-${process.arch}`

/** The installed programs: the ones the pack job built, and on macOS with a signature the system accepts. */
const checkPrograms = async (machine, app) => {
  const folder = join(app, `node_modules/@baori/runtime-${here}`)
  const list = JSON.parse(
    readFileSync(join(app, 'node_modules/baori/runtime-digests.json'), 'utf8'),
  )
  for (const program of ['guard', 'deploy']) {
    const digest = createHash('sha256')
      .update(readFileSync(join(folder, program)))
      .digest('hex')
    need(digest === list.platforms[here][program], `the installed ${program} is not the packed one`)
    if (here === 'darwin-arm64') await machine.pass(`codesign --verify '${join(folder, program)}'`)
  }
  return folder
}

/** Starts the deploy program once with no credentials and reads its own refusal. */
const startDeploy = async (machine, { app, folder }) => {
  const { code, said } = await machine.run(`'${join(folder, 'deploy')}' --target aws`, app)
  need(
    code !== 0 && said.includes('"ok":false'),
    `the deploy program did not refuse by itself:\n${said}`,
  )
}

/** Fails while the network still answers, so a pass proves that the walk needs none. */
export const refuseNetwork = async () => {
  const reached = await globalThis
    .fetch('https://registry.npmjs.org/baori', { signal: globalThis.AbortSignal.timeout(5_000) })
    .then(() => true)
    .catch(() => false)
  need(!reached, 'the network is still on')
}

/** Starts the installed command itself, with no npx between, and reads its own exit code after Ctrl+C. */
const stopsWithZero = async (machine, app) => {
  const dev = await startDev(machine, { app, command: 'node_modules/.bin/baori dev' })
  try {
    await stopDev(machine, dev)
  } finally {
    dev.kill()
  }
}

/** Walks one installed project from build to Ctrl+C with the commands as printed. */
export const walk = async (machine, { app, dev: command }) => {
  await machine.pass('npx baori build', app)
  const plans = join(app, '.baori/plans')
  need(existsSync(plans) && readdirSync(plans).length > 0, 'baori build wrote no plan')
  const folder = await checkPrograms(machine, app)
  const dev = await startDev(machine, { app, command })
  try {
    await playRun(machine, dev, app)
    await stopNpx(machine, dev)
  } finally {
    dev.kill()
  }
  await stopsWithZero(machine, app)
  await startDeploy(machine, { app, folder })
  need(!machine.goRan(), 'something started go')
}
