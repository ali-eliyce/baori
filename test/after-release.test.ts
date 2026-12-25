// The after-release check on recorded answers: the bounded wait for npm, and where a published version came from.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'

const load = async (file: string): Promise<unknown> =>
  import(new URL(`../scripts/${file}`, import.meta.url).href)

type Held = { versions: Record<string, object>; 'dist-tags': { latest: string } } | undefined

const { waitForRelease } = (await load('after-release.mjs')) as {
  waitForRelease: (
    asked: { names: readonly string[]; version: string },
    io: {
      registry: { read: (name: string) => Promise<Held> }
      wait: (ms: number) => Promise<void>
    },
  ) => Promise<void>
}
const { refuseOtherOrigin } = (await load('clean-machine/provenance.mjs')) as {
  refuseOtherOrigin: (
    one: { name: string; version: string; integrity: string },
    answer: unknown,
  ) => void
}

const heldAt = (version: string, latest = version): Held => ({
  versions: { [version]: {} },
  'dist-tags': { latest },
})

/** Waits for baori 0.1.2 on a registry that gives these answers in turn, the last one for ever. */
const waited = async (answers: readonly Held[]): Promise<number> => {
  let looks = 0
  let waits = 0
  await waitForRelease(
    { names: ['baori'], version: '0.1.2' },
    {
      registry: { read: () => Promise.resolve(answers[Math.min(looks++, answers.length - 1)]) },
      wait: () => {
        waits += 1
        return Promise.resolve()
      },
    },
  )
  return waits
}

void test('AC-77: it waits a bounded time for npm and tells "not on npm yet" from "broken"', async () => {
  assert.equal(await waited([undefined, heldAt('0.1.1'), heldAt('0.1.2')]), 2)
  await assert.rejects(waited([undefined]), /^Error: not on npm yet: baori@0\.1\.2/)
  await assert.rejects(
    waited([heldAt('0.1.2', '0.1.1')]),
    /^Error: broken: latest of baori is 0\.1\.1/,
  )
})

const BYTES = Buffer.from('the installed bytes')
const one = {
  name: '@baori/contract',
  version: '0.1.2',
  integrity: `sha512-${createHash('sha512').update(BYTES).digest('base64')}`,
}

/** An answer of npm's attestations address, in the form npm gives it. */
const attested = (over: { repository?: string; path?: string; bytes?: Buffer } = {}) => {
  const statement = {
    subject: [
      {
        name: 'pkg:npm/%40baori/contract@0.1.2',
        digest: {
          sha512: createHash('sha512')
            .update(over.bytes ?? BYTES)
            .digest('hex'),
        },
      },
    ],
    predicate: {
      buildDefinition: {
        externalParameters: {
          workflow: {
            ref: 'refs/tags/v0.1.2',
            repository: over.repository ?? 'https://github.com/baori-ai/baori',
            path: over.path ?? '.github/workflows/npm-release.yml',
          },
        },
      },
    },
  }
  const payload = Buffer.from(JSON.stringify(statement)).toString('base64')
  return {
    attestations: [
      { predicateType: 'https://github.com/npm/attestation/tree/main/specs/publish/v0.1' },
      {
        predicateType: 'https://slsa.dev/provenance/v1',
        bundle: { dsseEnvelope: { payload } },
      },
    ],
  }
}

void test('AC-78: a version counts only with provenance of this repository, its release workflow and these bytes', () => {
  refuseOtherOrigin(one, attested())
  const wrong: [unknown, RegExp][] = [
    [undefined, /has no provenance on npm/],
    [{ attestations: [] }, /has no provenance on npm/],
    [attested({ repository: 'https://github.com/someone/baori' }), /came from .*someone\/baori/],
    [attested({ path: '.github/workflows/other.yml' }), /came from .*other\.yml/],
    [attested({ bytes: Buffer.from('other') }), /for other bytes/],
  ]
  for (const [answer, why] of wrong) {
    assert.throws(() => {
      refuseOtherOrigin(one, answer)
    }, why)
  }
})
