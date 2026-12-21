#!/usr/bin/env node
// The npm release (.github/workflows/npm-release.yml), in three commands. All use one staged copy, in which every
// package carries the release's exact version (npm-release/stage.mjs), the held pin-path packages included: only their
// files in the repository stay at 1.0.0 before launch.
//   --dry-run                      packs every package and checks the files; every CI build runs it. Asks npm nothing.
//   --pack --binaries <dir> --out <dir> [--tag v<version>]
//                                  the pack job: adds the runtime packages of the built binaries, and writes the
//                                  tarballs with release.json, their sha256 list. Holds no right to publish.
//                                  BAORI_RUNTIME_SHA256 holds the outputs of the build jobs, the sha256 of each program.
//   --verified --tag v<version> --tarballs <dir>
//                                  the publish job: checks those very files and sends what npm lacks, in dependency
//                                  order, with provenance. It installs and builds nothing, so this path loads only
//                                  Node's own modules. Authentication is the GitHub OIDC trusted publisher: no token.
//                                  BAORI_RELEASE_RECORD holds the sha256 of release.json, from the pack job's output.
import process from 'node:process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { preLaunchOf } from './contract-pack/tag.mjs'
import { realIo } from './npm-release/io.mjs'
import { readPackages } from './npm-release/order.mjs'
import { inScratch, packRelease, writeRelease } from './npm-release/pack.mjs'
import { release } from './npm-release/publish.mjs'
import { refuseOtherPrograms } from './npm-release/runtime-packages.mjs'
import {
  commonVersion,
  refuseLockfile,
  refusePackages,
  refusePins,
  refusePrivate,
  releasePackages,
} from './npm-release/refusals.mjs'

/**
 * Stages and packs every package with the runtime packages of the built `binaries` into `out`, and records each
 * tarball's sha256. With a `tag` the packages must carry its version and the deploy pins must be filled. `built` holds
 * the sha256 of the programs from the build jobs, and a `tag` needs it. Sends nothing.
 */
export const pack = ({ root, out, binaries, tag, built, io }) => {
  refusePrivate(readPackages(root))
  if (tag !== undefined) {
    refusePackages(releasePackages(root), tag, preLaunchOf(root))
    refusePins(io)
  }
  refuseLockfile(io)
  if (tag !== undefined || built !== undefined) refuseOtherPrograms({ root, binaries, built })
  return writeRelease({ root, out, binaries, version: commonVersion(root) })
}

/** Stages and packs every package, held ones too, without writing under root or sending anything. */
export const dryRun = ({ root }) => {
  refusePrivate(readPackages(root))
  const version = commonVersion(root)
  const packed = inScratch((out) => packRelease({ root, out, version }))
  return { packed: packed.map((one) => `${one.name}@${one.version}`) }
}

const option = (args, name) => {
  const at = args.indexOf(name)
  return at < 0 ? undefined : args[at + 1]
}

const packCommand = async (args, root) => {
  const { packIo } = await import('./npm-release/pack-io.mjs')
  const packed = pack({
    root,
    out: resolve(option(args, '--out') ?? 'dist/npm-release'),
    binaries: resolve(option(args, '--binaries') ?? 'dist/runtime-binaries'),
    tag: option(args, '--tag'),
    built: process.env.BAORI_RUNTIME_SHA256,
    io: packIo(root),
  })
  return packed.map((one) => `${one.sha256}  ${one.file}`).join('\n')
}

/** Runs the one command the flags name and gives what it says. */
const run = async (args) => {
  const root = resolve(option(args, '--root') ?? '.')
  if (args.includes('--dry-run')) {
    const { packed } = dryRun({ root })
    return `npm-release: dry run packed ${packed.length} packages, published none`
  }
  if (args.includes('--pack')) return packCommand(args, root)
  const { published, skipped } = await release({
    root,
    tag: option(args, '--tag') ?? process.env.GITHUB_REF_NAME,
    verified: args.includes('--verified'),
    tarballs: resolve(option(args, '--tarballs') ?? 'dist/npm-release'),
    record: process.env.BAORI_RELEASE_RECORD,
    io: realIo(root),
  })
  return `npm-release: published ${published.length}, already on the registry ${skipped.length}`
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.stdout.write(`${await run(process.argv.slice(2))}\n`)
  } catch (error) {
    process.stderr.write(`npm-release: ${error.message}\n`)
    process.exitCode = 1
  }
}
