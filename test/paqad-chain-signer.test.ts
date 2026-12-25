// What the chain does with packages/signer: it sets the version, names changed signer code to the reviewer, refuses to
// carry signer code itself and never merges. Runs real git in temp repositories; gh and the push are faked.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'

interface Reply {
  status: number
  stdout: string
  stderr: string
}
type Exec = (command: string, args: string[]) => Reply

const repoRoot = join(import.meta.dirname, '..')
const { openPullRequest } = (await import(
  pathToFileURL(join(repoRoot, 'scripts/paqad-chain/pull-request.mjs')).href
)) as { openPullRequest: (args: Record<string, unknown>) => { outcome: string } }

const made: string[] = []
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

const manifest = 'packages/signer/package.json'
const source = 'packages/signer/src/index.ts'
const manifestText = (version: string, more: Record<string, unknown> = {}): string =>
  `${JSON.stringify({ name: '@baori/signer', version, ...more }, null, 2)}\n`

const write = (root: string, path: string, text: string): void => {
  mkdirSync(join(root, path, '..'), { recursive: true })
  writeFileSync(join(root, path), text)
}
const git = (root: string, args: string[]): string =>
  execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    encoding: 'utf8',
  }).trim()
const commit = (root: string): void => {
  git(root, ['add', '.'])
  git(root, ['commit', '-q', '-m', 'work'])
}

/** A repository whose signer was released with v1.0.0, unless no tag is wanted. */
const repository = (options: { tagged: boolean } = { tagged: true }): string => {
  const root = mkdtempSync(join(tmpdir(), 'baori-chain-signer-'))
  made.push(root)
  git(root, ['init', '-q', '-b', 'main'])
  write(root, manifest, manifestText('1.0.0'))
  write(root, source, 'export const one = 1\n')
  commit(root)
  if (options.tagged) git(root, ['tag', 'v1.0.0'])
  git(root, ['commit', '-q', '--allow-empty', '-m', 'later'])
  return root
}

/** Real git in the repository, except for what reaches a remote; gh answers with no pull request. */
const runner = (root: string) => {
  const calls: string[][] = []
  const exec: Exec = (command, args) => {
    calls.push([command, ...args])
    if (command === 'gh')
      return { status: 0, stdout: args[1] === 'list' ? '[]' : 'url', stderr: '' }
    if (args[0] === 'push' || args[0] === 'ls-remote') return { status: 0, stdout: '', stderr: '' }
    const done = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' })
    return { status: done.status ?? 1, stdout: done.stdout, stderr: done.stderr }
  }
  return { exec, calls }
}

/** Opens the pull request for the given files and gives its text. */
const bodyOf = (root: string, files: string[]): string => {
  const { exec, calls } = runner(root)
  openPullRequest({ version: '1.136.0', next: '1.0.1', note: 'Includes Paqad', files, exec })
  const create = calls.find((call) => call[1] === 'pr' && call[2] === 'create') ?? []
  return create[create.indexOf('--body') + 1] ?? ''
}

void test('AC-80: the pull request names every signer file that changed since the last v* tag', () => {
  const root = repository()
  write(root, source, 'export const one = 2\n')
  write(root, 'packages/signer/src/added.ts', 'export const two = 2\n')
  commit(root)
  git(root, ['tag', 'contract-v1.0.0-rc.9'])
  write(root, manifest, manifestText('1.0.1'))
  const body = bodyOf(root, [manifest])
  assert.match(body, /^Includes Paqad\n\nSigner: these files changed since v1\.0\.0 /)
  assert.match(body, /\n- packages\/signer\/src\/added\.ts\n- packages\/signer\/src\/index\.ts$/)
  assert.doesNotMatch(body, /package\.json/)
})

void test('AC-80: with no signer change the pull request says so, and with no tag it asks for a full review', () => {
  const unchanged = repository()
  write(unchanged, manifest, manifestText('1.0.1'))
  assert.match(
    bodyOf(unchanged, [manifest]),
    /Signer: nothing under packages\/signer changed since v1\.0\.0\.$/,
  )
  const untagged = repository({ tagged: false })
  write(untagged, manifest, manifestText('1.0.1'))
  assert.match(bodyOf(untagged, [manifest]), /no earlier v\* tag was found, so review every file/)
})

void test('AC-79: a chain change to signer code, or to more than its version, opens no pull request', () => {
  const cases: [string, string, string, RegExp][] = [
    ['source', source, 'export const one = 3\n', /src\/index\.ts cannot be changed by the chain/],
    [
      'dependency',
      manifest,
      manifestText('1.0.1', { dependencies: { other: '1.0.0' } }),
      /more than the version in packages\/signer\/package\.json/,
    ],
  ]
  for (const [name, path, text, message] of cases) {
    const root = repository()
    write(root, path, text)
    const { exec, calls } = runner(root)
    const files = [path]
    assert.throws(
      () => openPullRequest({ version: '1.136.0', next: '1.0.1', note: 'n', files, exec }),
      message,
      name,
    )
    assert.ok(!calls.some((call) => call[1] === 'push' || call[2] === 'create'), name)
  }
})

void test('AC-81: nothing in the chain merges a pull request, and its ruling says when to reopen F5', () => {
  const scripts = readdirSync(join(repoRoot, 'scripts/paqad-chain')).map(
    (file) => `scripts/paqad-chain/${file}`,
  )
  assert.ok(scripts.length >= 4)
  for (const file of [...scripts, '.github/workflows/paqad-chain.yml']) {
    const text = readFileSync(join(repoRoot, file), 'utf8')
    assert.doesNotMatch(text, /'merge'|pr merge|--auto\b|enablePullRequestAutoMerge/u, file)
  }
  const chain = readFileSync(join(repoRoot, 'scripts/paqad-chain/chain.mjs'), 'utf8')
  assert.match(chain, /reopen F5 if either of the two is ever removed/)
})
