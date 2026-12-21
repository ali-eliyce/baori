#!/usr/bin/env node
// Checks a release on npm itself, after it was published: every package is there at the version, a new machine installs
// baori from npm and walks it to a finished run on fakes, and the packages came from this repository's release workflow.
// It says "not on npm yet" when npm does not show the version within the wait, and "broken" when what npm gives is wrong.
//   node scripts/after-release.mjs --version 0.1.2
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

import { create } from './clean-machine/install.mjs'
import { machineAt } from './clean-machine/machine.mjs'
import { refuseOtherOrigin } from './clean-machine/provenance.mjs'
import { walk } from './clean-machine/walk.mjs'
import { readPackages } from './npm-release/order.mjs'
import { platformsOf, runtimePackage } from './npm-release/platforms.mjs'
import { NPM_REGISTRY, registryAt } from './npm-release/registry.mjs'

const LOOKS = 30
const LOOK_EVERY_MS = 30_000
const LATEST = ['baori', 'create-baori']
const HELD_AND_SIGNER = ['@baori/contract', '@baori/view', '@baori/tokens', '@baori/signer']

/** What npm holds of a name once it shows the version; refused after a bounded wait. */
const shown = async ({ name, version }, { registry, wait }) => {
  for (let look = 0; look < LOOKS; look += 1) {
    if (look > 0) await wait(LOOK_EVERY_MS)
    const held = await registry.read(name)
    if (held?.versions[version] !== undefined) return held
  }
  throw new Error(
    `not on npm yet: ${name}@${version}. Start this workflow again later with the version.`,
  )
}

/** Waits until npm shows every name at the version, and checks that latest is that version where people install it. */
export const waitForRelease = async ({ names, version }, io) => {
  for (const name of names) {
    const { latest } = (await shown({ name, version }, io))['dist-tags']
    if (LATEST.includes(name) && !version.includes('-') && latest !== version) {
      throw new Error(`broken: latest of ${name} is ${latest}, not ${version}`)
    }
  }
}

/** Checks the origin of every package that must come from the release workflow, by what the lockfile installed. */
export const checkOrigin = async ({ app, version }, registry) => {
  const { packages } = JSON.parse(readFileSync(join(app, 'package-lock.json'), 'utf8'))
  const names = [
    ...['baori', ...HELD_AND_SIGNER],
    `@baori/runtime-${process.platform}-${process.arch}`,
  ]
  for (const name of names) {
    const { integrity } = packages[`node_modules/${name}`] ?? {}
    if (integrity === undefined) throw new Error(`broken: ${name} was not installed from npm`)
    const answer = await registry.attestations(name, version)
    refuseOtherOrigin({ name, version, integrity }, answer)
  }
}

const check = async (version) => {
  const root = join(import.meta.dirname, '..')
  const registry = registryAt(NPM_REGISTRY)
  const names = [
    ...readPackages(root).map((one) => one.manifest.name),
    ...platformsOf(root).map(runtimePackage),
  ]
  await waitForRelease({ names, version }, { registry, wait: sleep })
  const folder = mkdtempSync(join(tmpdir(), 'baori-after-release-'))
  try {
    const machine = machineAt({ work: join(folder, 'walk') })
    const command = `npm create baori@${version} --yes my-app -- --example support-triage`
    const project = await create(machine, command)
    await machine.pass('npm audit signatures', project.app)
    await checkOrigin({ app: project.app, version }, registry)
    await walk(machine, project)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const at = process.argv.indexOf('--version')
  const version = (process.argv[at + 1] ?? '').replace(/^v/, '')
  try {
    if (at < 0 || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version))
      throw new Error('name the released version: --version 0.1.2')
    await check(version)
    process.stdout.write(`after-release: ${version} works from npm\n`)
  } catch (error) {
    process.stderr.write(`after-release: ${error.message}\n`)
    process.exitCode = 1
  }
}
