// The refusals of a guard or a deploy program that is not ready: each has its row in the error catalogue and its case in
// the error table that errors.test.ts plays, and each names one fix.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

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
