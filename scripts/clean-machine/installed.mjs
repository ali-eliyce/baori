// What an install of the clean-machine check must have left: the programs of this platform only, and a lockfile that holds
// the very tarballs of the release.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'

import { need } from './machine.mjs'
import { integrityOf, isBaori } from './registry.mjs'

const here = `${process.platform}-${process.arch}`
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

/** Stops with the program's own words when npm left the runtime package out, as a person would meet it. */
export const refuseNoGuard = async (machine, { app, dev }) => {
  if (existsSync(join(app, `node_modules/@baori/runtime-${here}`))) return
  const { code, said } = await machine.run(dev, app)
  throw new Error(`the runtime package is missing, and ${dev} ended with ${code}:\n${said}`)
}

/** Checks that the lockfile holds the very tarballs of this release and only this platform's programs are installed. */
export const checkInstalled = (app, release) => {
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
