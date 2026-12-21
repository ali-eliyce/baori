// Reads an npm registry over HTTP with Node's own fetch: the publish job installs nothing. It never sends a token.
import { Buffer } from 'node:buffer'
import { setTimeout as sleep } from 'node:timers/promises'

export const NPM_REGISTRY = 'https://registry.npmjs.org'

const TRIES = 4
const EVERY_MS = 2_000
const LIMIT_MS = 60_000

const attempt = async (address) => {
  try {
    const answer = await globalThis.fetch(address, {
      headers: { 'cache-control': 'no-cache' },
      signal: globalThis.AbortSignal.timeout(LIMIT_MS),
    })
    if (answer.ok || answer.status === 404) return { answer }
    return { why: `it answered ${answer.status}` }
  } catch (error) {
    return { why: error.message }
  }
}

/** The answer of an address, 404 included. Another status or a lost connection is tried again, a bounded time. */
const ask = async (address, wait) => {
  let why = ''
  for (let tried = 0; tried < TRIES; tried += 1) {
    if (tried > 0) await wait(EVERY_MS)
    const got = await attempt(address)
    if (got.answer !== undefined) return got.answer
    why = got.why
  }
  throw new Error(
    `the registry could not be read at ${address} (${why}): run the release again when the registry answers.`,
  )
}

/**
 * A registry at an address: what it holds of a package, or nothing for an unknown name, npm's attestations of one
 * version, and the bytes of a tarball.
 */
export const registryAt = (address = NPM_REGISTRY, wait = sleep) => {
  const json = async (path) => {
    const answer = await ask(`${address.replace(/\/$/, '')}/${path}`, wait)
    return answer.status === 404 ? undefined : answer.json()
  }
  return {
    read: (name) => json(name.replace('/', '%2f')),
    attestations: (name, version) =>
      json(`-/npm/v1/attestations/${name.replace('/', '%2f')}@${version}`),
    tarball: async (url) => {
      const answer = await ask(url, wait)
      if (!answer.ok) throw new Error(`the registry has no file at ${url}: run the release again.`)
      return Buffer.from(await answer.arrayBuffer())
    },
  }
}
