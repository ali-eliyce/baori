// The refusals of a guard or a deploy program that is not ready: each has its row in the error catalogue and its case in
// the error table that errors.test.ts plays, and each names one fix.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { programCannotRun } from '../src/errors/programs/programs.js'
import { cliCases } from './cli-error-cases.js'

const CATALOGUE = join(import.meta.dirname, '../../../docs/modules/framework/error-catalog.md')

void test('AC-40: each new refusal has a row in the catalogue, a case in the error table and one fix', async () => {
  const rows = readFileSync(CATALOGUE, 'utf8').split('\n')
  const fixes = {
    'guard-not-installed': 'npm install --include=optional',
    'guard-mismatch': 'npm install again',
    'guard-no-platform': 'WSL',
    'guard-cannot-start': '/m/guard',
  }
  for (const [code, fix] of Object.entries(fixes)) {
    assert.equal(rows.filter((row) => row.startsWith(`| \`${code}\``)).length, 1, code)
    const cases = cliCases.filter(([own]) => own === code)
    assert.equal(cases.length, 1, code)
    await assert.rejects(cases[0]?.[2] ?? (() => Promise.resolve()), (error: Error) => {
      assert.ok(error.message.includes(fix), error.message)
      return true
    })
  }
})

void test('AC-39: a program refused by its header says the system was never asked, under the same code and row', () => {
  const reason =
    'it is a Linux program for another processor (ELF machine 183), and this machine is linux-x64'
  const error = programCannotRun('deploy', '/m/deploy', reason)
  assert.equal(error.code, 'guard-cannot-start')
  assert.equal(
    error.message,
    `The deploy program was not started, as /m/deploy cannot run on this machine: ${reason}. This version of baori carries a program that does not fit this machine, so install another version of baori and report this to the Baori project.`,
  )
  assert.doesNotMatch(error.message, /system refused/)
  const row = readFileSync(CATALOGUE, 'utf8')
    .split('\n')
    .find((one) => one.startsWith('| `guard-cannot-start`'))
  assert.match(
    String(row),
    /was not started, as <file> cannot run on this machine: <what the file is for>/,
  )
})
