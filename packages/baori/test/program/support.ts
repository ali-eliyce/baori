import { createHash } from 'node:crypto'
import { chmodSync, cpSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const own = join(import.meta.dirname, '../..')
export const version = '9.9.9'
export const here = `${process.platform}-${process.arch}`
const programs = ['guard', 'deploy'] as const

const json = (file: string, value: unknown): void => {
  writeFileSync(file, JSON.stringify(value))
}

/** The folders of an installed baori and of its runtime package. */
export interface Installed {
  readonly project: string
  readonly home: string
  readonly runtime: string
}

/** Writes baori's own digest list for the two programs, with any part of it replaced. */
export function digestList(home: string, script: string, change: object = {}): void {
  const digest = createHash('sha256').update(script).digest('hex')
  const platforms = { [here]: { guard: digest, deploy: digest } }
  json(join(home, 'runtime-digests.json'), { version, platforms, ...change })
}

/**
 * A baori installed in a new project, as npm lays it out or as pnpm does with links, with a runtime package of this
 * machine whose two programs are the given small script.
 */
export function installed(
  script = '#!/bin/sh\necho "$0 $@"\n',
  layout: 'npm' | 'pnpm' = 'npm',
): Installed {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'baori-installed-')))
  const modules =
    layout === 'npm'
      ? join(project, 'node_modules')
      : join(project, 'node_modules/.pnpm/baori@9.9.9/node_modules')
  const home = join(modules, 'baori')
  const runtime = join(modules, '@baori', `runtime-${here}`)
  mkdirSync(home, { recursive: true })
  mkdirSync(runtime, { recursive: true })
  json(join(home, 'package.json'), { name: 'baori', version })
  cpSync(join(own, 'runtime-platforms.json'), join(home, 'runtime-platforms.json'))
  json(join(runtime, 'package.json'), { name: `@baori/runtime-${here}`, version })
  for (const program of programs) {
    writeFileSync(join(runtime, program), script)
    chmodSync(join(runtime, program), 0o755)
  }
  digestList(home, script)
  return { project, home, runtime }
}
