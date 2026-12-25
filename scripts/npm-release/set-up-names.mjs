#!/usr/bin/env node
// The owner's one-time set-up of the new npm names, run by hand on the owner's machine after npm login (RL-720d). npm lets
// a workflow publish a name only once the name exists and trusts the workflow, so a missing name gets an empty
// placeholder and every name gets the release workflow as its trusted publisher. With no flag it only says what it
// would do; --publish does it. It never publishes to a name that exists, can be run again, and refuses to run in CI.
// npm asks for its own confirmation, perhaps more than once: choose its five-minute skip when it offers one.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

import { NPM_REGISTRY, registryAt } from './registry.mjs'

const NAMES = [
  '@baori/contract',
  '@baori/view',
  '@baori/tokens',
  '@baori/runtime-darwin-arm64',
  '@baori/runtime-darwin-x64',
  '@baori/runtime-linux-arm64',
  '@baori/runtime-linux-x64',
]
const PUBLISHER = {
  repository: 'baori-ai/baori',
  file: 'npm-release.yml',
  environment: 'npm-publish',
}
const PERMISSION = 'createPackage'
const PLACEHOLDER = '0.0.1'
const NPM = ['exec', '--yes', '--package=npm@11.21.3', '--', 'npm']

/** Writes the empty placeholder of a name into a folder. */
export const writePlaceholder = (folder, name) => {
  const manifest = {
    name,
    version: PLACEHOLDER,
    description: 'A placeholder that holds this name until the first Baori release.',
    license: 'MIT',
    repository: { type: 'git', url: 'git+https://github.com/baori-ai/baori.git' },
  }
  writeFileSync(join(folder, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  writeFileSync(
    join(folder, 'README.md'),
    `# ${name}\n\nThis version is an empty placeholder. Install \`baori\` instead: npm create baori\n`,
  )
}

/** Refuses a placeholder that holds anything but its package.json and README, or could run or install something. */
export const refuseUnlessEmpty = (folder) => {
  const files = readdirSync(folder).sort().join()
  const manifest = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
  const allowed = ['name', 'version', 'description', 'license', 'repository']
  const extra = Object.keys(manifest).filter((key) => !allowed.includes(key))
  if (files !== 'README.md,package.json' || extra.length > 0 || manifest.version !== PLACEHOLDER) {
    throw new Error(
      `the placeholder of ${manifest.name} is not empty (${[files, ...extra].join(', ')}): nothing was published.`,
    )
  }
}

/** What is wrong with the publishers a name has: nothing, that there is none, or that one differs. */
const judge = (publishers) => {
  if (publishers.length === 0) return 'none'
  const right = ({ permissions = [], ...one }) =>
    Object.entries(PUBLISHER).every(([key, value]) => one[key] === value) &&
    permissions.join() === PERMISSION
  return publishers.length === 1 && right(publishers[0]) ? 'right' : 'different'
}

const giveName = (name, io) => {
  const folder = mkdtempSync(join(tmpdir(), 'baori-placeholder-'))
  try {
    io.write(folder, name)
    refuseUnlessEmpty(folder)
    io.publish(folder)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

const givePublisher = (name, io) => {
  const found = judge(io.publishers(name))
  if (found === 'none') io.trust(name)
  return {
    none: 'trusted publisher set',
    right: 'trusted publisher is right already',
    different: `HAS A DIFFERENT TRUSTED PUBLISHER, not changed: check it on https://www.npmjs.com/package/${name}/access`,
  }[found]
}

const planOf = (missing) =>
  missing
    ? `would publish the empty ${PLACEHOLDER} placeholder and set the trusted publisher`
    : 'exists, so nothing is published; would set the trusted publisher if it has none'

/** Sets every name up, or only says what it would do. Gives one line for each name. */
export const setUpNames = async ({ real, env }, io) => {
  if (env.CI || env.GITHUB_ACTIONS) {
    throw new Error('this script is for the owner at their own machine and never runs in CI.')
  }
  const { repository, file, environment } = PUBLISHER
  io.say(
    `Trusted publisher: ${repository}, workflow ${file}, environment ${environment}, publish allowed, stage publish not allowed.`,
  )
  for (const name of NAMES) {
    const missing = (await io.registry.read(name)) === undefined
    if (!real) {
      io.say(`${name}: ${planOf(missing)}`)
      continue
    }
    if (missing) giveName(name, io)
    io.say(`${name}: ${missing ? 'placeholder published' : 'exists'}; ${givePublisher(name, io)}`)
  }
  io.say(
    real
      ? 'Done. Push the release tag straight after this.'
      : 'Nothing was changed. Add --publish to do it.',
  )
}

/** The arguments npm takes to set the publisher of a name. */
export const trustArgs = (name) => [
  ...['trust', 'github', name, '--file', PUBLISHER.file, '--repository', PUBLISHER.repository],
  ...['--environment', PUBLISHER.environment, '--allow-publish', '--yes'],
]

/** The publishers in what npm prints for a name: one JSON object after another, or a sentence when there is none. */
export const publishersIn = (said) =>
  said
    .split(/^(?=\{)/m)
    .filter((part) => part.startsWith('{'))
    .map((part) => JSON.parse(part))

const npm = (args, options = { stdio: 'inherit' }) =>
  execFileSync('npm', [...NPM, ...args, '--registry', NPM_REGISTRY], options)

/** Asks npm for the publishers. When npm wants a confirmation, the same question runs once where a person can answer. */
const askPublishers = (name) => {
  const args = ['trust', 'list', name, '--json']
  const quiet = () =>
    spawnSync('npm', [...NPM, ...args, '--registry', NPM_REGISTRY], { encoding: 'utf8' })
  let answer = quiet()
  if (answer.status !== 0 && answer.stderr.includes('EOTP')) {
    npm(args)
    answer = quiet()
  }
  if (answer.status !== 0) {
    throw new Error(
      `npm did not list the trusted publishers of ${name}. Run npm login, choose npm's five-minute skip, then run this again:\n${answer.stderr}`,
    )
  }
  return publishersIn(answer.stdout)
}

const realIo = () => ({
  registry: registryAt(NPM_REGISTRY),
  write: writePlaceholder,
  publish: (folder) => npm(['publish', folder, '--access', 'public', '--ignore-scripts']),
  publishers: askPublishers,
  trust: (name) => npm(trustArgs(name)),
  say: (line) => process.stdout.write(`${line}\n`),
})

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    await setUpNames({ real: process.argv.includes('--publish'), env: process.env }, realIo())
  } catch (error) {
    process.stderr.write(`set-up-names: ${error.message}\n`)
    process.exitCode = 1
  }
}
