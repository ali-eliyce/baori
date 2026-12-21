// The registry of the clean-machine check, on 127.0.0.1: it holds the packed tarballs of a release and answers every
// Baori name itself, so a missing one is a 404 here and npm is never asked for it. Every other name comes from npm. It
// also offers a newer signer and a newer contract, which no install of the release may pick.
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { gunzipSync, gzipSync } from 'node:zlib'
import { Buffer } from 'node:buffer'

const NPM = 'https://registry.npmjs.org'
const NEWER = '99.0.0'
const OFFERED_NEWER = ['@baori/signer', '@baori/contract']

/** Whether a name belongs to Baori, so npm is never asked for it. */
export const isBaori = (name) =>
  name === 'baori' || name === 'create-baori' || name.startsWith('@baori/')

/** The integrity npm writes into a lockfile for these bytes. */
export const integrityOf = (bytes) =>
  `sha512-${createHash('sha512').update(bytes).digest('base64')}`

const BLOCK = 512

const field = (text, length) => {
  const bytes = Buffer.alloc(length)
  bytes.write(text)
  return bytes
}

/** One file of a tar archive in the oldest form, which npm reads. */
const tarFile = (path, body) => {
  const octal = (value, length) => `${value.toString(8).padStart(length - 1, '0')}\0`
  const header = Buffer.concat([
    field(path, 100),
    ...[0o644, 0, 0].map((value) => field(octal(value, 8), 8)),
    ...[body.length, 0].map((value) => field(octal(value, 12), 12)),
    Buffer.from('        0'),
    Buffer.alloc(BLOCK - 157),
  ])
  const sum = header.reduce((total, byte) => total + byte, 0)
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
  return Buffer.concat([header, body, Buffer.alloc((BLOCK - (body.length % BLOCK)) % BLOCK)])
}

/** A package of the same name at the newer version, holding only its package.json. */
const newerOf = ({ manifest }) => {
  const own = { name: manifest.name, version: NEWER }
  const file = tarFile('package/package.json', Buffer.from(JSON.stringify(own)))
  return { manifest: own, bytes: gzipSync(Buffer.concat([file, Buffer.alloc(BLOCK * 2)])) }
}

const manifestIn = (bytes) => {
  const tar = gunzipSync(bytes)
  for (let at = 0; at < tar.length;) {
    const path = tar.toString('utf8', at, at + 100).replace(/\0.*$/s, '')
    const size = Number.parseInt(tar.toString('utf8', at + 124, at + 136), 8)
    if (path === 'package/package.json')
      return JSON.parse(tar.toString('utf8', at + BLOCK, at + BLOCK + size))
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK
  }
  throw new Error('a tarball has no package/package.json')
}

const byName = (tarballs) => {
  const held = new Map()
  for (const bytes of tarballs) {
    const one = { manifest: manifestIn(bytes), bytes }
    const newer = OFFERED_NEWER.includes(one.manifest.name) ? [newerOf(one)] : []
    held.set(one.manifest.name, [one, ...newer])
  }
  return held
}

const packument = (address, name, versions) => ({
  name,
  'dist-tags': { latest: versions.at(-1).manifest.version },
  versions: Object.fromEntries(
    versions.map(({ manifest, bytes }) => [
      manifest.version,
      {
        ...manifest,
        dist: {
          tarball: `${address}/${name}/-/${manifest.version}.tgz`,
          integrity: integrityOf(bytes),
        },
      },
    ]),
  ),
})

const fromNpm = async (url, response) => {
  const answer = await globalThis.fetch(`${NPM}${url}`)
  response.writeHead(answer.status, {
    'content-type': answer.headers.get('content-type') ?? 'application/json',
  })
  response.end(Buffer.from(await answer.arrayBuffer()))
}

/** Serves the tarballs. Gives its address, the names it asked npm for and how to stop it. */
export const serveRelease = async (tarballs) => {
  const held = byName(tarballs)
  const asked = []
  const answer = async (request, response, address) => {
    const path = decodeURIComponent(request.url).slice(1)
    const [name, file] = path.split('/-/')
    if (!isBaori(name)) {
      asked.push(name)
      return fromNpm(request.url, response)
    }
    const versions = held.get(name)
    const one = versions?.find(({ manifest }) => file === `${manifest.version}.tgz`)
    if (one !== undefined) return response.end(one.bytes)
    if (versions === undefined || file !== undefined) return response.writeHead(404).end('{}')
    response.setHeader('content-type', 'application/json')
    return response.end(JSON.stringify(packument(address, name, versions)))
  }
  const server = createServer((request, response) => {
    answer(request, response, `http://127.0.0.1:${server.address().port}`).catch((error) => {
      response.writeHead(502).end(error.message)
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    address: `http://127.0.0.1:${server.address().port}`,
    asked,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}
