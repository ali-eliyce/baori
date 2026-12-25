// The platforms that get a ready guard and deploy program. The one table is packages/baori/runtime-platforms.json,
// which the published baori ships and its error texts read too: a new platform is one row there and one npm name.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const PLATFORMS_FILE = 'packages/baori/runtime-platforms.json'

/** The two programs of a runtime package, each named as its folder under runtime/cmd. */
export const PROGRAMS = ['guard', 'deploy']

/** The rows of the platform table: os and cpu as npm and Node name them, goos and goarch as Go does. */
export const platformsOf = (root) => JSON.parse(readFileSync(join(root, PLATFORMS_FILE), 'utf8'))

/** A platform as <os>-<cpu>, the name of its folder and its row in the digest list. */
export const platformId = ({ os, cpu }) => `${os}-${cpu}`

/** The npm name of a platform's runtime package. */
export const runtimePackage = (platform) => `@baori/runtime-${platformId(platform)}`
