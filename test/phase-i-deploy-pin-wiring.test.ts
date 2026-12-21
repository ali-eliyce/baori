import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { runsBeforePushAndInCi } from './ci/checks.js'

const root = fileURLToPath(new URL('../', import.meta.url))

interface Refusals {
  refusePins: (io: { pinProblems: () => string[] }) => void
}
const { refusePins } = (await import(
  new URL('../scripts/npm-release/refusals.mjs', import.meta.url).href
)) as Refusals

// @obligation NFR-1
// @obligation AC-15
void test('NFR-1 AC-15: pre-push runs the private key scan, and the scan passes on the tracked files', () => {
  const check = runsBeforePushAndInCi('node scripts/deploy-pin.mjs scan')
  assert.equal(check.area, 'all', 'the scan is skipped for some changes')
  const scan = spawnSync(process.execPath, ['scripts/deploy-pin.mjs', 'scan'], {
    cwd: root,
    encoding: 'utf8',
  })
  assert.equal(scan.status, 0, scan.stderr)
})

// @obligation NFR-1
void test('NFR-1: the release path refuses to publish while the deploy pins are empty', () => {
  const pinProblems = (): string[] => ['runtime/cmd/deploy/runtime-pin.json runtime.image is empty']
  assert.throws(() => {
    refusePins({ pinProblems })
  }, /deploy pins are not ready/u)
})
