import {
  spawn,
  type ChildProcess,
  type ChildProcessWithoutNullStreams,
  type SpawnOptionsWithoutStdio,
} from 'node:child_process'

import { programCannotStart } from '../../errors/programs/programs.js'
import type { ChildExit } from '../../worker/index.js'

/** Ends a child and its group. A child that never started has no pid, and a kill of 0 would reach this process's own group. */
export function killGroup({ pid }: ChildProcess): void {
  if (pid === undefined) return
  try {
    process.kill(-pid, 'SIGKILL')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
  }
}

/** Runs the work when the signal fires, or now when it already has. */
export function onAbort(signal: AbortSignal | undefined, work: () => void): () => void {
  if (signal?.aborted === true) work()
  signal?.addEventListener('abort', work)
  return () => {
    signal?.removeEventListener('abort', work)
  }
}

const isLog = (line: string): boolean => /^time=\S+ level=/.test(line)

/** A program's last non-log line without the guard's own 'guard: ' prefix, or how it ended. */
export const saidBy = (said: readonly string[], { code, signal }: ChildExit): string =>
  (said.filter((line) => !isLog(line)).at(-1) ?? '').trim().replace(/^guard: /, '') ||
  `it ended with ${signal ?? String(code)}`

/** Starts the guard and names a refusal the system throws at once; other refusals come as the error event. */
export function startingGuard<T>(binary: string, start: () => T): T {
  try {
    return start()
  } catch (error) {
    throw programCannotStart('guard', binary, (error as Error).message)
  }
}

/** Starts the guard with open pipes. */
export const spawnGuard = (
  binary: string,
  args: readonly string[],
  options: SpawnOptionsWithoutStdio,
): ChildProcessWithoutNullStreams =>
  startingGuard(binary, () => spawn(binary, args, { ...options, stdio: 'pipe' }))
