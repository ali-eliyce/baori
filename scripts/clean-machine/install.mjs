// The install half of the clean-machine check, with the staged registry up: the walk of a new person by the commands the
// packages print, then the installs that go wrong or happen elsewhere. The walk half (walk.mjs) runs after it, with the
// network off in the container.
import { spawn } from 'node:child_process'
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'

import { playRun, startDev, stopNpx } from './dev.mjs'
import { need } from './machine.mjs'
import { integrityOf, isBaori } from './registry.mjs'

const EXAMPLE = 'support-triage'
const here = `${process.platform}-${process.arch}`
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

/** The commands the last line of create names: the folder to enter, the install and the dev command. */
const nextOf = (said) => {
  const found = /Next: cd (\S+), run (npm install), then (npx baori dev)\b/.exec(said)
  need(found !== null, `create printed no next commands:\n${said}`)
  return { folder: found[1], install: found[2], dev: found[3] }
}

/** Creates a project with one command, follows what it prints and gives the app folder and the printed dev command. */
export const create = async (machine, command) => {
  const next = nextOf(await machine.pass(command))
  const app = join(machine.work, next.folder)
  await machine.pass(next.install, app)
  return { app, dev: next.dev }
}

/** Checks that the lockfile holds the very tarballs of this release and only this platform's programs are installed. */
const checkInstalled = (app, release) => {
  const { packages } = readJson(join(app, 'package-lock.json'))
  const integrity = new Map(
    release.packages.map((one) => [one.name, integrityOf(readFileSync(one.path))]),
  )
  const locked = Object.entries(packages)
    .map(([path, one]) => ({ name: path.split('node_modules/').at(-1), ...one }))
    .filter(({ name }) => isBaori(name))
  need(locked.length > 4, 'the lockfile names too few Baori packages')
  for (const one of locked) {
    need(one.version === release.version, `${one.name} is locked at ${one.version}`)
    need(one.integrity === integrity.get(one.name), `${one.name} is not the staged tarball`)
  }
  need(
    locked.some(({ name }) => name === `@baori/runtime-${here}`),
    `the lockfile has no @baori/runtime-${here}`,
  )
  const there = readdirSync(join(app, 'node_modules/@baori')).filter((name) =>
    name.startsWith('runtime-'),
  )
  need(
    there.join() === `runtime-${here}`,
    `the runtime packages installed are ${there.join(', ') || 'none'}, not only runtime-${here}`,
  )
}

const works = async (machine, { app, dev: command }) => {
  const dev = await startDev(machine, { app, command })
  try {
    await playRun(machine, dev, app)
    await stopNpx(machine, dev)
  } finally {
    dev.kill()
  }
}

/** A copy of a created project without its install. */
const freshCopy = (machine, from, name) => {
  const app = join(machine.work, name, 'agents')
  cpSync(from, app, {
    recursive: true,
    filter: (path) => !/\/(node_modules|package-lock\.json|\.baori|storage)$/.test(path),
  })
  return app
}

/** Kills an npm install once it has begun to write packages, then runs it again. */
const interrupted = async (machine, from) => {
  const app = freshCopy(machine, from, 'interrupted')
  const child = spawn('npm', ['install'], {
    cwd: app,
    env: machine.env,
    detached: true,
    stdio: 'ignore',
  })
  const ended = new Promise((resolve) => child.once('exit', (code, signal) => resolve(signal)))
  const begun = () =>
    existsSync(join(app, 'node_modules')) && statSync(join(app, 'node_modules')).isDirectory()
  while (child.exitCode === null && !begun())
    await new Promise((resolve) => globalThis.setTimeout(resolve, 5))
  if (child.exitCode === null) process.kill(-child.pid, 'SIGKILL')
  need((await ended) === 'SIGKILL', 'the npm install ended before it could be interrupted')
  await machine.pass('npm install', app)
  return app
}

/** An install without optional packages is refused by name, and the command the message gives repairs it. */
const withoutOptional = async (machine, from) => {
  const app = freshCopy(machine, from, 'without-optional')
  await machine.pass('npm install --omit=optional', app)
  const { code, said } = await machine.run('npx baori dev', app)
  need(code === 1, `baori dev without its guard exited ${code}`)
  need(said.includes(`@baori/runtime-${here}`), `the refusal does not name the package:\n${said}`)
  const command = /Run (npm install --include=optional),/.exec(said)?.[1]
  need(command !== undefined, `the refusal gives no command:\n${said}`)
  await machine.pass(command, app)
  return app
}

/** A lockfile made on the other system installs this system's programs with npm ci. */
const otherLockfile = async (machine, from) => {
  const app = freshCopy(machine, from, 'other-lockfile')
  const other = process.platform === 'darwin' ? 'linux' : 'darwin'
  await machine.pass(`npm install --os=${other} --cpu=arm64`, app)
  need(
    existsSync(join(app, `node_modules/@baori/runtime-${other}-arm64`)),
    `npm did not act as ${other}`,
  )
  rmSync(join(app, 'node_modules'), { recursive: true })
  await machine.pass('npm ci', app)
  return app
}

/** A platform outside the table still installs, with no runtime package. */
const outsideTable = async (machine, from) => {
  const app = freshCopy(machine, from, 'outside-table')
  await machine.pass('npm install --os=win32 --cpu=x64', app)
  const there = readdirSync(join(app, 'node_modules/@baori'))
  need(!there.some((name) => name.startsWith('runtime-')), 'win32-x64 got a runtime package')
}

/** A connector made by the installed baori installs from the registry and passes its own suite. */
const madeConnector = async (machine, { app }) => {
  await machine.pass('npx baori make:connector notes', app)
  const connector = join(app, 'connector-notes')
  const { dependencies } = readJson(join(connector, 'package.json'))
  const own = readJson(join(app, 'node_modules/baori/package.json')).dependencies['@baori/contract']
  need(
    dependencies['@baori/contract'] === own,
    'the connector asks for another contract than baori',
  )
  await machine.pass('npm install', connector)
  await machine.pass('npm test', connector)
}

/** Every part of the install half. Gives the project the walk half goes on with. */
export const installAll = async (machine, release) => {
  const bare = await machine.pass('npm create baori --yes')
  need(/^No description was given/m.test(bare), `npm create baori does not say why:\n${bare}`)
  const next = nextOf(bare)
  need(next.folder === `${EXAMPLE}/agents`, `npm create baori made ${next.folder}`)
  await machine.pass(next.install, join(machine.work, next.folder))
  const project = await create(machine, `npm create baori --yes my-app -- --example ${EXAMPLE}`)
  checkInstalled(project.app, release)
  const examples = readdirSync(join(project.app, 'node_modules/baori/examples')).filter(
    (name) => name !== EXAMPLE,
  )
  need(examples.length === 4, `the installed baori ships ${examples.length + 1} examples, not five`)
  for (const name of examples)
    await create(machine, `npm create baori --yes the-${name} -- --example ${name}`)
  await madeConnector(machine, project)
  await outsideTable(machine, project.app)
  const repaired = [
    await interrupted(machine, project.app),
    await withoutOptional(machine, project.app),
    await otherLockfile(machine, project.app),
  ]
  for (const app of repaired) await works(machine, { app, dev: project.dev })
  return { ...project, bare: join(machine.work, next.folder) }
}
