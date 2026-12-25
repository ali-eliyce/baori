// Packs the staged copy into the tarballs a release publishes and checks each one from its own bytes: the manifest inside
// it, its exact Baori ranges and the files its main and bin name.
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

import { tarEntries } from '../../plugins/build/unpack.mjs'
import { dependencyOrder } from './order.mjs'
import { looseRanges, npmPack, stage } from './stage.mjs'

const PACKAGE = 'package/'

/** The files of an npm tarball, by path inside the package, each with its mode and bytes. */
export const tarballFiles = (bytes) =>
  new Map(
    tarEntries(gunzipSync(bytes)).map(({ path, mode, body }) => [
      path.startsWith(PACKAGE) ? path.slice(PACKAGE.length) : path,
      { mode, body },
    ]),
  )

/** The main and bin targets a package.json names, as paths relative to the package. */
const targetsOf = (manifest) => {
  const bin = typeof manifest.bin === 'string' ? [manifest.bin] : Object.values(manifest.bin ?? {})
  return [manifest.main, ...bin]
    .filter((target) => typeof target === 'string')
    .map((target) => target.replace(/^\.\//, ''))
}

/** Throws a sentence naming what is wrong with one packed package: a missing target or a range that is not exact. */
const refuseTarball = (files, version) => {
  const manifest = JSON.parse(files.get('package.json').body.toString('utf8'))
  const missing = targetsOf(manifest).filter((target) => !files.has(target))
  if (missing.length > 0) {
    throw new Error(
      `${manifest.name}@${manifest.version} would ship without ${missing.join(', ')}: build the package (npm run build) before packing, and list the folder in its files.`,
    )
  }
  const loose = looseRanges(manifest, version)
  if (manifest.version !== version || loose.length > 0) {
    throw new Error(
      `${manifest.name}@${manifest.version} is not staged for ${version}: ${[...loose, `version ${manifest.version}`].join(', ')}. Every Baori package and range of a release carries its exact version, so pack the staged copy.`,
    )
  }
  return manifest
}

/** The sha256 of some bytes, as release.json records it. */
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** Packs the staged packages of `into` into `out` in publish order and gives each tarball's name, file and sha256. */
export const packStaged = ({ into, packages, out, version }) => {
  const ordered = dependencyOrder(packages)
  const packed = npmPack(into, {
    dirs: ordered.map((one) => one.dir),
    args: ['--pack-destination', out],
  })
  const fileOf = new Map(packed.map((one) => [one.name, one.filename]))
  return ordered.map(({ manifest: { name } }) => {
    const file = fileOf.get(name)
    const bytes = readFileSync(join(out, file))
    refuseTarball(tarballFiles(bytes), version)
    return { name, version, file, sha256: sha256(bytes) }
  })
}

/** Runs the work in a temporary folder that is gone when it ends. */
export const inScratch = (work) => {
  const scratch = mkdtempSync(join(tmpdir(), 'baori-npm-release-'))
  try {
    return work(scratch)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** Stages every package under `root` at `version`, with the runtime packages when binaries are given, and packs it. */
export const packRelease = ({ root, out, version, binaries }) =>
  inScratch((into) =>
    packStaged({ into, packages: stage({ root, into, version, binaries }), out, version }),
  )

/** The file beside the tarballs that names each one with its sha256, in publish order. */
const RECORD = 'release.json'

/**
 * The pack job: packs the release into the empty folder `out` and records each tarball's sha256, so the publish job
 * and the clean-machine check use these very files. Refuses a folder that already holds anything.
 */
export const writeRelease = ({ root, out, version, binaries }) => {
  mkdirSync(out, { recursive: true })
  if (readdirSync(out).length > 0) {
    throw new Error(`${out} is not empty: remove it, so no old tarball is taken for a new one.`)
  }
  const packages = packRelease({ root, out, version, binaries })
  writeFileSync(join(out, RECORD), `${JSON.stringify({ version, packages }, null, 2)}\n`)
  return packages
}

const refuseFiles = (dir, said) => {
  throw new Error(
    `${said} in ${dir}, so these are not the files the pack job made: run the release again from its pack job.`,
  )
}

/**
 * Refuses a record other than the one whose sha256 the pack job gave as its output. The record travels with the
 * tarballs, so only a value from outside that artifact finds both replaced together.
 */
const refuseRecord = (dir, bytes, wanted) => {
  if (!/^[0-9a-f]{64}$/.test(wanted ?? '')) {
    throw new Error(
      `the pack job gave no sha256 for ${RECORD} ("${wanted ?? ''}"), so nothing proves that the files in ${dir} are its own: run the release again from its pack job.`,
    )
  }
  if (sha256(bytes) !== wanted) refuseFiles(dir, `${RECORD} has another sha256`)
}

/**
 * The packages of a packed release in publish order, each with its file, bytes and manifest. `record` is the sha256 of
 * release.json from the pack job. Refuses another record and any other file.
 */
export const readRelease = (dir, record) => {
  const bytes = readFileSync(join(dir, RECORD))
  refuseRecord(dir, bytes, record)
  const { version, packages } = JSON.parse(bytes.toString('utf8'))
  const named = packages.map((one) => one.file)
  const there = readdirSync(dir).filter((file) => file !== RECORD)
  const missing = named.filter((file) => !there.includes(file))
  const extra = there.filter((file) => !named.includes(file))
  if (missing.length > 0) refuseFiles(dir, `${missing.join(', ')} is missing`)
  if (extra.length > 0) refuseFiles(dir, `${extra.join(', ')} is not in ${RECORD}`)
  return {
    version,
    packages: packages.map((one) => {
      const bytes = readFileSync(join(dir, one.file))
      if (sha256(bytes) !== one.sha256) refuseFiles(dir, `${one.file} has another sha256`)
      const files = tarballFiles(bytes)
      const manifest = JSON.parse(files.get('package.json').body.toString('utf8'))
      return { ...one, path: join(dir, one.file), files, manifest }
    }),
  }
}
