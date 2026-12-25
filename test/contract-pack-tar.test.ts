// The contract tarballs hold the same uncompressed tar on every machine (INV-7). The compression may differ with the
// machine's zlib, so nothing here compares a .tgz.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'

const { tarball } = (await import(
  new URL('../scripts/contract-pack/tarball.mjs', import.meta.url).href
)) as { tarball: (dir: string) => Uint8Array }

const TAR = 'c23bb3a7c2e5073788d2878fd8563902c52e66984e4ad306e63bb7de6a38f235'

void test('AC-88: a fixed package packs to the same uncompressed tar on every machine', () => {
  const root = mkdtempSync(join(tmpdir(), 'baori-tar-'))
  try {
    mkdirSync(join(root, 'dist/deep'), { recursive: true })
    const files = {
      'package.json': '{"name":"@baori/fixed","version":"1.0.0","files":["dist"]}\n',
      'README.md': '# Fixed\n',
      'dist/b.js': 'export const b = 2\n',
      'dist/a.js': 'export const a = 1\n',
      'dist/deep/long.txt': 'x'.repeat(1025),
      'left-out.txt': 'not shipped\n',
    }
    for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text)
    chmodSync(join(root, 'dist/a.js'), 0o700)
    const tar = gunzipSync(tarball(root))
    assert.equal(createHash('sha256').update(tar).digest('hex'), TAR)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
