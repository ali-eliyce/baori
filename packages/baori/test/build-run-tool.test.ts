import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync } from 'node:fs'
import { constants, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { runTool } from '../src/cli/build/image/run-tool.js'

void test('runs a command and gives its stdout and a zero code', async () => {
  const got = await runTool('node', { args: ['-e', 'process.stdout.write("hi")'] })
  assert.equal(got.code, 0)
  assert.equal(got.stdout, 'hi')
})

void test('a failing command gives its code and stderr', async () => {
  const got = await runTool('node', {
    args: ['-e', 'process.stderr.write("boom");process.exit(3)'],
  })
  assert.equal(got.code, 3)
  assert.match(got.stderr, /boom/)
})

void test('a tool not on the PATH rejects naming it', async () => {
  await assert.rejects(() => runTool('baori-no-such-binary-xyz', { args: [] }), /not on your PATH/)
})

void test('extra environment reaches the tool', async () => {
  const got = await runTool('node', {
    args: ['-e', 'process.stdout.write(process.env.BAORI_T || "")'],
    env: { BAORI_T: 'bar' },
  })
  assert.equal(got.stdout, 'bar')
})

void test('the tool runs in the given folder', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'baori-run-')))
  const got = await runTool('node', {
    args: ['-e', 'process.stdout.write(process.cwd())'],
    cwd: dir,
  })
  assert.equal(got.stdout, dir)
})

void test('input is written to the tool stdin', async () => {
  const got = await runTool('node', {
    args: [
      '-e',
      'let d="";process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>process.stdout.write(d))',
    ],
    input: 'xyz',
  })
  assert.equal(got.stdout, 'xyz')
})

for (const signal of ['SIGKILL', 'SIGTERM'] as const) {
  void test(`AC-52: a tool ended by ${signal} gives a code that is not 0 and names the signal`, async () => {
    const got = await runTool('node', {
      args: [
        '-e',
        `process.stderr.write("half ");process.kill(process.pid, "${signal}");setInterval(() => 0, 1000)`,
      ],
    })
    assert.equal(got.code, 128 + constants.signals[signal])
    assert.match(got.stderr, new RegExp(`^half node was ended by the signal ${signal}\\n$`))
    assert.deepEqual(Object.keys(got).sort(), ['code', 'stderr', 'stdout'])
  })
}

void test('AC-52: a real exit code passes through unchanged, with nothing added to stderr', async () => {
  for (const code of [0, 1, 7, 137]) {
    const got = await runTool('node', { args: ['-e', `process.exit(${String(code)})`] })
    assert.deepEqual(got, { stdout: '', stderr: '', code })
  }
})
