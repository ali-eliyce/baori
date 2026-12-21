// The staged copy: a temporary copy of every public package, exactly as a release publishes it. The release version is
// written here and only here, into each package.json and each Baori range, so no `*` reaches npm and the repository
// files never change. The dry run, the pack job, the publish and the clean-machine check all start from this one copy.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { shipExamples } from '../../packages/baori/scripts/ship-examples.mjs'
import { DEPENDENCY_FIELDS, readPackages } from './order.mjs'
import { withRuntime } from './runtime-packages.mjs'

const isBaori = (name) => name === 'baori' || name.startsWith('@baori/')

/** What `npm pack` answers for the given package folders: one entry for each, with its name, file name and files. */
export const npmPack = (root, { dirs, args }) => {
  const out = execFileSync(
    'npm',
    ['pack', ...dirs.map((dir) => `./${dir}`), '--json', '--ignore-scripts', ...args],
    { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  return Object.values(JSON.parse(out))
}

/** A dependency field with every Baori range replaced by the exact version. */
const exactly = (ranges, version) =>
  Object.fromEntries(
    Object.entries(ranges).map(([name, range]) => [name, isBaori(name) ? version : range]),
  )

/** The package.json a release publishes: its own version and every Baori range are the release's exact version. */
export const publishedManifest = (manifest, version) => {
  const fields = DEPENDENCY_FIELDS.filter((field) => manifest[field] !== undefined)
  return {
    ...manifest,
    version,
    ...Object.fromEntries(fields.map((field) => [field, exactly(manifest[field], version)])),
  }
}

/** Each Baori range of a package.json that is not the exact version, as "<field> <name>@<range>". */
export const looseRanges = (manifest, version) =>
  DEPENDENCY_FIELDS.flatMap((field) =>
    Object.entries(manifest[field] ?? {})
      .filter(([name, range]) => isBaori(name) && range !== version)
      .map(([name, range]) => `${field} ${name}@${range}`),
  )

const EXAMPLES = 'examples'

/** Copies the files npm would pack for one package. The shipped examples are left out: they are made afresh. */
const copyPackage = ({ root, into, one, files }) => {
  for (const file of files) {
    if (file === 'package.json' || (one.manifest.name === 'baori' && file.startsWith(EXAMPLES)))
      continue
    const target = join(into, one.dir, file)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(join(root, one.dir, file), target)
  }
}

/** Whether this baori package ships the examples of the repository it is in. */
const shipsExamples = (root, { manifest }) =>
  manifest.name === 'baori' &&
  (manifest.files ?? []).includes(EXAMPLES) &&
  existsSync(join(root, EXAMPLES))

/**
 * Writes the staged copy of every package under `root` into the empty folder `into`, at the release `version`, and
 * gives the staged packages. With the folder of built `binaries` it adds the runtime packages and baori's digest list.
 * Nothing under `root` is written.
 */
export const stage = ({ root, into, version, binaries }) => {
  const packages = readPackages(root)
  const listed = new Map(
    npmPack(root, { dirs: packages.map((one) => one.dir), args: ['--dry-run'] }).map((one) => [
      one.name,
      one.files.map((file) => file.path),
    ]),
  )
  const staged = packages.map((one) => {
    const { dir, manifest } = one
    copyPackage({ root, into, one, files: listed.get(manifest.name) ?? [] })
    if (shipsExamples(root, one))
      shipExamples(undefined, { out: join(into, dir, EXAMPLES), version })
    const published = publishedManifest(manifest, version)
    mkdirSync(join(into, dir), { recursive: true })
    writeFileSync(join(into, dir, 'package.json'), `${JSON.stringify(published, null, 2)}\n`)
    return { dir, manifest: published }
  })
  if (binaries === undefined) return staged
  return withRuntime({ root, into, version, binaries, packages: staged })
}
