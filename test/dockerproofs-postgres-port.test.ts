// The Docker proofs beside another Postgres: BAORI_POSTGRES_PUBLISH moves the published port in docker/compose.yaml, and
// scripts/dockerproofs.mjs gives the proofs a URL with that same port.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const root = join(import.meta.dirname, '..')
const { postgresUrl } = (await import(
  new URL('../scripts/dockerproofs/postgres.mjs', import.meta.url).href
)) as {
  postgresUrl: (published: string | undefined) => string
}
const urlAt = (port: string): string =>
  `postgres://baori:baori@127.0.0.1:${port}/baori?sslmode=disable`
const UNUSABLE = ['0', '127.0.0.1:0', '65536', 'abc', '0.0.0.0', '55432:5432', '10.0.0.1:55432']

void test('the proofs dial the host port that BAORI_POSTGRES_PUBLISH gives, and 5432 without it', () => {
  for (const unset of [undefined, '']) assert.equal(postgresUrl(unset), urlAt('5432'))
  for (const published of ['55432', '127.0.0.1:55432'])
    assert.equal(postgresUrl(published), urlAt('55432'))
  assert.equal(postgresUrl('65535'), urlAt('65535'))
})

void test('a value that names no fixed host port is refused with what to set', () => {
  for (const published of UNUSABLE)
    assert.throws(() => postgresUrl(published), /need a fixed host port there: set a port from 1/)
})

void test('the script takes the URL from there and stops on an unusable value before it starts anything', () => {
  const script = join(root, 'scripts/dockerproofs.mjs')
  assert.match(readFileSync(script, 'utf8'), /BAORI_STORE_POSTGRES_URL: postgresUrlOrStop\(\),/)
  assert.match(
    readFileSync(join(root, 'docker/compose.yaml'), 'utf8'),
    /'\$\{BAORI_POSTGRES_PUBLISH:-5432\}:5432'/,
  )
  const run = (published: string) =>
    spawnSync(process.execPath, [script, '--print-env'], {
      encoding: 'utf8',
      env: { ...process.env, BAORI_POSTGRES_PUBLISH: published },
    })
  const refused = run('127.0.0.1:0')
  assert.deepEqual([refused.status, refused.stdout], [1, ''])
  assert.match(
    refused.stderr,
    /^The Docker proofs could not start: BAORI_POSTGRES_PUBLISH is "127\.0\.0\.1:0", [^\n]*\n$/,
  )
  const taken = run('55432')
  assert.equal(taken.status, 0, taken.stderr)
  assert.ok((JSON.parse(taken.stdout) as string[]).includes('BAORI_STORE_POSTGRES_URL'))
})
