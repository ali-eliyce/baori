// What stops a release before anything is packed or published. Each refusal is one sentence that names the fix.
import { HELD_PACKAGES, isHeld, preLaunchOf } from '../contract-pack/tag.mjs'
import { readPackages } from './order.mjs'

/**
 * The packages that carry the release version in the repository: every package under packages/, without the held
 * pin-path packages while the contract is pre-launch. Those stay at 1.0.0 here and get the version when staged.
 */
export const releasePackages = (root, preLaunch = preLaunchOf(root)) =>
  readPackages(root).filter((one) => !isHeld(one.dir, preLaunch))

const nameAndVersion = ({ manifest }) => `${manifest.name}@${manifest.version}`

/** Refuses a package that is still private, held ones included. */
export const refusePrivate = (packages) => {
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
  if (odd.length === 0) return
  const held = preLaunch
    ? ` Before launch ${HELD_PACKAGES.join(', ')} are exempt: they stay at 1.0.0 in the repository and are published at the release version.`
    : ''
  throw new Error(
    `the tag ${tag} does not match the version of ${odd.map(nameAndVersion).join(', ')}: set every package to ${version} or tag the version the packages carry.${held}`,
  )
}

/** The one version the packages carry, held ones aside before launch; refused with the odd ones named. */
export const commonVersion = (root) => {
  const packages = releasePackages(root)
  const versions = new Set(packages.map((one) => one.manifest.version))
  if (versions.size !== 1) {
    throw new Error(
      `the packages carry more than one version (${packages.map(nameAndVersion).join(', ')}): set every package to the same version.`,
    )
  }
  return [...versions].join('')
}

/** Refuses a release with unfilled or wrong deploy pins. */
export const refusePins = (io) => {
  const pins = io.pinProblems()
  if (pins.length > 0) {
    throw new Error(
      `the deploy pins are not ready: ${pins.join('; ')}. Fill them with node scripts/deploy-pin.mjs fill (an owner step), then tag again.`,
    )
  }
}

/** Refuses a lockfile npm would change. */
export const refuseLockfile = (io) => {
  if (!io.lockfileCurrent()) {
    throw new Error(
      'package-lock.json is out of date: run npm install, commit the lockfile and tag again.',
    )
  }
}

/** Refuses a run outside the verified publish job, a tag of another form, and a tree or a tag that is not the release. */
export const refuseRepository = ({ tag, verified, io }) => {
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
  if (!io.onMain()) {
    throw new Error(
      `the commit of ${tag} is not known to be on origin/main: merge it to main first, tag the merged commit, and check out the whole history so this can be read.`,
    )
  }
}

/** After launch refuses a version below 1.0.0: the first release then is v1.0.0 for every package. */
export const refuseBelowLaunch = (version, preLaunch) => {
  if (!preLaunch && Number(version.split('.')[0]) < 1) {
    throw new Error(
      `${version} is below 1.0.0, and PRE_LAUNCH is off: the first release after launch is v1.0.0 for every package. Set every package to 1.0.0 and tag v1.0.0.`,
    )
  }
}
