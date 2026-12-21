import { spawn } from 'node:child_process'
import { constants } from 'node:os'

import { environmentWith } from '../../../config.js'

/** What an external tool said and how it ended. A tool ended by a signal has a code above 128, never 0. */
export interface ToolResult {
  readonly stdout: string
  readonly stderr: string
  readonly code: number
}

/** How a tool is run: its arguments and, when it matters, where and with what extra environment. */
export interface ToolRun {
  readonly args: readonly string[]
  readonly cwd?: string
  readonly input?: string
  readonly env?: Readonly<Record<string, string>>
}

/** How a tool is run to completion: the name and how, giving its output and exit code. */
export type RunTool = (name: string, run: ToolRun) => Promise<ToolResult>

const envOf = (run: ToolRun): NodeJS.ProcessEnv | undefined =>
  run.env === undefined ? undefined : environmentWith(run.env)

/** Where a shell puts the codes of signals: a tool ended by signal n exits with this plus n. */
const signalBase = 128

/** The exit code and the added error line of a tool: its own code, or for a signal the shell's code and its name. */
function endOf(name: string, code: number | null, signal: NodeJS.Signals | null) {
  if (signal === null) return { code: code ?? 1, said: '' }
  return {
    code: signalBase + constants.signals[signal],
    said: `${name} was ended by the signal ${signal}\n`,
  }
}

/**
 * Runs one external tool to completion and gives its output and exit code, or rejects when the tool
 * is not on the PATH. When a signal ended it, stderr ends with a line that names the signal. This is the one place the image build spawns docker or cosign; every other
 * caller goes through a seam built on it.
 */
export function runTool(name: string, run: ToolRun): Promise<ToolResult> {
  const env = envOf(run)
  const child = spawn(name, [...run.args], {
    ...(run.cwd === undefined ? {} : { cwd: run.cwd }),
    ...(env === undefined ? {} : { env }),
  })
  const out: string[] = []
  const err: string[] = []
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => out.push(chunk))
  child.stderr.on('data', (chunk: string) => err.push(chunk))
  if (run.input !== undefined) child.stdin.end(run.input)
  return new Promise((resolve, reject) => {
    child.once('error', (cause) => {
      reject(new Error(`${name} is not on your PATH`, { cause }))
    })
    child.once('close', (code, signal) => {
      const end = endOf(name, code, signal)
      resolve({ stdout: out.join(''), stderr: `${err.join('')}${end.said}`, code: end.code })
    })
  })
}
