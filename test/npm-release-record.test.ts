// The sha256 of release.json that the pack job gives outside its artifact: tarballs and their record replaced together
// are refused by the publish and by the clean-machine checks, and so is a pack job that gave no sha256.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { before, test } from 'node:test'

import { parse } from 'yaml'

import type { Workflow } from './ci/checks.js'
import { folder, packed, recordOf, release, releaseRepo, repoRoot } from './release-kit/kit.js'
import { placeholders } from './release-kit/registry.js'

const flow = parse(
  readFileSync(join(repoRoot, '.github/workflows/npm-release.yml'), 'utf8'),
) as Workflow
const GIVEN = '${{ needs.pack.outputs.record }}'
const NOT_GIVEN = [undefined, '', 'abc', 'g'.repeat(64)]

let root: string
let ours: ReturnType<typeof packed>
let other: ReturnType<typeof packed>
before(() => {
  root = releaseRepo()
  ours = packed(root)
  other = packed(root, 'planted')
})

void test('AC-25: tarballs replaced together with their record, or a pack job that gave no sha256, publish nothing', async () => {
  const run = { root, tag: 'v1.2.0', verified: true }
  const npm = await placeholders(root, ours.packages)
  await assert.rejects(
    release({ ...run, tarballs: other.dir, record: recordOf(ours.dir), io: npm.io }),
    /release\.json has another sha256 in .*run the release again from its pack job/,
  )
  for (const record of NOT_GIVEN)
    await assert.rejects(
      release({ ...run, tarballs: ours.dir, record, io: npm.io }),
      /the pack job gave no sha256 for release\.json/,
      String(record),
    )
  assert.deepEqual(npm.calls, [])
})

void test('AC-25: the publish command takes the sha256 from its environment and refuses without it', () => {
  const script = join(repoRoot, 'scripts/npm-release.mjs')
  const args = ['--root', root, '--verified', '--tag', 'v1.2.0', '--tarballs', ours.dir]
  const said = (record: string): string =>
    spawnSync(process.execPath, [script, ...args], {
      encoding: 'utf8',
      env: { ...process.env, BAORI_RELEASE_RECORD: record },
    }).stderr
  assert.match(said(''), /npm-release: the pack job gave no sha256 for release\.json/)
  assert.match(said('0'.repeat(64)), /npm-release: release\.json has another sha256/)
})

void test('AC-76: in a release both clean-machine checks refuse replaced tarballs before they start', () => {
  for (const check of ['container', 'host'])
    for (const [record, want] of [
      [recordOf(ours.dir), /release\.json has another sha256/],
      ['', /the pack job gave no sha256/],
    ] as const) {
      const script = join(repoRoot, `scripts/clean-machine/${check}.mjs`)
      const ran = spawnSync(process.execPath, [script, '--tarballs', other.dir], {
        encoding: 'utf8',
        env: { ...process.env, PATH: '/nowhere', BAORI_RELEASE_RECORD: record },
      })
      assert.equal(ran.status, 1, check)
      assert.match(ran.stderr, want, check)
    }
})

void test('AC-25 AC-76: the pack job gives the sha256 of its record as an output, and the three jobs after it take it', () => {
  const pack = flow.jobs.pack
  assert.ok(pack !== undefined)
  assert.deepEqual(pack.outputs, { record: '${{ steps.record.outputs.sha256 }}' })
  const at = pack.steps.findIndex((step) => step.id === 'record')
  assert.match(pack.steps[at - 1]?.run ?? '', /npm-release\.mjs --pack/)
  const work = folder('job')
  mkdirSync(join(work, 'dist'))
  cpSync(ours.dir, join(work, 'dist/npm-release'), { recursive: true })
  const output = join(work, 'output')
  writeFileSync(output, '')
  execFileSync('bash', ['-c', pack.steps[at]?.run ?? 'false'], {
    cwd: work,
    env: { ...process.env, GITHUB_OUTPUT: output },
  })
  assert.equal(readFileSync(output, 'utf8'), `sha256=${recordOf(ours.dir)}\n`)
  for (const [name, command] of [
    ['clean-machine', /checks\.mjs --only clean-machine /],
    ['clean-machine-macos', /checks\.mjs --only clean-machine-macos /],
    ['publish', /npm-release\.mjs --verified/],
  ] as const) {
    const step = flow.jobs[name]?.steps.find((one) => command.test(one.run ?? ''))
    assert.equal(step?.env?.BAORI_RELEASE_RECORD, GIVEN, name)
  }
})
