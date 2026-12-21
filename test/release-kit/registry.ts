import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after } from 'node:test'

import { git, load, type Io, type Packed } from './kit.js'

const { registryAt } = await load<{
  registryAt: (address: string, wait: () => Promise<void>) => object
}>('scripts/npm-release/registry.mjs')

/** A registry a test fills, and what a release did to it. */
export interface Registry {
  readonly io: Io
  /** The arguments of each publish, in order. */
  readonly calls: string[][]
  readonly put: (name: string, version: string, bytes: Buffer) => void
  readonly held: Map<string, Map<string, Buffer>>
  /** Names the registry holds but does not show yet. */
  readonly hidden: Set<string>
  /** The version of each <name>@<tag>. */
  readonly tags: Map<string, string>
}

/** Serves what the registry holds on 127.0.0.1, as npm answers for a name and for a tarball. */
async function serve(held: Registry['held'], hidden: Set<string>): Promise<string> {
  const server = createServer((request, response) => {
    const path = decodeURIComponent(request.url ?? '/').slice(1)
    const [name = '', version] = path.split('/-/')
    const bytes = version === undefined ? undefined : held.get(name)?.get(version)
    if (bytes !== undefined) return void response.end(bytes)
    const versions = hidden.has(name) ? undefined : held.get(name)
    if (versions === undefined) return void response.writeHead(404).end('{}')
    const tarballOf = (one: string) => ({ dist: { tarball: `${address()}/${name}/-/${one}` } })
    const all = Object.fromEntries([...versions.keys()].map((one) => [one, tarballOf(one)]))
    response.end(JSON.stringify({ name, versions: all }))
  })
  const address = (): string => `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  after(() => server.close())
  return address()
}

/** The git side of a release's io, for one repository. */
const gitOf = (root: string): Pick<Io, 'git' | 'tagCommit' | 'onMain'> => ({
  git: (args) => git(root, args),
  tagCommit: (tag) => {
    try {
      return git(root, ['rev-list', '-n', '1', `refs/tags/${tag}`])
    } catch {
      return ''
    }
  },
  onMain: () => true,
})

/** A registry on 127.0.0.1 that keeps what is put in it, and the io of a release that publishes to it. */
export async function registry(root: string): Promise<Registry> {
  const held = new Map<string, Map<string, Buffer>>()
  const hidden = new Set<string>()
  const tags = new Map<string, string>()
  const address = await serve(held, hidden)
  const put = (name: string, version: string, bytes: Buffer): void => {
    held.set(name, (held.get(name) ?? new Map<string, Buffer>()).set(version, bytes))
  }
  const calls: string[][] = []
  const wait = (): Promise<void> => Promise.resolve()
  const io: Io = {
    ...gitOf(root),
    registry: registryAt(address, wait),
    wait,
    publish: (args) => {
      calls.push(args)
      const bytes = readFileSync(args[1] ?? '')
      const { name, version } = JSON.parse(
        execFileSync('tar', ['-xzOf', args[1] ?? '', 'package/package.json'], { encoding: 'utf8' }),
      ) as { name: string; version: string }
      put(name, version, bytes)
      tags.set(`${name}@${args[args.indexOf('--tag') + 1] ?? ''}`, version)
    },
  }
  return { io, calls, put, held, hidden, tags }
}

/** A registry whose names are all taken by the empty placeholder the owner's set-up publishes. */
export async function placeholders(root: string, packages: readonly Packed[]): Promise<Registry> {
  const made = await registry(root)
  for (const { name } of packages) made.put(name, '0.0.0', Buffer.from('placeholder'))
  return made
}
