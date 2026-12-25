// The owner's one-time set-up of the new npm names (RL-720d): what it says with no flag, what it does with --publish on a
// fake registry, and that nothing but a person starts it. Nothing here reaches npm.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const SCRIPT = 'scripts/npm-release/set-up-names.mjs'
const RIGHT = {
  repository: 'baori-ai/baori',
  file: 'npm-release.yml',
  environment: 'npm-publish',
  permissions: ['createPackage'],
}

interface Io {
  readonly registry: { readonly read: (name: string) => Promise<unknown> }
  readonly write: (folder: string, name: string) => void
  readonly publish: (folder: string) => void
  readonly publishers: (name: string) => readonly object[]
  readonly trust: (name: string) => void
  readonly say: (line: string) => void
}

const { setUpNames, writePlaceholder, refuseUnlessEmpty, trustArgs, publishersIn } = (await import(
  new URL(`../${SCRIPT}`, import.meta.url).href
)) as {
  setUpNames: (asked: { real: boolean; env: Record<string, string> }, io: Io) => Promise<void>
  writePlaceholder: (folder: string, name: string) => void
  refuseUnlessEmpty: (folder: string) => void
  trustArgs: (name: string) => string[]
  publishersIn: (said: string) => object[]
}

const NAMES = [
  ...['contract', 'view', 'tokens', 'runtime-darwin-arm64', 'runtime-darwin-x64'],
  ...['runtime-linux-arm64', 'runtime-linux-x64'],
].map((name) => `@baori/${name}`)

/** A registry that holds these names with these publishers, and what the script did to it. */
function registryWith(held: Readonly<Record<string, readonly object[]>>, over: Partial<Io> = {}) {
  const done: string[] = []
  const said: string[] = []
  const io: Io = {
    registry: { read: (name) => Promise.resolve(name in held ? { name } : undefined) },
    write: writePlaceholder,
    publish: (folder) => {
      const { name, version } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as {
        name: string
        version: string
      }
      assert.deepEqual(readdirSync(folder).sort(), ['README.md', 'package.json'])
      done.push(`publish ${name}@${version}`)
    },
    publishers: (name) => held[name] ?? [],
    trust: (name) => {
      done.push(`trust ${name}`)
    },
    say: (line) => {
      said.push(line)
    },
    ...over,
  }
  return { io, done, said }
}

void test('AC-96: with no flag it changes nothing and says once for each name what it would do', async () => {
  const { io, done, said } = registryWith({ '@baori/view': [] })
  await setUpNames({ real: false, env: {} }, io)
  assert.deepEqual(done, [])
  for (const name of NAMES)
    assert.equal(said.filter((line) => line.startsWith(`${name}:`)).length, 1, name)
  assert.match(said.join('\n'), /@baori\/contract: would publish the empty 0\.0\.1 placeholder/)
  assert.match(said.join('\n'), /@baori\/view: exists, so nothing is published/)
  assert.match(
    said[0] ?? '',
    /baori-ai\/baori, workflow npm-release\.yml, environment npm-publish, publish allowed, stage publish not allowed/,
  )
})

void test('AC-96: for real it publishes only missing names, and never changes a publisher that is there', async () => {
  const other = { ...RIGHT, repository: 'someone/else' }
  const staged = { ...RIGHT, permissions: ['createPackage', 'createStagedPackage'] }
  const { io, done, said } = registryWith({
    '@baori/contract': [],
    '@baori/view': [RIGHT],
    '@baori/tokens': [other],
    '@baori/runtime-linux-x64': [staged],
  })
  await setUpNames({ real: true, env: {} }, io)
  const missing = NAMES.filter((name) => /darwin|linux-arm64/.test(name))
  assert.deepEqual(done, [
    'trust @baori/contract',
    ...missing.flatMap((name) => [`publish ${name}@0.0.1`, `trust ${name}`]),
  ])
  assert.match(said.join('\n'), /@baori\/tokens: exists; HAS A DIFFERENT TRUSTED PUBLISHER/)
  assert.match(said.join('\n'), /@baori\/runtime-linux-x64: exists; HAS A DIFFERENT/)
  assert.match(said.join('\n'), /@baori\/view: exists; trusted publisher is right already/)
})

void test('AC-96: it refuses in CI and refuses a placeholder that is not empty, before any publish', async () => {
  for (const env of [{ CI: 'true' }, { GITHUB_ACTIONS: 'true' }] as Record<string, string>[]) {
    const { io, done } = registryWith({})
    await assert.rejects(setUpNames({ real: true, env }, io), /never runs in CI/)
    assert.deepEqual(done, [])
  }
  const full = registryWith(
    {},
    {
      write: (folder, name) => {
        writePlaceholder(folder, name)
        writeFileSync(join(folder, 'index.js'), '')
      },
    },
  )
  await assert.rejects(setUpNames({ real: true, env: {} }, full.io), /is not empty/)
  assert.deepEqual(full.done, [])
  const folder = mkdtempSync(join(tmpdir(), 'baori-names-'))
  try {
    writePlaceholder(folder, '@baori/contract')
    refuseUnlessEmpty(folder)
    const file = join(folder, 'package.json')
    const own = JSON.parse(readFileSync(file, 'utf8')) as object
    for (const extra of [
      { scripts: {} },
      { bin: 'x' },
      { dependencies: {} },
      { version: '1.0.0' },
    ]) {
      writeFileSync(file, JSON.stringify({ ...own, ...extra }))
      assert.throws(() => {
        refuseUnlessEmpty(folder)
      }, /is not empty/)
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

void test("AC-96: npm's answer is read as it prints it, with one object for each publisher or none", () => {
  const one = JSON.stringify({ id: 'a', type: 'github', ...RIGHT }, null, 2)
  assert.equal(publishersIn(`\n${one}\n\n${one}\n\n`).length, 2)
  assert.deepEqual(publishersIn('\n'), [])
})

void test('AC-104: nothing but a person starts it, with one exact npm, publish only and no token', () => {
  const source = readFileSync(join(root, SCRIPT), 'utf8')
  assert.deepEqual([...new Set(source.match(/npm@[\d.]+/g))], ['npm@11.21.3'])
  assert.ok(trustArgs('@baori/view').includes('--allow-publish'))
  assert.doesNotMatch(source, /allow-stage/)
  assert.doesNotMatch(source, /authToken|npm_token|--otp|npmrc/i)
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
  }).split('\n')
  const callers = files.filter(
    (file) =>
      /^\.github\/workflows\/|(^|\/)package\.json$|^\.githooks\//.test(file) &&
      !file.includes('node_modules/') &&
      readFileSync(join(root, file), 'utf8').includes('set-up-names'),
  )
  assert.deepEqual(callers, [])
})
