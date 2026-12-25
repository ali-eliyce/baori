// RL-720d after the owner's set-up script was let in (D-01MABM5ANVYM9KF0SSB6YDVD32): the wording, the compiled map and the
// rule script, whose code did not change.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { parse } from 'yaml'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (file: string): string => readFileSync(join(root, file), 'utf8')
const SCRIPT = '.paqad/scripts/rules/baori/contract/011-no-npm-publish.mjs'

interface RuleMap {
  readonly rules: readonly {
    readonly id: string
    readonly text: string
    readonly scripts: readonly { readonly path: string }[]
  }[]
}

void test('AC-105: RL-720d names the one exception, and the compiled map holds that wording and its script', () => {
  const line = read('docs/instructions/rules/baori/contract.md')
    .split('\n')
    .find((one) => one.includes('<!-- @rule RL-720d -->'))
  assert.ok(line !== undefined)
  for (const part of [
    'the only publisher of a version that holds code is the npm release workflow',
    "The one exception is the owner's set-up script under scripts/npm-release/",
    'one generated empty placeholder (no code, scripts, bin or dependencies)',
    'the contract tarballs also ship on a `contract-v<version>` tag',
  ])
    assert.ok(line.includes(part), part)
  const { rules } = parse(read('docs/instructions/rules/rule-script-map.yml')) as RuleMap
  const rule = rules.find((one) => one.id === 'RL-720d')
  assert.equal(rule?.text, line.replace(/^- /, '').replace(/ <!-- @rule RL-720d -->$/, ''))
  assert.deepEqual(
    rule.scripts.map((one) => one.path),
    [SCRIPT],
  )
})

void test('AC-105: the code of the rule script is what it was, only comment and message text changed', () => {
  const code = read(SCRIPT)
    .split('\n')
    .filter((line) => !line.startsWith('//'))
    .map((line) => line.replace(/message: `(?:[^`])*`/g, 'message'))
    .join('\n')
  assert.equal(
    createHash('sha256').update(code).digest('hex'),
    'd33d6f55a3f156d9b4abaec0c127907698a808e45e2aef0b7793006c54225772',
  )
})
