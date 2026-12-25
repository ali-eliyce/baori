#!/usr/bin/env node
// Runs both halves of the clean-machine check on this machine, in a temporary folder that is gone when it ends. It is
// how macOS is checked, where no container exists: a go that records its use and fails is first on the PATH.
//   node scripts/clean-machine/host.mjs [--tarballs dist/npm-release] [--drop <package>]
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'

import { refuseReplaced } from './given.mjs'

const option = (name) => {
  const at = process.argv.indexOf(name)
  return at < 0 ? undefined : process.argv[at + 1]
}

const folder = mkdtempSync(join(tmpdir(), 'baori-clean-machine-'))
const work = join(folder, 'walk')
const tarballs = resolve(option('--tarballs') ?? 'dist/npm-release')
const drop = option('--drop')
const halves = [
  [
    ...['install', '--tarballs', tarballs],
    ...['--work', work, ...(drop === undefined ? [] : ['--drop', drop])],
  ],
  ['walk', '--work', work],
]
const script = join(import.meta.dirname, '../clean-machine.mjs')
// A stopped check still removes its folder: the signal ends the half that runs, and the finally below runs.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  process.on(signal, () => {
    process.exitCode = 130
  })

try {
  refuseReplaced(tarballs)
  const failed = halves.some(
    (args) => spawnSync(process.execPath, [script, ...args], { stdio: 'inherit' }).status !== 0,
  )
  process.exitCode = failed ? 1 : 0
} catch (error) {
  process.stderr.write(`clean-machine: ${error.message}\n`)
  process.exitCode = 1
} finally {
  rmSync(folder, { recursive: true, force: true })
}
