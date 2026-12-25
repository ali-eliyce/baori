import { createHash } from 'node:crypto'
import { accessSync, constants, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

import {
  programCannotRun,
  programCannotStart,
  programMismatch,
  programNoPlatform,
  programNotInPlugin,
  programNotInstalled,
  type Program,
  type ProgramAt,
} from '../../errors/programs/programs.js'
import { foreignReason } from './header.js'
import { inPlugin } from './home.js'

/** One row of runtime-platforms.json, which the release builds from as well. */
interface Platform {
  readonly os: string
  readonly cpu: string
}

/** The machine a program is looked up for: this one, unless a test names another. */
export interface Machine {
  readonly platform: string
  readonly arch: string
}

/** The sha256 of each program per platform, written once per release into the published baori. */
interface Digests {
  readonly version?: unknown
  readonly platforms?: Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>
}

const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'))

/** Refuses a machine that is not in the shared table, and gives its row's name, such as linux-x64. */
function platformHere(home: string, program: Program, { platform, arch }: Machine): string {
  const rows = readJson(join(home, 'runtime-platforms.json')) as readonly Platform[]
  const known = rows.map(({ os, cpu }) => `${os}-${cpu}`)
  const here = `${platform}-${arch}`
  if (!known.includes(here)) throw programNoPlatform(program, { here, known })
  return here
}

/** The folder of the runtime package beside baori, found as Node finds any dependency, so npm and pnpm both work. */
function folderOf(home: string, at: ProgramAt): string {
  try {
    return dirname(createRequire(join(home, 'package.json')).resolve(`${at.package}/package.json`))
  } catch {
    throw inPlugin(home) ? programNotInPlugin(at.program) : programNotInstalled(at)
  }
}

/** The sha256 the released baori expects, or nothing when its list is missing, malformed or of another version. */
function expected(home: string, here: string, at: ProgramAt): string | undefined {
  try {
    const digests = readJson(join(home, 'runtime-digests.json')) as Digests
    const digest = digests.platforms?.[here]?.[at.program]
    return digests.version === at.version && typeof digest === 'string' ? digest : undefined
  } catch {
    return undefined
  }
}

/** The version and the sha256 of the installed program, or nothing when either cannot be read. */
function found(
  folder: string,
  program: Program,
): { version: unknown; digest: string; bytes: Buffer } | undefined {
  try {
    const { version } = readJson(join(folder, 'package.json')) as { version?: unknown }
    const bytes = readFileSync(join(folder, program))
    return { version, digest: createHash('sha256').update(bytes).digest('hex'), bytes }
  } catch {
    return undefined
  }
}

/** The first bytes of a program and the machine it is to start on. */
interface StartOn {
  readonly bytes: Buffer
  readonly machine: Machine
}

/** Refuses a program this machine would not run: no right to run it, or a file for another system or processor. */
function refuseUnrunnable(program: Program, file: string, start: StartOn): void {
  try {
    accessSync(file, constants.X_OK)
  } catch (error) {
    throw programCannotStart(program, file, (error as Error).message)
  }
  const foreign = foreignReason(start.bytes, start.machine)
  if (foreign !== undefined) throw programCannotRun(program, file, foreign)
}

/**
 * The ready program of an installed baori, checked before each start: its platform, its package, then its version and
 * sha256 against baori's own list, then that this machine can run it. It is run where npm put it. No variable, setting or folder of the project is read,
 * and nothing is built, searched on the PATH or downloaded instead.
 */
export function installedProgram(
  home: string,
  program: Program,
  machine: Machine = process,
): string {
  const here = platformHere(home, program, machine)
  const { version } = readJson(join(home, 'package.json')) as { version: string }
  const at = { program, package: `@baori/runtime-${here}`, version }
  const folder = folderOf(home, at)
  const wanted = expected(home, here, at)
  const have = found(folder, program)
  if (wanted === undefined || have?.digest !== wanted || have.version !== version)
    throw programMismatch(at)
  const file = join(folder, program)
  refuseUnrunnable(program, file, { bytes: have.bytes, machine })
  return file
}
