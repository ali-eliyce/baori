import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { git, load, release as releaseTo, releaseRepo, repoRoot } from './release-kit/kit.js'
import { registry } from './release-kit/registry.js'

interface Release {
  dryRun: (options: { root: string }) => { packed: string[] }
  pack: (options: {
    root: string
    out: string
    binaries: string
    tag: string
    io: object
  }) => unknown
}
interface Refusals {
  releasePackages: (root: string) => { manifest: { version: string } }[]
  refusePackages: (packages: unknown[], tag: string, preLaunch: boolean) => void
}

const { dryRun, pack } = await load<Release>('scripts/npm-release.mjs')
const { releasePackages, refusePackages } = await load<Refusals>('scripts/npm-release/refusals.mjs')

const made: string[] = []
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

/** A real git repository with three public packages: core, mid (needs core) and leaf (needs mid and core). */
const repo = (overrides: Record<string, Record<string, unknown>> = {}): string => {
  const root = mkdtempSync(join(tmpdir(), 'baori-release-'))
  made.push(root)
  const manifests: Record<string, Record<string, unknown>> = {
    leaf: {
      name: '@baori/leaf',
      version: '1.2.0',
      dependencies: { '@baori/mid': '*', '@baori/core': '*' },
    },
    mid: { name: '@baori/mid', version: '1.2.0', dependencies: { '@baori/core': '*' } },
    core: { name: '@baori/core', version: '1.2.0' },
  }
  for (const [dir, manifest] of Object.entries(manifests)) {
    mkdirSync(join(root, 'packages', dir), { recursive: true })
    writeFileSync(
      join(root, 'packages', dir, 'package.json'),
      JSON.stringify({ ...manifest, ...overrides[dir] }),
    )
  }
  git(root, ['init', '-q'])
  git(root, ['add', '.'])
  git(root, ['commit', '-q', '-m', 'release'])
  git(root, ['tag', 'v1.2.0'])
  return root
}

const packs = { lockfileCurrent: () => true, pinProblems: (): string[] => [] }

// @obligation AC-59 N-a
void test('N-a AC-59: every refusal of the publish job comes before the first publish', async () => {
  const dirty = releaseRepo()
  writeFileSync(join(dirty, 'stray.txt'), 'x')
  const moved = releaseRepo()
  writeFileSync(join(moved, 'next.txt'), 'x')
  git(moved, ['add', '.'])
  git(moved, ['commit', '-q', '-m', 'after the tag'])
  const cases: { root: string; tag?: string; verified?: boolean; message: RegExp }[] = [
    { root: dirty, message: /uncommitted changes/ },
    { root: moved, message: /not at HEAD/ },
    {
      root: releaseRepo({ change: { signer: { version: '1.3.0' } } }),
      message: /does not match the version of @baori\/signer@1\.3\.0/,
    },
    {
      root: releaseRepo({ change: { signer: { private: true } } }),
      message: /@baori\/signer is still private/,
    },
    { root: releaseRepo(), verified: false, message: /verify job has not passed/ },
    { root: releaseRepo(), tag: 'release-1', message: /not v<version>/ },
  ]
  for (const { root, tag = 'v1.2.0', verified = true, message } of cases) {
    const npm = await registry(root)
    const ended = releaseTo({
      root,
      tag,
      verified,
      tarballs: join(root, 'none'),
      record: undefined,
      io: npm.io,
    })
    await assert.rejects(ended, message)
    assert.deepEqual(npm.calls, [], String(message))
  }
})

// @obligation AC-59 N-a
void test('N-a AC-59: every refusal of the pack job comes before anything is packed', () => {
  const root = releaseRepo()
  const private_ = releaseRepo({ change: { contract: { private: true } } })
  const cases: [string, string, object, RegExp][] = [
    [root, 'v1.2.0', { lockfileCurrent: () => false }, /package-lock\.json is out of date/],
    [root, 'v1.2.0', { pinProblems: () => ['runtime.image is empty'] }, /pins are not ready/],
    [root, 'v1.3.0', {}, /the tag v1\.3\.0 does not match the version of /],
    [private_, 'v1.2.0', {}, /@baori\/contract is still private/],
  ]
  for (const [at, tag, change, message] of cases) {
    const out = join(at, 'out')
    const io = { ...packs, ...change }
    assert.throws(() => pack({ root: at, out, binaries: at, tag, io }), message)
    assert.ok(!existsSync(out))
  }
})

// @obligation AC-59 N-a
void test('AC-59: the real publish call asks for provenance and public access and the script reads no token', () => {
  const publish = readFileSync(join(repoRoot, 'scripts/npm-release/publish.mjs'), 'utf8')
  assert.match(publish, /\['publish', path, '--provenance', '--access', 'public'\]/)
  for (const file of ['npm-release.mjs', 'npm-release/io.mjs', 'npm-release/publish.mjs']) {
    assert.doesNotMatch(
      readFileSync(join(repoRoot, 'scripts', file), 'utf8'),
      /NPM_TOKEN|NODE_AUTH_TOKEN|_authToken/,
    )
  }
})

// @obligation AC-801
void test('AC-801 (A-02): the root build builds create-baori after baori, and create-baori has a prepack', () => {
  const rootManifest = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>
  }
  const steps = (rootManifest.scripts.build ?? '').split(' && ')
  const at = (name: string): number => steps.indexOf(`npm run build --workspace packages/${name}`)
  assert.ok(at('create-baori') > at('baori') && at('baori') >= 0, steps.join(' | '))
  const create = JSON.parse(
    readFileSync(join(repoRoot, 'packages/create-baori/package.json'), 'utf8'),
  ) as { scripts: Record<string, string> }
  assert.match(create.scripts.prepack ?? '', /tsc/)
})

// @obligation AC-801
void test('AC-801 (A-02): the dry run fails when a packed tarball lacks its main or bin target, and passes when both are there', () => {
  const root = repo({
    leaf: { main: './dist/index.js', bin: { leaf: './bin/leaf.js' } },
  })
  mkdirSync(join(root, 'packages/leaf/bin'))
  writeFileSync(join(root, 'packages/leaf/bin/leaf.js'), '#!/usr/bin/env node\n')
  assert.throws(
    () => dryRun({ root }),
    /@baori\/leaf@1\.2\.0 would ship without dist\/index\.js: build the package/,
  )
  mkdirSync(join(root, 'packages/leaf/dist'))
  writeFileSync(join(root, 'packages/leaf/dist/index.js'), 'export {}\n')
  assert.deepEqual(dryRun({ root }).packed, [
    '@baori/core@1.2.0',
    '@baori/mid@1.2.0',
    '@baori/leaf@1.2.0',
  ])
})

interface DryRunRegistry {
  readonly url: string
  readonly asked: string[]
}

/** A registry on 127.0.0.1 that knows every version asked for, or none, and records each request. */
const dryRunRegistry = async (holdsEvery: boolean): Promise<DryRunRegistry> => {
  const asked: string[] = []
  const server = createServer((request, response) => {
    asked.push(request.url ?? '')
    response.writeHead(holdsEvery ? 200 : 404, { 'content-type': 'application/json' })
    response.end(holdsEvery ? JSON.stringify({ versions: { '1.2.0': {} } }) : '{}')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  after(() => server.close())
  const { port } = server.address() as AddressInfo
  return { url: `http://127.0.0.1:${String(port)}/`, asked }
}

/** How the command ended for a repository against one registry. */
const dryRunAgainst = (root: string, registry: string): Promise<{ code: number; said: string }> =>
  new Promise((resolve) => {
    execFile(
      process.execPath,
      [join(repoRoot, 'scripts/npm-release.mjs'), '--dry-run', '--root', root],
      { env: { ...process.env, npm_config_registry: registry } },
      (error, stdout, stderr) => {
        resolve({ code: Number(error?.code ?? 0), said: `${stdout}${stderr}` })
      },
    )
  })

void test('AC-1 AC-2: the dry run answers the same for a registry that holds every version and one that holds none', async () => {
  const registries = [await dryRunRegistry(true), await dryRunRegistry(false)]
  const cases = [
    { root: repo(), code: 0, said: /dry run packed 3 packages, published none/ },
    {
      root: repo({ leaf: { main: './dist/index.js' } }),
      code: 1,
      said: /@baori\/leaf@1\.2\.0 would ship without dist\/index\.js/,
    },
    {
      root: repo({ leaf: { bin: { leaf: './bin/leaf.js' } } }),
      code: 1,
      said: /@baori\/leaf@1\.2\.0 would ship without bin\/leaf\.js/,
    },
    { root: repo({ core: { private: true } }), code: 1, said: /@baori\/core is still private/ },
  ]
  for (const one of cases) {
    for (const registry of registries) {
      const ended = await dryRunAgainst(one.root, registry.url)
      assert.equal(ended.code, one.code, ended.said)
      assert.match(ended.said, one.said)
    }
  }
  assert.deepEqual(
    registries.flatMap((registry) => registry.asked),
    [],
    'the dry run asked the registry',
  )
})

void test('every package the release publishes carries one version, so one tag can publish them all', () => {
  const packages = releasePackages(repoRoot)
  const versions = new Set(packages.map((one) => one.manifest.version))
  assert.equal(
    versions.size,
    1,
    `released packages carry ${[...versions].join(', ')}: set every one to the version you will tag`,
  )
  const version = [...versions].join('')
  assert.doesNotThrow(() => {
    refusePackages(packages, `v${version}`, true)
  })
})
