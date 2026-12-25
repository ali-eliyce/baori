// An installed Baori with its runtime package and no Go: every command that needs the guard or the deploy program
// starts the checked ready one, whatever the project, its settings or the PATH hold.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync } from 'node:crypto'
import {
  appendFileSync,
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
import { pathToFileURL } from 'node:url'

import { isGone, pidsUnder, repo, startDev, stopLeftovers } from './cli-harness.js'
import { recordVersion } from '../packages/baori/src/cli/deploy/release/release-record.js'
import { outsideProject } from './cli-projects.js'
import {
  fakePrograms,
  giveRuntime,
  here,
  realPrograms,
  runIn,
  withDecoys,
} from './release-kit/installed-runtime.js'

const support = join(repo, 'packages/baori/test/ship/release-support.ts')
const { digestOf, releaseOf } = (await import(pathToFileURL(support).href)) as {
  digestOf: (at: number) => string
  releaseOf: (at: number) => object
}

type Outside = ReturnType<typeof outsideProject>

const open: Outside[] = []
afterEach(() => {
  stopLeftovers()
  for (const project of open.splice(0)) project.drop()
})

const outside = (): Outside => {
  const project = outsideProject()
  open.push(project)
  return project
}
const modulesOf = (project: Outside): string => join(project.root, 'node_modules')
const sha256 = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex')
const goWords = /\bGo\b|go is not|clone|Building the guard|runtime folder/

/** Gives the project an MCP connection, so a build and the connections commands ask the guard for its tools. */
function withTracker({ root }: Outside): void {
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(
    join(root, 'config/connections.ts'),
    `import { defineConnections } from 'baori'\n\nexport const connections = defineConnections({\n  tracker: { driver: 'mcp', url: 'https://mcp.tracker.example/mcp', read: ['search'] },\n})\n`,
  )
}

/** A project's own runtime folder that names Baori's module and holds planted programs. */
function plantRuntime({ root }: Outside): void {
  for (const program of ['guard', 'deploy']) {
    mkdirSync(join(root, 'runtime/cmd', program), { recursive: true })
    writeFileSync(join(root, 'runtime/cmd', program, 'main.go'), 'package main\n\nfunc main() {}\n')
  }
  writeFileSync(
    join(root, 'runtime/go.mod'),
    'module github.com/baori-ai/baori/runtime\n\ngo 1.27.0\n',
  )
}

/** The public key a person's presence is checked with, which the first deploy asks for. */
function presenceKey({ root }: Outside): void {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  for (const name of ['cosign.key', 'cosign.pub']) writeFileSync(join(root, name), 'not a key\n')
  writeFileSync(join(root, 'presence.pub'), publicKey.export({ type: 'spki', format: 'pem' }))
}

/** A kept release of the agent image, so a rollback gets as far as the deploy program. */
function keptRelease({ root }: Outside): void {
  mkdirSync(join(root, '.baori/releases'), { recursive: true })
  const record = {
    version: recordVersion,
    target: 'aws',
    environment: 'production',
    live: digestOf(1),
    rollbackTo: digestOf(0),
    releases: [releaseOf(1), releaseOf(0)],
  }
  writeFileSync(join(root, '.baori/releases/aws-production.json'), JSON.stringify(record))
}

const deploy = [
  ...['deploy', '--target', 'server', '--to', 'https://runtime.example.com'],
  ...['--presence-key', 'presence.pub'],
]
const rollback = [
  ...['rollback', '--target', 'aws', '--sign-key', 'cosign.key', '--region', 'eu-west-1'],
  ...['--account', '123456789012'],
]

void test('AC-33: a guard with one changed byte is not started, and dev exits 1', async () => {
  const project = outside()
  const { folder, calls } = fakePrograms()
  const runtime = giveRuntime(modulesOf(project), folder)
  appendFileSync(join(runtime, 'guard'), '#')
  const { env, ran } = withDecoys()
  const dev = startDev({ cwd: project.root, binary: project.bin, env })
  assert.deepEqual(await dev.ended, { code: 1, signal: null })
  const said = dev.lines().join('\n')
  assert.match(said, /The guard in @baori\/runtime-\S+ does not match baori .* was not started/)
  assert.deepEqual(calls(), [])
  assert.equal(ran(), false)
})

void test('AC-35 AC-42 AC-43: no variable, .env entry, setting, PATH or project folder chooses another program', () => {
  const project = outside()
  const { folder, calls } = fakePrograms()
  giveRuntime(modulesOf(project), folder)
  plantRuntime(project)
  const { env, ran } = withDecoys()
  const decoy = join(String(env.PATH).split(':')[0] ?? '', 'guard')
  const named = Object.fromEntries(
    ['BAORI_GUARD', 'BAORI_GUARD_PATH', 'BAORI_BINARY', 'BAORI_RUNTIME', 'BAORI_DEPLOY'].map(
      (name) => [name, decoy],
    ),
  )
  const lines = Object.entries(named).map(([name, value]) => `${name}=${value}\n`)
  writeFileSync(join(project.root, '.env'), lines.join(''))
  writeFileSync(join(project.root, '.gitignore'), '.env\n')
  presenceKey(project)
  keptRelease(project)
  const chosen = { ...env, ...named }
  assert.equal(runIn(project, ['dev'], chosen).status, 1)
  assert.deepEqual(calls(), ['guard serve'])
  for (const command of [deploy, rollback]) assert.equal(runIn(project, command, chosen).status, 1)
  assert.ok(calls().slice(1).length > 1)
  assert.ok(
    calls()
      .slice(1)
      .every((call) => call.startsWith('deploy ')),
  )
  writeFileSync(
    join(project.root, 'baori.config.ts'),
    `import { defineConfig } from 'baori'\n\nexport default defineConfig({ guard: '${decoy}' } as never)\n`,
  )
  runIn(project, ['dev'], chosen)
  assert.equal(ran(), false)
})

void test('AC-46 AC-49: every caller of buildGuard starts the ready guard, with no word of Go or of a build', async () => {
  const project = outside()
  const { folder, calls } = fakePrograms()
  giveRuntime(modulesOf(project), folder)
  mkdirSync(join(project.root, 'scale'))
  writeFileSync(join(project.root, 'scale/solo.json'), '{"word":"a"}')
  const { env, ran } = withDecoys()
  const reaches = (args: readonly string[], call: string): void => {
    const before = calls().length
    const run = runIn(project, args, env)
    const said = `${run.stdout}${run.stderr}`
    assert.ok(calls().slice(before).includes(call), `${args.join(' ')} never asked: ${said}`)
    assert.doesNotMatch(said, goWords, args.join(' '))
  }
  reaches(['dev'], 'guard serve')
  reaches(['test', '--scale'], 'guard scale')
  reaches(['doctor'], 'guard store')
  reaches(['connect', 'tracker'], 'guard store')
  const dist = pathToFileURL(join(modulesOf(project), 'baori/dist/')).href
  const { guardRunners } = (await import(`${dist}cli/test/guard-runners.js`)) as {
    guardRunners: (parts: object) => { runCase: (run: object) => Promise<unknown> }
  }
  const { buildGuard } = (await import(`${dist}api.js`)) as {
    buildGuard: (build: { scratch: string }) => Promise<string>
  }
  const said: string[] = []
  const say = (line: string): number => said.push(line)
  const runners = guardRunners({ root: project.root, buildGuard, say })
  await assert.rejects(runners.runCase({ agent: 'solo', input: {} }), /the fake guard stopped/)
  assert.deepEqual(said, [], 'baori test and baori release say nothing of a build')
  assert.equal(
    await buildGuard({ scratch: project.root }),
    join(modulesOf(project), '@baori', `runtime-${here}`, 'guard'),
    'what the MCP server hands its tools',
  )
  withTracker(project)
  reaches(['build'], 'guard mcp')
  reaches(['connections:record', 'tracker', 'search', '--input', '{}'], 'guard mcp')
  reaches(['connections:accept', 'tracker'], 'guard mcp')
  assert.equal(ran(), false)
})

void test('AC-41: a guard that cannot be used leaves doctor its other lines, and no command names baori dev', () => {
  const project = outside()
  const { folder } = fakePrograms()
  const runtime = giveRuntime(modulesOf(project), folder)
  rmSync(runtime, { recursive: true })
  mkdirSync(join(project.root, 'scale'))
  writeFileSync(join(project.root, 'scale/solo.json'), '{"word":"a"}')
  const { env } = withDecoys()
  assert.equal(runIn(project, ['build'], env).status, 0)
  for (const args of [['doctor'], ['connect', 'tracker'], ['test', '--scale']]) {
    const run = runIn(project, args, env)
    const said = `${run.stdout}${run.stderr}`
    assert.match(said, /The guard is not installed/, args[0])
    assert.doesNotMatch(said, /baori dev|\bGo\b/, args[0])
    if (args[0] === 'doctor') assert.match(run.stdout, /^Store:$/m)
  }
})

void test('AC-51: a deploy program that is missing or changed is named for deploy and rollback, never the PATH', () => {
  const project = outside()
  const { folder, calls } = fakePrograms()
  const runtime = giveRuntime(modulesOf(project), folder)
  presenceKey(project)
  keptRelease(project)
  const { env, ran } = withDecoys()
  const refused = (want: RegExp): void => {
    for (const command of [deploy, rollback]) {
      const run = runIn(project, command, env)
      assert.equal(run.status, 1)
      assert.match(run.stderr, want)
      assert.doesNotMatch(run.stderr, /PATH|\bGo\b/)
    }
  }
  appendFileSync(join(runtime, 'deploy'), '#')
  refused(/The deploy program in @baori\/runtime-\S+ does not match/)
  rmSync(runtime, { recursive: true })
  refused(/The deploy program is not installed/)
  assert.deepEqual(calls(), [])
  assert.equal(ran(), false)
})

void test('AC-47 AC-48 AC-62: with the real programs and a read-only install, dev serves and stops, and doctor and test work', async () => {
  const project = outside()
  const runtime = giveRuntime(modulesOf(project), realPrograms())
  const guard = join(runtime, 'guard')
  const before = sha256(guard)
  const { env, ran } = withDecoys()
  chmodSync(guard, 0o555)
  chmodSync(runtime, 0o555)
  chmodSync(join(modulesOf(project), 'baori'), 0o555)
  try {
    const dev = startDev({ cwd: project.root, binary: project.bin, env, detached: true })
    await dev.serving()
    const under = pidsUnder(dev.child.pid ?? 0)
    assert.ok(under.length > 0)
    dev.child.kill('SIGINT')
    assert.deepEqual(await dev.ended, { code: 0, signal: null })
    assert.ok(under.every(isGone))
    assert.doesNotMatch(dev.lines().join('\n'), goWords)
    const early = startDev({ cwd: project.root, binary: project.bin, env, detached: true })
    await early.waitFor('Agents:')
    early.child.kill('SIGINT')
    assert.deepEqual(await early.ended, { code: 0, signal: null })
    for (const args of [['doctor'], ['test']]) {
      const run = runIn(project, args, env)
      assert.equal(run.status, 0, `${run.stdout}${run.stderr}`)
      assert.doesNotMatch(`${run.stdout}${run.stderr}`, goWords)
    }
    assert.equal(sha256(guard), before)
    assert.equal(ran(), false)
  } finally {
    chmodSync(runtime, 0o755)
    chmodSync(join(modulesOf(project), 'baori'), 0o755)
  }
})

void test('AC-50: with no Go and no credentials the deploy program itself answers first', async () => {
  const project = outside()
  giveRuntime(modulesOf(project), realPrograms())
  presenceKey(project)
  const { env, ran } = withDecoys()
  const run = runIn(project, deploy, env)
  assert.equal(run.status, 1)
  assert.doesNotMatch(run.stderr, /gave no answer|\bGo\b|not on your PATH/)
  const file = join(modulesOf(project), 'baori/dist/cli/deploy/go-runner.js')
  const { goDeploy } = (await import(pathToFileURL(file).href)) as {
    goDeploy: (args: readonly string[]) => Promise<{ stdout: string; code: number }>
  }
  const pin = await goDeploy(['--target', 'server', '--print-pin'])
  assert.match(pin.stdout, /"ok":true.*"pin":"ghcr\.io\//)
  const refused = await goDeploy(['--target', 'aws', '--credentials', 'env:BAORI_NONE'])
  assert.notEqual(refused.code, 0)
  assert.match(refused.stdout, /"ok":false/)
  assert.equal(ran(), false)
})

void test('AC-44: in a clone the guard comes from its source, and a change to the runtime is what runs', async () => {
  const clone = mkdtempSync(join(tmpdir(), 'baori-clone-'))
  try {
    const main = join(clone, 'runtime/cmd/guard/main.go')
    mkdirSync(join(clone, 'runtime/cmd/guard'), { recursive: true })
    writeFileSync(
      join(clone, 'runtime/go.mod'),
      'module github.com/baori-ai/baori/runtime\n\ngo 1.27.0\n',
    )
    const baori = join(clone, 'packages/baori')
    for (const part of ['dist', 'package.json', 'runtime-platforms.json'])
      cpSync(join(repo, 'packages/baori', part), join(baori, part), { recursive: true })
    const file = pathToFileURL(join(baori, 'dist/cli/program/find.js')).href
    const { findGuard } = (await import(file)) as {
      findGuard: (build: { scratch: string }) => Promise<string>
    }
    for (const word of ['first', 'second']) {
      writeFileSync(main, `package main\n\nimport "fmt"\n\nfunc main() { fmt.Print("${word}") }\n`)
      const scratch = mkdtempSync(join(clone, 'scratch-'))
      const binary = await findGuard({ scratch })
      assert.deepEqual(readdirSync(scratch), ['guard'])
      assert.equal(spawnSync(binary, { encoding: 'utf8' }).stdout, word)
    }
  } finally {
    rmSync(clone, { recursive: true, force: true })
  }
})
