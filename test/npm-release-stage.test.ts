// The staged copy a release packs and publishes, made from the real packages: one exact version everywhere, the
// examples at that version, and nothing written in the repository.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { pathToFileURL } from 'node:url'

type Ranges = Record<string, string>
interface Manifest {
  name: string
  version: string
  dependencies?: Ranges
  optionalDependencies?: Ranges
  peerDependencies?: Ranges
  devDependencies?: Ranges
}
interface Staged {
  dir: string
  manifest: Manifest
}
interface Packed {
  name: string
  version: string
  file: string
  sha256: string
}
type Files = Map<string, { mode: number; body: Buffer }>

const repoRoot = join(import.meta.dirname, '..')
const load = async <T>(path: string): Promise<T> =>
  (await import(pathToFileURL(join(repoRoot, path)).href)) as T
const { stage } = await load<{
  stage: (options: { root: string; into: string; version: string }) => Staged[]
}>('scripts/npm-release/stage.mjs')
const { packStaged, tarballFiles } = await load<{
  packStaged: (options: {
    into: string
    packages: Staged[]
    out: string
    version: string
  }) => Packed[]
  tarballFiles: (bytes: Buffer) => Files
}>('scripts/npm-release/pack.mjs')

const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'))
/** A version no manifest of the repository carries, so a value that was not staged is seen. */
const version = '7.8.9'
const scratch = mkdtempSync(join(tmpdir(), 'baori-stage-'))
const into = join(scratch, 'staged')
const status = (): string =>
  execFileSync('git', ['status', '--porcelain'], { cwd: repoRoot, encoding: 'utf8' })

let staged: Staged[] = []
let statusBefore = ''
before(() => {
  statusBefore = status()
  staged = stage({ root: repoRoot, into, version })
})
after(() => {
  rmSync(scratch, { recursive: true, force: true })
})

/** Every Baori package a package.json names in any field, with its range. */
const baoriRanges = (manifest: Manifest): [string, string][] =>
  [
    manifest.dependencies,
    manifest.optionalDependencies,
    manifest.peerDependencies,
    manifest.devDependencies,
  ].flatMap((ranges) =>
    Object.entries(ranges ?? {}).filter(([name]) => name === 'baori' || name.startsWith('@baori/')),
  )

void test('AC-3: every staged manifest carries the release version, and every Baori range in it is that exact version', () => {
  const folders = readdirSync(join(repoRoot, 'packages'))
  const packages = folders.filter((dir) =>
    existsSync(join(repoRoot, 'packages', dir, 'package.json')),
  )
  assert.equal(staged.length, packages.length)
  const ranges = staged.flatMap(({ dir }) => {
    const manifest = readJson(join(into, dir, 'package.json')) as Manifest
    assert.equal(manifest.version, version, dir)
    return baoriRanges(manifest)
  })
  assert.ok(ranges.length > staged.length, 'no Baori range was read')
  assert.deepEqual(
    ranges.filter(([, range]) => range !== version),
    [],
  )
})

void test('AC-6: staging writes nothing in the repository, whose manifests keep their versions and ranges', () => {
  assert.equal(status(), statusBefore)
  const own = readJson(join(repoRoot, 'packages/baori/package.json')) as Manifest
  assert.equal(own.dependencies?.['@baori/contract'], '*')
})

void test('AC-7: the staged baori ships all five examples, each asking for the staged version of every Baori package', () => {
  const folder = join(into, 'packages/baori/examples')
  const names = readdirSync(folder).sort()
  assert.deepEqual(names, [
    'acme-shop',
    'ask-the-handbook',
    'lead-follow-up',
    'meeting-follow-up',
    'support-triage',
  ])
  for (const name of names) {
    const ranges = baoriRanges(readJson(join(folder, name, 'agents/package.json')) as Manifest)
    assert.ok(ranges.some(([asked]) => asked === 'baori'))
    assert.deepEqual(
      ranges.filter(([, range]) => range !== version),
      [],
      name,
    )
  }
})

void test('AC-9: an installed baori makes a connector that asks for the exact contract baori itself depends on', () => {
  const modules = join(into, 'node_modules')
  if (!existsSync(modules)) symlinkSync(join(repoRoot, 'node_modules'), modules)
  const bin = join(into, 'packages/baori/bin/baori.js')
  for (const args of [['notes'], ['crm', '--scope', 'acme']]) {
    execFileSync(process.execPath, [bin, 'make:connector', ...args], { cwd: scratch })
    const made = readJson(join(scratch, `connector-${args[0] ?? ''}`, 'package.json')) as Manifest
    assert.deepEqual(made.dependencies, { '@baori/contract': version })
    assert.deepEqual(made.devDependencies, { baori: version })
  }
})

void test('AC-4: every packed tarball names each Baori package at the exact version, the signer included', () => {
  const out = mkdtempSync(join(scratch, 'out-'))
  const packed = packStaged({ into, packages: staged, out, version })
  assert.equal(packed.length, staged.length)
  for (const { file, name } of packed) {
    const files = tarballFiles(readFileSync(join(out, file)))
    const manifest = JSON.parse(files.get('package.json')?.body.toString() ?? '') as Manifest
    assert.equal(manifest.name, name)
    for (const [asked, range] of baoriRanges(manifest)) assert.equal(range, version, asked)
    if (name === 'baori') assert.equal(manifest.dependencies?.['@baori/signer'], version)
  }
  const order = packed.map((one) => one.name)
  assert.ok(order.indexOf('@baori/contract') < order.indexOf('baori'))
})

void test('AC-4: a range that is not the exact version, in any field, fails the pack and is named', () => {
  const one = staged.find(({ manifest }) => manifest.name === '@baori/brain')
  assert.ok(one !== undefined)
  const file = join(into, one.dir, 'package.json')
  const kept = readFileSync(file, 'utf8')
  const fields = ['dependencies', 'optionalDependencies', 'peerDependencies'] as const
  try {
    for (const field of fields) {
      const manifest = { ...one.manifest, [field]: { '@baori/signer': '*' } }
      writeFileSync(file, JSON.stringify(manifest))
      const out = mkdtempSync(join(scratch, 'loose-'))
      assert.throws(
        () => packStaged({ into, packages: [one], out, version }),
        new RegExp(
          `@baori/brain@7\\.8\\.9 is not staged for 7\\.8\\.9: ${field} @baori/signer@\\*`,
        ),
      )
    }
  } finally {
    writeFileSync(file, kept)
  }
})

void test('AC-84: the staged copy takes the version that is asked for, whatever version the packages carry today', () => {
  const common = (readJson(join(repoRoot, 'packages/baori/package.json')) as Manifest).version
  assert.notEqual(common, version)
  assert.ok(staged.length > 0)
  for (const { manifest } of staged) {
    assert.equal(manifest.version, version, manifest.name)
    for (const [name, range] of baoriRanges(manifest)) assert.notEqual(range, common, name)
  }
})
