#!/usr/bin/env node
// Starts the packed guard and deploy program of one platform once each and reads their own refusal, for a platform that
// gets no whole clean-machine walk: darwin-x64 runs under Rosetta on an Apple silicon runner.
//   node scripts/clean-machine/start.mjs --platform darwin-x64 [--tarballs dist/npm-release]
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'

const option = (name) => {
  const at = process.argv.indexOf(name)
  return at < 0 ? undefined : process.argv[at + 1]
}

const platform = option('--platform')
const tarballs = resolve(option('--tarballs') ?? 'dist/npm-release')
const { packages } = JSON.parse(readFileSync(join(tarballs, 'release.json'), 'utf8'))
const file = packages.find((one) => one.name === `@baori/runtime-${platform}`)?.file
const folder = mkdtempSync(join(tmpdir(), 'baori-start-'))
try {
  if (file === undefined) throw new Error(`the release has no runtime package for ${platform}`)
  execFileSync('tar', ['-xzf', join(tarballs, file), '-C', folder])
  for (const [program, args, answer] of [
    ['guard', ['no-such-command'], /guard/],
    ['deploy', ['--target', 'aws'], /"ok":false/],
  ]) {
    const run = spawnSync(join(folder, 'package', program), args, { encoding: 'utf8' })
    const said = `${run.stdout}${run.stderr}`
    if (run.error !== undefined || run.signal !== null || !answer.test(said))
      throw new Error(`the ${program} of ${platform} did not start: ${run.error?.message ?? said}`)
    process.stdout.write(`${platform} ${program} started: ${said.trim().split('\n')[0]}\n`)
  }
} catch (error) {
  process.stderr.write(`clean-machine: ${error.message}\n`)
  process.exitCode = 1
} finally {
  rmSync(folder, { recursive: true, force: true })
}
