import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { goTempEnvironment } from '../../config.js'
import { goMissing, guardStopped, runtimeMissing } from '../../errors/cli.js'
import type { ChildExit } from '../../worker/index.js'
import { runTool, type ToolResult } from '../build/image/run-tool.js'
import { killGroup, onAbort, saidBy } from './child.js'

const guardModule = /^module\s+github\.com\/baori-ai\/baori\/runtime\s*$/m

/** The binary being built and where: a private scratch folder, and a signal that ends the build. */
export interface GuardBuild {
  readonly scratch: string
  readonly signal?: AbortSignal
  readonly runtimeFolder?: string
  /** Go build tags; only a test passes testclock, through the buildGuard seam. */
  readonly tags?: readonly string[]
}

const exitOf = (child: ChildProcess): Promise<ChildExit> =>
  new Promise((resolve) =>
    child.once('exit', (code, signal) => {
      resolve({ code, signal })
    }),
  )

/** Refuses a folder that is not Baori's runtime, so another project's runtime folder is never built. */
function sourceIn(folder: string | undefined): string {
  if (folder === undefined) throw runtimeMissing()
  const file = join(folder, 'go.mod')
  if (existsSync(file) && guardModule.test(readFileSync(file, 'utf8'))) return folder
  throw runtimeMissing()
}

/** Builds the guard of a runtime folder into the scratch folder, with cwd at the runtime folder. */
export async function guardFromSource(
  build: GuardBuild,
  runtime: string | undefined,
): Promise<string> {
  const cwd = sourceIn(runtime)
  const binary = join(build.scratch, 'guard')
  const tags = build.tags === undefined ? [] : ['-tags', build.tags.join(',')]
  const child = spawn('go', ['build', ...tags, '-o', binary, './cmd/guard'], {
    cwd,
    detached: true,
    env: goTempEnvironment(build.scratch),
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  const said: string[] = []
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => said.push(chunk))
  const forget = onAbort(build.signal, () => {
    killGroup(child)
  })
  const absent = new Promise<never>((_, reject) => {
    child.once('error', () => {
      reject(goMissing())
    })
  })
  const exit = await Promise.race([exitOf(child), absent])
  forget()
  if (exit.code !== 0) throw guardStopped(saidBy(said, exit))
  return binary
}

/** Runs the deploy program from a clone's source, in its runtime folder. */
export const deployFromSource = (args: readonly string[], runtime: string): Promise<ToolResult> =>
  runTool('go', { args: ['run', './cmd/deploy', ...args], cwd: runtime })
