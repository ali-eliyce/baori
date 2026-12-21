import type { ChildProcess } from 'node:child_process'

import { guardStopped } from '../errors/cli.js'
import { programCannotStart } from '../errors/programs/programs.js'
import type { ChildExit } from '../worker/index.js'
import type { GuardFiles } from './build/plans-folder.js'
import { splitLines } from '../worker/line-splitter.js'
import { guardArgs } from './dev/guard-args.js'
import { liveSpawn, type LiveStart } from './dev/live.js'
import { killGroup, onAbort, saidBy, spawnGuard } from './program/child.js'
import { findGuard } from './program/find.js'
import type { GuardBuild } from './program/source.js'

export type { GuardBuild } from './program/source.js'

const killAfterMs = 5_000

/** A running guard. */
export interface GuardProcess {
  readonly url: string
  readonly exited: Promise<ChildExit>
  readonly stop: () => Promise<void>
}

/** How to start one, on a port of 127.0.0.1 and in fakes mode only. */
export interface GuardStart extends GuardFiles {
  readonly binary: string
  readonly port: number
  readonly plans: string
  readonly worker: string
  readonly view?: string
  readonly samples?: string
  readonly onLog: (line: string) => void
  readonly signal?: AbortSignal
  readonly live?: LiveStart
}

const exitOf = (child: ChildProcess): Promise<ChildExit> =>
  new Promise((resolve) =>
    child.once('exit', (code, signal) => {
      resolve({ code, signal })
    }),
  )

/** The guard's binary: built into the scratch folder in a clone, the checked ready one in an install. */
export const buildGuard = (build: GuardBuild): Promise<string> => findGuard(build)

/** The address the guard says it serves on, read from one line of its log. */
export const addressIn = (line: string): string | undefined => /addr=(\S+)/.exec(line)?.[1]

function logOf(guard: ChildProcess, onLine: (line: string) => void): void {
  for (const stream of [guard.stdout, guard.stderr]) {
    const lines = splitLines(onLine)
    stream?.setEncoding('utf8')
    stream?.on('data', lines.push)
    stream?.once('end', lines.end)
  }
}

function stopping(guard: ChildProcess, exited: Promise<ChildExit>): () => Promise<void> {
  let stopped: Promise<void> | undefined
  const stop = async (): Promise<void> => {
    const kill = setTimeout(() => {
      killGroup(guard)
    }, killAfterMs)
    if (guard.exitCode === null && guard.signalCode === null) guard.kill('SIGTERM')
    await exited
    clearTimeout(kill)
  }
  return () => (stopped ??= stop())
}

/**
 * Spawns the binary itself, in its own group, so a terminal's Ctrl+C cannot reach it before the
 * worker has stopped. An exit hook kills it for as long as it runs. It never passes --allow-remote. The open stdin
 * pipe and --parent-pid end the guard with this process, SIGKILL included.
 */
export async function startGuardProcess(start: GuardStart): Promise<GuardProcess> {
  const live = liveSpawn(start.live)
  const args = [...guardArgs(start, live.flags), '--parent-pid', String(process.pid)]
  const options = { detached: true, ...live.options }
  const guard = spawnGuard(start.binary, args, options)
  const exited = exitOf(guard)
  const stop = stopping(guard, exited)
  const kill = (): void => {
    killGroup(guard)
  }
  process.once('exit', kill)
  void exited.then(() => process.off('exit', kill))
  return new Promise((resolve, reject) => {
    const said: string[] = []
    logOf(guard, (line) => {
      said.push(line)
      start.onLog(line)
      const address = addressIn(line)
      if (address === undefined) return
      resolve({ url: `http://${address}`, exited, stop })
    })
    guard.once('error', (error) => {
      reject(programCannotStart('guard', start.binary, error.message))
    })
    onAbort(start.signal, () => {
      void stop().then(() => {
        reject(guardStopped('it was asked to stop'))
      })
    })
    void exited.then((exit) => {
      reject(guardStopped(saidBy(said, exit)))
    })
  })
}
