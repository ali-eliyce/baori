// The publish job of a release, against a registry on 127.0.0.1: what it refuses before the first publish, the order it
// sends in, and that a rerun after a stop at any point ends in the same set.
import assert from 'node:assert/strict'
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { before, test } from 'node:test'

import {
  folder,
  git,
  load,
  packed,
  recordOf,
  release,
  releaseRepo,
  repoRoot,
  type Io,
} from './release-kit/kit.js'
import { placeholders, registry } from './release-kit/registry.js'

const { compareVersions } = await load<{ compareVersions: (one: string, other: string) => number }>(
  'scripts/npm-release/semver.mjs',
)
const { publishArgs } = await load<{
  publishArgs: (one: { path: string; version: string }) => string[]
}>('scripts/npm-release/publish.mjs')
const { realIo } = await load<{ realIo: (root: string) => Io }>('scripts/npm-release/io.mjs')
const { registryAt } = await load<{
  registryAt: (address: string, wait: () => Promise<void>) => { read: (name: string) => unknown }
}>('scripts/npm-release/registry.mjs')

const root = releaseRepo()
let dir: string
let packages: ReturnType<typeof packed>['packages']
let run: { root: string; tag: string; verified: boolean; tarballs: string; record: string }
let names: string[]
let runtimes: string[]
let all: string[]
// Packed in a hook, not at import, so a reader that only counts the tests of this file runs no npm.
before(() => {
  ;({ dir, packages } = packed(root))
  run = { root, tag: 'v1.2.0', verified: true, tarballs: dir, record: recordOf(dir) }
  names = packages.map((one) => one.name)
  runtimes = names.filter((name) => name.startsWith('@baori/runtime-'))
  all = names.map((name) => `${name}@1.2.0`)
})

/** The folder of tarballs, copied so a test may change it. */
const copied = (): string => {
  const at = join(folder('copy'), 'release')
  cpSync(dir, at, { recursive: true })
  return at
}

void test('AC-11: every package is sent with provenance, in public, to latest; a prerelease goes to next', () => {
  for (const version of ['1.2.0', '0.1.2'])
    assert.deepEqual(publishArgs({ path: '/x/baori.tgz', version }), [
      'publish',
      '/x/baori.tgz',
      '--provenance',
      '--access',
      'public',
      '--tag',
      'latest',
    ])
  const next = publishArgs({ path: '/x/baori.tgz', version: '1.0.0-rc.1' })
  assert.deepEqual(next.slice(-2), ['--tag', 'next'])
  assert.ok(!next.includes('latest'))
})

void test('AC-16 AC-18: over placeholders every package is sent after the ones it names, and latest becomes the release', async () => {
  const npm = await placeholders(root, packages)
  const { published, skipped } = await release({ ...run, io: npm.io })
  assert.deepEqual([published, skipped], [all, []])
  assert.equal(names.at(-1), 'create-baori')
  for (const name of [...runtimes, '@baori/contract', '@baori/signer'])
    assert.ok(names.indexOf(name) < names.indexOf('baori'), name)
  assert.ok(names.indexOf('@baori/contract') < names.indexOf('@baori/signer'))
  assert.equal(runtimes.length, 4)
  for (const name of names) assert.equal(npm.tags.get(`${name}@latest`), '1.2.0', name)
})

void test('AC-12: a name with a higher version on npm stops the release before the first publish', async () => {
  const npm = await placeholders(root, packages)
  npm.put('@baori/signer', '1.10.0', Buffer.from('later'))
  await assert.rejects(
    release({ ...run, io: npm.io }),
    /@baori\/signer is already at 1\.10\.0 on npm, above 1\.2\.0/,
  )
  assert.deepEqual(npm.calls, [])
})

void test('AC-12: versions compare as npm orders them', () => {
  const ordered = ['0.0.0', '0.1.2', '0.1.10', '1.0.0-1', '1.0.0-rc.2', '1.0.0-rc.10', '1.0.0']
  assert.deepEqual([...ordered].reverse().sort(compareVersions), ordered)
  assert.equal(compareVersions('1.0.0-rc.1', '1.0.0-rc.1'), 0)
  assert.ok(compareVersions('1.0.0-rc', '1.0.0-rc.1') < 0)
})

void test('AC-13: with PRE_LAUNCH off a version below 1.0.0 is refused, and 1.0.0 is not', async () => {
  for (const [version, refused] of [
    ['0.2.0', true],
    ['1.0.0', false],
  ] as const) {
    const after = releaseRepo({ version, preLaunch: false })
    const made = packed(after)
    const npm = await placeholders(after, made.packages)
    const ended = release({
      root: after,
      tag: `v${version}`,
      verified: true,
      tarballs: made.dir,
      record: recordOf(made.dir),
      io: npm.io,
    })
    if (!refused) assert.equal((await ended).published.length, names.length)
    else {
      await assert.rejects(ended, /first release after launch is v1\.0\.0 for every package/)
      assert.deepEqual(npm.calls, [])
    }
  }
})

void test('AC-14 AC-15: names npm lacks are listed in one message with the step of the owner, and the rerun sends the rest', async () => {
  const npm = await registry(root)
  const there = names.filter((name) => !['@baori/contract', runtimes[0]].includes(name))
  for (const name of there) npm.put(name, '0.0.0', Buffer.from('placeholder'))
  await assert.rejects(release({ ...run, io: npm.io }), (error: Error) => {
    assert.match(
      error.message,
      /npm does not have @baori\/contract, @baori\/runtime-darwin-arm64 yet/,
    )
    assert.match(error.message, /node scripts\/npm-release\/set-up-names\.mjs --publish/)
    return true
  })
  assert.deepEqual(npm.calls, [])
  for (const name of names.filter((one) => !there.includes(one)))
    npm.put(name, '0.0.0', Buffer.from('placeholder'))
  assert.deepEqual((await release({ ...run, io: npm.io })).published, all)
})

void test('AC-17: a runtime package that never becomes readable stops baori and create-baori, and is named', async () => {
  const npm = await placeholders(root, packages)
  const slow = runtimes[2] ?? ''
  const io: Io = {
    ...npm.io,
    publish: (args) => {
      npm.io.publish(args)
      if (String(args[1]).includes('linux-arm64')) npm.hidden.add(slow)
    },
  }
  await assert.rejects(
    release({ ...run, io }),
    new RegExp(`${slow}@1\\.2\\.0 was sent but npm does not show it yet`),
  )
  const sent = npm.calls.map((args) => args[1] ?? '')
  assert.ok(!sent.some((file) => /\/(create-)?baori-1\.2\.0\.tgz$/.test(file)), sent.join(' '))
})

void test('AC-19: after a stop behind any publish a rerun sends only what is missing and ends in the same set', async () => {
  const whole = await placeholders(root, packages)
  await release({ ...run, io: whole.io })
  const setOf = (npm: typeof whole): string[] =>
    [...npm.held].flatMap(([name, versions]) => [...versions.keys()].map((one) => `${name}@${one}`))
  for (let stop = 1; stop < names.length; stop += 1) {
    const npm = await placeholders(root, packages)
    const io: Io = {
      ...npm.io,
      publish: (args) => {
        npm.io.publish(args)
        if (npm.calls.length === stop) throw new Error('the runner went away')
      },
    }
    await assert.rejects(release({ ...run, io }), /the runner went away/)
    const again = await release({ ...run, io: npm.io })
    assert.deepEqual([again.skipped, again.published], [all.slice(0, stop), all.slice(stop)])
    assert.deepEqual(setOf(npm).sort(), setOf(whole).sort())
  }
})

void test('AC-20 AC-21: a version on npm with other files stops the release before the first publish and is named', async () => {
  const other = packed(root, 'another build')
  for (const name of [runtimes[3] ?? '', 'baori']) {
    const npm = await placeholders(root, packages)
    const file = other.packages.find((one) => one.name === name)?.file ?? ''
    npm.put(name, '1.2.0', readFileSync(join(other.dir, file)))
    await assert.rejects(
      release({ ...run, io: npm.io }),
      new RegExp(`${name}@1\\.2\\.0 is on npm with other files than this release has`),
    )
    assert.deepEqual(npm.calls, [])
  }
})

void test('AC-25: a tarball that is changed, missing, extra or of another release stops it before the first publish, by name', async () => {
  const file = packages[0]?.file ?? ''
  const changes: [RegExp, (at: string) => void][] = [
    [
      new RegExp(`${file} has another sha256`),
      (at) => {
        appendFileSync(join(at, file), 'x')
      },
    ],
    [
      new RegExp(`${file} is missing`),
      (at) => {
        rmSync(join(at, file))
      },
    ],
    [
      /planted\.tgz is not in release\.json/,
      (at) => {
        copyFileSync(join(at, file), join(at, 'planted.tgz'))
      },
    ],
    [
      new RegExp(`${file} is missing`),
      (at) => {
        renameSync(join(at, file), join(at, 'planted.tgz'))
      },
    ],
    [
      /the packed release is 1\.3\.0, not 1\.2\.0/,
      (at) => {
        const record = JSON.parse(readFileSync(join(at, 'release.json'), 'utf8')) as object
        writeFileSync(join(at, 'release.json'), JSON.stringify({ ...record, version: '1.3.0' }))
      },
    ],
    [
      /do not name the same packages/,
      (at) => {
        const record = JSON.parse(readFileSync(join(at, 'release.json'), 'utf8')) as {
          packages: object[]
        }
        writeFileSync(
          join(at, 'release.json'),
          JSON.stringify({ ...record, packages: record.packages.slice(1) }),
        )
        rmSync(join(at, file))
      },
    ],
  ]
  for (const [want, change] of changes) {
    const tarballs = copied()
    change(tarballs)
    const npm = await placeholders(root, packages)
    await assert.rejects(
      release({ ...run, tarballs, record: recordOf(tarballs), io: npm.io }),
      want,
    )
    assert.deepEqual(npm.calls, [])
  }
})

void test('AC-22: a tag whose commit is not on origin/main, or a checkout that cannot tell, publishes nothing', async () => {
  const aside = releaseRepo()
  git(aside, ['checkout', '-q', '-b', 'aside'])
  writeFileSync(join(aside, 'next.txt'), 'x')
  git(aside, ['add', '.'])
  git(aside, ['commit', '-q', '-m', 'not merged'])
  git(aside, ['tag', '-f', 'v1.2.0'])
  const blind = releaseRepo()
  git(blind, ['update-ref', '-d', 'refs/remotes/origin/main'])
  for (const at of [aside, blind]) {
    assert.equal(realIo(at).onMain(), false)
    const npm = await placeholders(at, packages)
    const io = { ...npm.io, onMain: realIo(at).onMain }
    await assert.rejects(release({ ...run, root: at, io }), /not known to be on origin\/main/)
    assert.deepEqual(npm.calls, [])
  }
  assert.equal(realIo(root).onMain(), true)
  assert.equal(realIo(root).tagCommit('v1.2.0'), realIo(root).git(['rev-parse', 'HEAD']))
  assert.equal(realIo(root).tagCommit('v9.9.9'), '')
})

void test('a registry that does not answer is asked a bounded number of times and named', async () => {
  let waited = 0
  const wait = (): Promise<void> => {
    waited += 1
    return Promise.resolve()
  }
  const closed = registryAt('http://127.0.0.1:1', wait)
  await assert.rejects(Promise.resolve(closed.read('baori')), /could not be read at http:\/\/127/)
  assert.equal(waited, 3)
})

void test('AC-24: the publish path loads only modules of Node and files of this repository, so it needs no install', () => {
  const seen = new Set<string>()
  const outside: string[] = []
  const visit = (file: string): void => {
    if (seen.has(file)) return
    seen.add(file)
    const text = readFileSync(file, 'utf8')
    for (const [, from = ''] of text.matchAll(/^(?:import|\}) (?:.* )?(?:from )?'([^']+)'$/gmu)) {
      if (from.startsWith('.')) visit(resolve(dirname(file), from))
      else if (!builtinModules.includes(from.replace('node:', ''))) outside.push(`${file}: ${from}`)
    }
  }
  visit(join(repoRoot, 'scripts/npm-release.mjs'))
  assert.ok(seen.size > 8)
  assert.deepEqual(outside, [])
})
