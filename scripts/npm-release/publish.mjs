// Publishes the packed tarballs of a release: checks everything against the registry first, then sends only what is
// missing, in publish order, and waits until a package can be read before it sends one that names it.
import { preLaunchOf } from '../contract-pack/tag.mjs'
import { readPackages } from './order.mjs'
import { readRelease, tarballFiles } from './pack.mjs'
import { platformsOf, runtimePackage } from './platforms.mjs'
import {
  refuseBelowLaunch,
  refusePackages,
  refuseRepository,
  releasePackages,
} from './refusals.mjs'
import { compareVersions } from './semver.mjs'

/** How long a new version may take to become readable: 60 looks, 5 seconds apart. */
const LOOKS = 60
const LOOK_EVERY_MS = 5_000

/** The owner's step for a name npm does not have yet: a trusted publisher can only be set on a name that exists. */
const SET_UP = 'node scripts/npm-release/set-up-names.mjs --publish'

/** The arguments of one publish. A prerelease goes to next, so latest never moves to it. */
export const publishArgs = ({ path, version }) => [
  ...['publish', path, '--provenance', '--access', 'public'],
  ...['--tag', version.includes('-') ? 'next' : 'latest'],
]

/** Refuses a packed release of another version, or one that is not every package of the repository and each platform. */
const refuseOtherRelease = ({ root, version, packed }) => {
  if (packed.version !== version) {
    throw new Error(
      `the packed release is ${packed.version}, not ${version}: pack the tagged commit.`,
    )
  }
  const wanted = [
    ...readPackages(root).map((one) => one.manifest.name),
    ...platformsOf(root).map(runtimePackage),
  ].sort()
  const names = packed.packages.map((one) => one.manifest.name).sort()
  if (names.join() !== wanted.join()) {
    const odd = [...names, ...wanted].filter(
      (name) => !names.includes(name) || !wanted.includes(name),
    )
    throw new Error(
      `the packed release and the repository do not name the same packages (${odd.join(', ')}): pack the tagged commit.`,
    )
  }
}

/** Refuses a release with a name npm does not have, listing every one, before anything is sent. */
const refuseMissingNames = (states) => {
  const missing = states.filter((one) => one.held === undefined).map((one) => one.name)
  if (missing.length > 0) {
    throw new Error(
      `npm does not have ${missing.join(', ')} yet, and a new name cannot be published from here. The owner runs ${SET_UP} once (docs/progress.md, owner steps), then runs this job again; it sends only what is missing.`,
    )
  }
}

/** Refuses a release that would publish below the highest version npm holds of a name. */
const refuseLower = (states) => {
  for (const { name, version, held } of states) {
    const highest = Object.keys(held.versions).sort(compareVersions).at(-1)
    if (highest !== undefined && compareVersions(highest, version) > 0) {
      throw new Error(
        `${name} is already at ${highest} on npm, above ${version}: release a higher version, so latest never moves back.`,
      )
    }
  }
}

const sameFiles = (one, other) =>
  one.size === other.size &&
  [...one].every(([path, { mode, body }]) => {
    const twin = other.get(path)
    return twin !== undefined && twin.mode === mode && twin.body.equals(body)
  })

/** Whether npm holds this version; refused when it holds other files under it. */
const isThere = async ({ name, version, held, files }, registry) => {
  const there = held.versions[version]
  if (there === undefined) return false
  if (sameFiles(tarballFiles(await registry.tarball(there.dist.tarball)), files)) return true
  throw new Error(
    `${name}@${version} is on npm with other files than this release has, and a published version is never replaced: release a new version from main.`,
  )
}

const baoriNamesOf = ({ manifest }) =>
  Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })

/** Waits until npm can give each of these packages at the version, and refuses the first that never comes. */
const waitReadable = async ({ names, version }, io) => {
  for (const name of names) {
    let there = false
    for (let look = 0; look < LOOKS && !there; look += 1) {
      if (look > 0) await io.wait(LOOK_EVERY_MS)
      there = (await io.registry.read(name))?.versions[version] !== undefined
    }
    if (!there) {
      throw new Error(
        `${name}@${version} was sent but npm does not show it yet, so nothing that needs it was published: run this job again; it sends only what is missing.`,
      )
    }
  }
}

/** Publishes the packages npm lacks, in publish order. Gives what it published and what was there already. */
export const release = async ({ root, tag, verified, tarballs, record, io }) => {
  refuseRepository({ tag, verified, io })
  const preLaunch = preLaunchOf(root)
  const version = tag.slice(1)
  refusePackages(releasePackages(root, preLaunch), tag, preLaunch)
  refuseBelowLaunch(version, preLaunch)
  const packed = readRelease(tarballs, record)
  refuseOtherRelease({ root, version, packed })
  const states = []
  for (const one of packed.packages) states.push({ ...one, held: await io.registry.read(one.name) })
  refuseMissingNames(states)
  refuseLower(states)
  const published = []
  const skipped = []
  for (const one of states) ((await isThere(one, io.registry)) ? skipped : published).push(one)
  const sent = new Set()
  for (const one of published) {
    await waitReadable({ names: baoriNamesOf(one).filter((name) => sent.has(name)), version }, io)
    io.publish(publishArgs(one))
    sent.add(one.name)
  }
  await waitReadable({ names: [...sent], version }, io)
  const said = ({ name }) => `${name}@${version}`
  return { published: published.map(said), skipped: skipped.map(said) }
}
