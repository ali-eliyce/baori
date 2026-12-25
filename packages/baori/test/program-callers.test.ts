// What the callers of a ready program do when it cannot answer: a guard the system refuses to run is named with its file
// by each command that asks it, and a deploy program of another runtime is refused before a build.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { signInGuard } from '../src/cli/connections/signin-guard.js'
import { webhookGuard } from '../src/cli/connections/webhook-register.js'
import { pinnedRunner } from '../src/deploy/set-up-runner.js'

const root = mkdtempSync(join(tmpdir(), 'baori-callers-'))
after(() => {
  rmSync(root, { recursive: true, force: true })
})

const answer = (stdout: string) => () => Promise.resolve({ stdout, stderr: '', code: 0 })

void test('AC-39: connect and the webhook commands name a guard the system will not run, with its file', () => {
  const file = join(root, 'guard')
  writeFileSync(file, '#!/bin/sh\nexit 0\n', { mode: 0o644 })
  const cannotStart = (error: Error & { code?: string }): boolean => {
    assert.equal(error.code, 'guard-cannot-start')
    assert.ok(error.message.includes(file), error.message)
    return true
  }
  assert.throws(() => signInGuard(file, root)('list', []), cannotStart)
  const plan = { connection: 'shop', events: ['order.paid'] } as unknown as Parameters<
    ReturnType<typeof webhookGuard>
  >[1]
  assert.throws(() => webhookGuard(file, root)('register', plan, 'https://a.example'), cannotStart)
})

void test('AC-32: a deploy program that names another runtime than the shipped pin is refused in its own answer form', async () => {
  const other = pinnedRunner(answer('{"ok":true,"pin":"sha256:other"}\n'), 'sha256:ours')
  const refused = await other(['--target', 'aws', '--print-pin'])
  assert.equal(refused.code, 2)
  assert.match(refused.stdout, /"code":"deploy-pin-mismatch"/)
  assert.match(refused.stdout, /not the one runtime-pin\.json names/)
  const same = pinnedRunner(answer('{"ok":true,"pin":"sha256:ours"}\n'), 'sha256:ours')
  assert.equal((await same(['--print-pin'])).code, 0)
  assert.equal((await other(['--target', 'aws'])).code, 0)
  const unfilled = answer('')
  assert.equal(pinnedRunner(unfilled, undefined), unfilled)
})
