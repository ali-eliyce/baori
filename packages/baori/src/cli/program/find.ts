import { ownHome, runtimeOf } from './home.js'
import { installedProgram } from './installed.js'
import { deployFromSource, guardFromSource, type GuardBuild } from './source.js'
import type { ToolResult } from '../build/image/run-tool.js'
import { runTool } from '../build/image/run-tool.js'
import { programCannotStart } from '../../errors/programs/programs.js'

/**
 * The guard a command starts. A clone builds it from its source, and a build that names tags or a runtime folder is
 * always from source. An installed baori gives the ready guard of its runtime package, checked, where npm put it.
 */
export async function findGuard(build: GuardBuild, home: string = ownHome()): Promise<string> {
  const runtime = build.runtimeFolder ?? runtimeOf(home)
  if (runtime !== undefined || build.tags !== undefined) return guardFromSource(build, runtime)
  return installedProgram(home, 'guard')
}

/** Runs the ready deploy program in the person's own folder, so a relative path they gave means what they wrote. */
async function readyDeploy(home: string, args: readonly string[]): Promise<ToolResult> {
  const file = installedProgram(home, 'deploy')
  try {
    return await runTool(file, { args })
  } catch (error) {
    const { cause, message } = error as Error
    throw programCannotStart('deploy', file, cause instanceof Error ? cause.message : message)
  }
}

/** Runs the deploy program with these arguments: from source in a clone, else the checked ready one. */
export async function runDeployProgram(
  args: readonly string[],
  home: string = ownHome(),
): Promise<ToolResult> {
  const runtime = runtimeOf(home)
  return runtime === undefined ? readyDeploy(home, args) : deployFromSource(args, runtime)
}
