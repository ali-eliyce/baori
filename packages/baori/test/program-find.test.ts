// How Baori finds the guard and the deploy program: source in a clone, else the checked ready program of the runtime
// package, else a named error. Small scripts stand in for the two programs.
import assert from 'node:assert/strict'
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'

import { runTool } from '../src/cli/build/image/run-tool.js'
import { startGuardProcess } from '../src/cli/guard-process.js'
import { guardTools } from '../src/cli/doctor/doctor-tools.js'
import { findGuard, runDeployProgram } from '../src/cli/program/find.js'
import { buildsFromSource, ownHome, runtimeOf } from '../src/cli/program/home.js'
import { installedProgram } from '../src/cli/program/installed.js'
import { runScale } from '../src/cli/test/scale-run.js'
import { offeredRuntime } from '../src/deploy/set-up-runner.js'
import type { Program } from '../src/errors/programs/programs.js'
import { BuildError } from '../src/index.js'
import { digestList, here, installed, version, type Installed } from './program/support.js'

const made: string[] = []
after(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})
const install = (...given: Parameters<typeof installed>): Installed => {
  const one = installed(...given)
  made.push(one.project)
  return one
}

const programs: readonly Program[] = ['guard', 'deploy']
const called = { guard: 'guard', deploy: 'deploy program' } as const

/** Runs the work with a PATH whose go, guard and deploy all record that they ran, and gives what they recorded. */
async function withDecoys(work: () => Promise<unknown>): Promise<string[]> {
  const { project } = install()
  const path = process.env.PATH
  for (const name of ['go', 'guard', 'deploy']) {
    writeFileSync(join(project, name), `#!/bin/sh\ntouch "${project}/${name}.ran"\n`)
    chmodSync(join(project, name), 0o755)
  }
  process.env.PATH = `${project}:${String(path)}`
  try {
    await work()
  } finally {
    process.env.PATH = path
  }
  return readdirSync(project).filter((name) => name.endsWith('.ran'))
}

async function refusal(work: () => Promise<unknown>): Promise<BuildError> {
  try {
    await work()
  } catch (error) {
    assert.ok(error instanceof BuildError, String(error))
    return error
  }
  throw new assert.AssertionError({ message: 'it was not refused' })
}

const find = (home: string, program: Program): Promise<unknown> =>
  program === 'guard' ? findGuard({ scratch: home }, home) : runDeployProgram(['--print-pin'], home)

void test('AC-29: the locator finds both programs in an npm and in a pnpm layout, where the package manager put them', () => {
  for (const layout of ['npm', 'pnpm'] as const) {
    const { home, runtime } = install(undefined, layout)
    for (const program of programs)
      assert.equal(installedProgram(home, program), join(runtime, program))
  }
})

const broken: readonly [string, string, (at: Installed) => void][] = [
  [
    'a file cut short',
    'guard-mismatch',
    ({ runtime }) => {
      for (const program of programs) writeFileSync(join(runtime, program), '#!/bin/sh\n')
    },
  ],
  [
    'a program that is gone',
    'guard-mismatch',
    ({ runtime }) => {
      for (const program of programs) rmSync(join(runtime, program))
    },
  ],
  [
    'a missing package',
    'guard-not-installed',
    ({ runtime }) => {
      rmSync(runtime, { recursive: true })
    },
  ],
  [
    'a package of another version',
    'guard-mismatch',
    ({ runtime }) => {
      writeFileSync(join(runtime, 'package.json'), '{"version":"0.1.1"}')
    },
  ],
  [
    'a missing digest list',
    'guard-mismatch',
    ({ home }) => {
      rmSync(join(home, 'runtime-digests.json'))
    },
  ],
  [
    'a digest list that is not JSON',
    'guard-mismatch',
    ({ home }) => {
      writeFileSync(join(home, 'runtime-digests.json'), 'sha256')
    },
  ],
  [
    'a digest list of another version',
    'guard-mismatch',
    ({ home }) => {
      digestList(home, '#!/bin/sh\necho "$0 $@"\n', { version: '0.1.1' })
    },
  ],
  [
    'a digest list without this platform',
    'guard-mismatch',
    ({ home }) => {
      digestList(home, '', { platforms: {} })
    },
  ],
  [
    'a digest list with an empty digest',
    'guard-mismatch',
    ({ home }) => {
      digestList(home, '', { platforms: { [here]: { guard: '', deploy: 7 } } })
    },
  ],
]

for (const [what, code, change] of broken) {
  void test(`AC-34 AC-37 AC-51: ${what} is ${code} for both programs, and nothing is started, built or searched`, async () => {
    const at = install()
    change(at)
    for (const program of programs) {
      let error: BuildError | undefined
      const ran = await withDecoys(async () => {
        error = await refusal(() => find(at.home, program))
      })
      assert.deepEqual(ran, [])
      assert.equal(error?.code, code)
      const said = error.message
      assert.match(said, new RegExp(`^The ${called[program]} `))
      assert.ok(said.includes(`@baori/runtime-${here}`) && said.includes(`baori ${version}`), said)
      assert.doesNotMatch(said, /PATH|\bGo\b|clone|baori dev|attack|tamper/)
      if (code === 'guard-not-installed') assert.match(said, /Run npm install --include=optional,/)
      if (code === 'guard-mismatch') assert.match(said, /was not started\. Delete node_modules/)
    }
  })
}

void test('AC-38 AC-51: another platform is refused before the package is looked for, with the four platforms and WSL', () => {
  const { home, runtime } = install()
  rmSync(runtime, { recursive: true })
  for (const program of programs)
    assert.throws(
      () => installedProgram(home, program, { platform: 'win32', arch: 'x64' }),
      (error: BuildError) => {
        assert.equal(error.code, 'guard-no-platform')
        assert.equal(
          error.message,
          `There is no ${called[program]} for win32-x64. Baori runs on darwin-arm64, darwin-x64, linux-arm64, linux-x64. On Windows, run it inside WSL.`,
        )
        return true
      },
    )
})

void test('AC-39: a matching program the system refuses to run is guard-cannot-start, with its file and the reason', async () => {
  const locked = install()
  for (const program of programs) {
    chmodSync(join(locked.runtime, program), 0o644)
    const error = await refusal(() => find(locked.home, program))
    assert.equal(error.code, 'guard-cannot-start')
    assert.ok(error.message.includes(join(locked.runtime, program)), error.message)
    assert.match(error.message, /EACCES/)
  }
  const foreign = install('\u007fELF of another processor')
  for (const program of programs) {
    const refused = await refusal(() => find(foreign.home, program))
    assert.equal(refused.code, 'guard-cannot-start')
    assert.match(
      refused.message,
      new RegExp(
        `^The ${called[program]} was not started, as .*/${program} cannot run on this machine: it is a Linux program[^.]*, and this machine is ${here}\\. This version of baori carries a program that does not fit this machine, so install another version of baori`,
      ),
    )
  }
  const guard = join(locked.runtime, 'guard')
  assert.throws(() => guardTools(locked.project, guard), /^BuildError: The guard could not start/)
  const scale = { binary: guard, root: locked.project, worker: 'http://w', agent: 'a', file: 'f' }
  for (const binary of [guard, join(locked.project, 'gone')]) {
    const scaled = await refusal(() => runScale({ ...scale, binary }))
    assert.equal(scaled.code, 'guard-cannot-start')
  }
  const started = await refusal(() =>
    startGuardProcess({
      binary: guard,
      port: 0,
      plans: '/p',
      entries: '/e',
      keys: '/k',
      connections: '/c',
      tools: '/t',
      store: '/s',
      storeConfig: '/sc',
      worker: 'http://w',
      onLog: () => undefined,
    }),
  )
  assert.equal(started.code, 'guard-cannot-start')
})

void test('AC-42 AC-43 AC-101: beside a runtime folder that names the module of Baori, an install still uses its ready programs', async () => {
  for (const layout of ['npm', 'pnpm'] as const) {
    const { project, home, runtime } = install(undefined, layout)
    for (const folder of [project, dirname(dirname(home)), join(project, 'node_modules')]) {
      mkdirSync(join(folder, 'runtime/cmd/deploy'), { recursive: true })
      writeFileSync(
        join(folder, 'runtime/go.mod'),
        'module github.com/baori-ai/baori/runtime\n\ngo 1.27.0\n',
      )
      writeFileSync(join(folder, 'runtime/cmd/deploy/main.go'), 'package main\n')
    }
    const ran = await withDecoys(async () => {
      assert.equal(await findGuard({ scratch: project }, home), join(runtime, 'guard'))
      const said = await runDeployProgram(['--print-pin'], home)
      assert.equal(said.stdout, `${join(runtime, 'deploy')} --print-pin\n`)
    })
    assert.deepEqual(ran, [])
  }
})

void test('AC-101: only the real path of <root>/packages/baori outside node_modules is a clone', () => {
  assert.equal(runtimeOf('/work/baori/packages/baori'), '/work/baori/runtime')
  assert.equal(runtimeOf('/work/node_modules/packages/baori'), undefined)
  assert.equal(runtimeOf('/work/packages/other'), undefined)
  assert.equal(runtimeOf('/work/vendor/baori'), undefined)
  const linked = install()
  symlinkSync(ownHome(), join(linked.project, 'baori'))
  assert.equal(runtimeOf(join(linked.project, 'baori')), undefined)
  assert.equal(buildsFromSource(), true)
  assert.equal(buildsFromSource(linked.home), false)
})

void test('AC-45: a build with tags or a runtime folder refuses without that source and never gives the ready guard', async () => {
  const { project, home } = install()
  const asked = [{ tags: ['testclock'] }, { runtimeFolder: project }]
  for (const one of asked) {
    const error = await refusal(() => findGuard({ scratch: project, ...one }, home))
    assert.equal(error.code, 'runtime-missing')
  }
})

void test('AC-50: the ready deploy program runs in the folder of the person, so a relative path is theirs', async () => {
  const { home } = install('#!/bin/sh\npwd\n')
  assert.equal((await runDeployProgram([], home)).stdout.trim(), process.cwd())
})

void test('AC-51: a refused deploy program reaches the person in its own words, not as a pin that gave no answer', async () => {
  const { home, runtime } = install()
  rmSync(runtime, { recursive: true })
  const runner = (args: readonly string[]) => runDeployProgram(args, home)
  const error = await refusal(() => offeredRuntime(runner, [], 'an image'))
  assert.equal(error.code, 'guard-not-installed')
  assert.match(error.message, /^The deploy program is not installed/)
  const gone = (): Promise<never> => Promise.reject(new Error('gone'))
  await assert.rejects(
    offeredRuntime(gone, [], 'an image'),
    /gave no answer to --print-pin \(gone\)/,
  )
})

void test('AC-99: a plugin, which has no runtime package, gets a sentence that fits a plugin', async () => {
  const { project, home } = install()
  const plugin = join(project, 'plugin/runtime/baori')
  mkdirSync(plugin, { recursive: true })
  for (const file of ['package.json', 'runtime-platforms.json'])
    writeFileSync(join(plugin, file), readFileSync(join(home, file)))
  rmSync(join(project, 'node_modules'), { recursive: true })
  const error = await refusal(() => findGuard({ scratch: project }, plugin))
  assert.equal(error.code, 'guard-not-installed')
  assert.match(error.message, /not part of the Baori plugin/)
  assert.doesNotMatch(error.message, /node_modules/)
})

void test('a tool that is not on the PATH keeps the reason of the system as its cause', async () => {
  await assert.rejects(runTool('baori-no-such-tool', { args: [] }), (error: Error) => {
    assert.equal(error.message, 'baori-no-such-tool is not on your PATH')
    assert.match(String(error.cause), /ENOENT/)
    return true
  })
})

void test('FR-17: only the program folder starts go or names a runtime package', () => {
  const source = join(import.meta.dirname, '../src')
  const naming = readdirSync(source, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.startsWith('cli/program/'))
    .filter((file) => /['"]go['"]|@baori\/runtime-/.test(readFileSync(join(source, file), 'utf8')))
  assert.deepEqual(naming, [])
})
