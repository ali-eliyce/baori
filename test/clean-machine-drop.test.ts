// The clean-machine check fails when the release lacks a package. The real check runs with --drop on a small release:
// a create that makes a project as the real one does, and a baori that says what the real one says without its guard.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

const scripts = join(import.meta.dirname, '../scripts')
const { tarball } = (await import(join(scripts, 'contract-pack/tarball.mjs'))) as {
  tarball: (dir: string) => Uint8Array
}
const { checkInstalled } = (await import(join(scripts, 'clean-machine/installed.mjs'))) as {
  checkInstalled: (app: string, release: Release) => void
}

interface Release {
  readonly version: string
  readonly packages: readonly { readonly name: string; readonly path: string }[]
}

const version = '0.1.2'
const here = `${process.platform}-${process.arch}`
const PLATFORMS = ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64']
const scratch = mkdtempSync(join(tmpdir(), 'baori-drop-'))
const out = join(scratch, 'release')
after(() => {
  rmSync(scratch, { recursive: true, force: true })
})

const NOT_INSTALLED = `The guard is not installed: baori ${version} needs the package @baori/runtime-${here}.`
const BAORI = `#!/usr/bin/env node
console.error(${JSON.stringify(NOT_INSTALLED)})
process.exit(1)
`
const CREATE = `#!/usr/bin/env node
const { mkdirSync, writeFileSync } = require('node:fs')
const given = process.argv[2]
const folder = (given ?? 'support-triage') + '/agents'
mkdirSync(folder, { recursive: true })
writeFileSync(folder + '/package.json', '{"name":"app","private":true,"dependencies":{"baori":"${version}"}}')
if (given === undefined) console.log('No description was given, so this is an example.')
console.log('Next: cd ' + folder + ', run npm install, then npx baori dev')
`

const pins = (names: readonly string[]): Record<string, string> =>
  Object.fromEntries(names.map((name) => [`@baori/${name}`, version]))

/** Writes the tarballs of the small release with their list, as the pack job does. */
const pack = (): Release => {
  mkdirSync(out)
  const make = (manifest: { name: string; [key: string]: unknown }, bin?: string) => {
    const folder = mkdtempSync(join(scratch, 'package-'))
    if (bin !== undefined) writeFileSync(join(folder, 'bin.cjs'), bin)
    const files = bin === undefined ? [] : ['bin.cjs']
    writeFileSync(join(folder, 'package.json'), JSON.stringify({ version, files, ...manifest }))
    const file = `${manifest.name.replace(/\W/g, '-')}.tgz`
    writeFileSync(join(out, file), tarball(folder))
    return { name: manifest.name, file, path: join(out, file) }
  }
  const packages = [
    make({ name: '@baori/contract' }),
    make({ name: '@baori/signer' }),
    ...PLATFORMS.map((one) => {
      const [os, cpu] = one.split('-')
      return make({ name: `@baori/runtime-${one}`, os: [os], cpu: [cpu] })
    }),
    make(
      {
        name: 'baori',
        bin: { baori: 'bin.cjs' },
        dependencies: pins(['contract', 'signer']),
        optionalDependencies: pins(PLATFORMS.map((one) => `runtime-${one}`)),
      },
      BAORI,
    ),
    make({ name: 'create-baori', bin: { 'create-baori': 'bin.cjs' } }, CREATE),
  ]
  writeFileSync(join(out, 'release.json'), JSON.stringify({ version, packages }))
  return { version, packages }
}

/** The install half of the real check on the small release, less the dropped package. */
const install = (dropped?: string): { code: number | null; said: string; work: string } => {
  const work = join(mkdtempSync(join(scratch, 'run-')), 'walk')
  const drop = dropped === undefined ? [] : ['--drop', dropped]
  const args = [join(scripts, 'clean-machine.mjs'), 'install', '--tarballs', out, '--work', work]
  const ran = spawnSync(process.execPath, [...args, ...drop], { encoding: 'utf8' })
  return { code: ran.status, said: ran.stderr, work }
}

let release: Release
before(() => {
  release = pack()
})

void test('AC-70: with the runtime package dropped the check fails with the not-installed message of the CLI', () => {
  const { code, said, work } = install(`@baori/runtime-${here}`)
  assert.equal(code, 1)
  assert.match(
    said,
    /install failed: the runtime package is missing, and npx baori dev ended with 1/,
  )
  assert.ok(said.includes(NOT_INSTALLED), said)
  assert.throws(
    () => {
      checkInstalled(join(work, 'my-app/agents'), release)
    },
    new RegExp(`@baori/runtime-${here} is locked at undefined|has no @baori/runtime-${here}`),
  )
})

void test('AC-69 AC-70: with a needed package dropped the check fails with the name npm could not find', () => {
  const { code, said } = install('@baori/contract')
  assert.equal(code, 1)
  assert.match(said, /install failed: npm install exited 1[\s\S]*E404[\s\S]*@baori(\/|%2f)contract/)
})

void test('AC-70: with nothing dropped the same check gets past both, and a changed install is refused by name', () => {
  const { code, said, work } = install()
  assert.equal(code, 1, 'the small baori ships no examples, so the check stops there')
  assert.doesNotMatch(said, /is missing|E404|lockfile/)
  assert.match(said, /examples/)
  const app = join(work, 'my-app/agents')
  checkInstalled(app, release)
  const lock = join(app, 'package-lock.json')
  const text = readFileSync(lock, 'utf8')
  const change = (from: RegExp | string, to: string, want: RegExp): void => {
    writeFileSync(lock, text.replace(from, to))
    assert.throws(() => {
      checkInstalled(app, release)
    }, want)
  }
  change(
    /("node_modules\/@baori\/signer": \{\s+"version": ")0\.1\.2/,
    '$199.0.0',
    /@baori\/signer is locked at 99\.0\.0/,
  )
  change(
    /("node_modules\/@baori\/signer": \{[^}]*"integrity": ")[^"]+/,
    '$1sha512-other',
    /@baori\/signer is not the staged tarball/,
  )
  writeFileSync(lock, text)
  mkdirSync(join(app, 'node_modules/@baori/runtime-plan9-x64'))
  assert.throws(() => {
    checkInstalled(app, release)
  }, /runtime-plan9-x64.*not only runtime-/)
})
