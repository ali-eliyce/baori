import { realpathSync } from 'node:fs'
import { basename, dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The real path of the baori package that is running, with every link followed. */
export const ownHome = (): string =>
  realpathSync(fileURLToPath(new URL('../../../', import.meta.url)))

const inModules = (home: string): boolean => home.split(sep).includes('node_modules')

/**
 * The runtime folder of the clone a baori runs from, or nothing for an installed one. Only the real path decides:
 * <root>/packages/baori with no node_modules above it. A go.mod in a project is never proof.
 */
export function runtimeOf(home: string): string | undefined {
  const packages = dirname(home)
  if (inModules(home) || basename(home) !== 'baori' || basename(packages) !== 'packages')
    return undefined
  return join(dirname(packages), 'runtime')
}

/** Whether baori runs from a built plugin, which carries no guard: neither a clone nor inside node_modules. */
export const inPlugin = (home: string): boolean => runtimeOf(home) === undefined && !inModules(home)

/** Whether this baori builds the programs from source, so a command can say that the first build takes a while. */
export const buildsFromSource = (home: string = ownHome()): boolean => runtimeOf(home) !== undefined
