#!/usr/bin/env node
// Publishes every public workspace package under packages/ whose version is not on the registry yet, in
// dependency order, with provenance. It runs from the npm-release workflow's publish job on a v<version> tag,
// after the verify job passed. Authentication is the GitHub OIDC trusted publisher: no token is stored or read.
// With --dry-run, as every CI build runs it, it stages every public package at one exact version (stage.mjs), the held
// contract pin-path packages included, packs each and checks the packed files. It asks the registry nothing, so a
// version that is already on npm changes nothing. Before launch the held packages (HELD_PACKAGES in
// scripts/contract-pack/tag.mjs) stay at 1.0.0 in the repository, so the version check leaves them out.
import process from 'node:process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { HELD_PACKAGES, isHeld, preLaunchOf } from './contract-pack/tag.mjs'
import { realIo } from './npm-release/io.mjs'
import { dependencyOrder, readPackages } from './npm-release/order.mjs'
import { inScratch, packRelease, writeRelease } from './npm-release/pack.mjs'

/**
 * The packages a release checks, packs and publishes: every package under packages/, without the held pin-path
 * packages while the contract is pre-launch (they stay at 1.0.0 and never go to public npm).
 */
export const releasePackages = (root, preLaunch = preLaunchOf(root)) =>
  readPackages(root).filter((one) => !isHeld(one.dir, preLaunch))

const refuseRepository = ({ tag, verified, io }) => {
  if (verified !== true) {
    throw new Error(
      'the verify job has not passed: run this only from the publish job, which needs the verify job, and pass --verified there.',
    )
  }
  if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(tag ?? '')) {
    throw new Error(`the tag ${tag ?? '(none)'} is not v<version>: push a tag such as v1.0.0.`)
  }
  if (io.git(['status', '--porcelain']) !== '') {
    throw new Error(
      'the working tree has uncommitted changes: commit or discard them and tag a clean commit.',
    )
  }
  const tagged = io.tagCommit(tag)
  if (tagged === '' || tagged !== io.git(['rev-parse', 'HEAD'])) {
    throw new Error(
      `the tag ${tag} is not at HEAD: check out the tagged commit, or move the tag to the commit you mean to release.`,
    )
  }
}

const refusePrivate = (packages) => {
  const priv = packages.filter((one) => one.manifest.private === true)
  if (priv.length > 0) {
    throw new Error(
      `${priv.map((one) => one.manifest.name).join(', ')} is still private: remove "private": true from each package.json so it can be published.`,
    )
  }
}

/** Refuses private packages and any package whose version is not the tag's (held packages are filtered out before). */
export const refusePackages = (packages, tag, preLaunch) => {
  refusePrivate(packages)
  const version = tag.slice(1)
  const odd = packages.filter((one) => one.manifest.version !== version)
  if (odd.length > 0) {
    throw new Error(
      `the tag ${tag} does not match the version of ${odd.map((one) => `${one.manifest.name}@${one.manifest.version}`).join(', ')}: set every package to ${version} or tag the version the packages carry.${preLaunch ? ` Before launch ${HELD_PACKAGES.join(', ')} are exempt: they stay at 1.0.0 and are never published.` : ''}`,
    )
  }
}

const refusePins = (io) => {
  const pins = io.pinProblems?.() ?? []
  if (pins.length > 0) {
    throw new Error(
      `the deploy pins are not ready: ${pins.join('; ')}. Fill them with node scripts/deploy-pin.mjs fill (an owner step), then tag again.`,
    )
  }
}

const refuseLockfile = (io) => {
  if (!io.lockfileCurrent()) {
    throw new Error(
      'package-lock.json is out of date: run npm install, commit the lockfile and tag again.',
    )
  }
}

/** Throws the first refusal as a sentence that names the fix. Publishes nothing. */
export const refuse = ({ root, tag, verified, io }) => {
  refuseRepository({ tag, verified, io })
  refusePins(io)
  const preLaunch = preLaunchOf(root)
  const packages = releasePackages(root, preLaunch)
  refusePackages(packages, tag, preLaunch)
  refuseLockfile(io)
  return packages
}

/** The one version the packages carry, held ones aside before launch; refused with the odd ones named. */
const commonVersion = (root) => {
  const packages = releasePackages(root)
  const versions = new Set(packages.map((one) => one.manifest.version))
  if (versions.size !== 1) {
    throw new Error(
      `the packages carry more than one version (${packages.map((one) => `${one.manifest.name}@${one.manifest.version}`).join(', ')}): set every package to the same version.`,
    )
  }
  return [...versions].join('')
}

/**
 * Stages and packs every package with the runtime packages of the built `binaries` into `out`, and records each
 * tarball's sha256. With a `tag` the packages must carry its version and the deploy pins must be filled. Sends nothing.
 */
export const pack = ({ root, out, binaries, tag, io = realIo(root) }) => {
  refusePrivate(readPackages(root))
  if (tag !== undefined) {
    refusePackages(releasePackages(root), tag, preLaunchOf(root))
    refusePins(io)
  }
  refuseLockfile(io)
  return writeRelease({ root, out, binaries, version: commonVersion(root) })
}

/** Stages and packs every package, held ones too, without writing under root or sending anything. */
export const dryRun = ({ root }) => {
  refusePrivate(readPackages(root))
  const version = commonVersion(root)
  const packed = inScratch((out) => packRelease({ root, out, version }))
  return { packed: packed.map((one) => `${one.name}@${one.version}`) }
}

/** Publishes the packages the registry lacks, in dependency order. Returns what it published and skipped. */
export const release = ({ root, tag, verified, io = realIo(root) }) => {
  const packages = refuse({ root, tag, verified, io })
  const published = []
  const skipped = []
  for (const one of dependencyOrder(packages)) {
    const { name, version } = one.manifest
    if (io.isPublished(name, version)) {
      skipped.push(`${name}@${version}`)
      continue
    }
    io.publish(one.dir)
    published.push(`${name}@${version}`)
  }
  return { published, skipped }
}

const option = (args, name) => {
  const at = args.indexOf(name)
  return at < 0 ? undefined : args[at + 1]
}

/** Runs the one command the flags name and gives what it says. */
const run = (args) => {
  const root = resolve(option(args, '--root') ?? '.')
  if (args.includes('--dry-run')) {
    const { packed } = dryRun({ root })
    return `npm-release: dry run packed ${packed.length} packages, published none`
  }
  if (args.includes('--pack')) {
    const packed = pack({
      root,
      out: resolve(option(args, '--out') ?? 'dist/npm-release'),
      binaries: resolve(option(args, '--binaries') ?? 'dist/runtime-binaries'),
      tag: option(args, '--tag'),
    })
    return packed.map((one) => `${one.sha256}  ${one.file}`).join('\n')
  }
  const { published, skipped } = release({
    root,
    tag: option(args, '--tag') ?? process.env.GITHUB_REF_NAME,
    verified: args.includes('--verified'),
  })
  return `npm-release: published ${published.length}, already on the registry ${skipped.length}`
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.stdout.write(`${run(process.argv.slice(2))}\n`)
  } catch (error) {
    process.stderr.write(`npm-release: ${error.message}\n`)
    process.exitCode = 1
  }
}
