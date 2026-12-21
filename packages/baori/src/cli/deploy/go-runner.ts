import type { ToolResult } from '../build/image/run-tool.js'
import { runDeployProgram } from '../program/find.js'

/** How the Go deploy command (runtime/cmd/deploy) is run: its arguments, giving its output. */
export type RunDeploy = (args: readonly string[]) => Promise<ToolResult>

/**
 * The CLI's runner: the ready deploy program of an installed baori, or go run ./cmd/deploy in a clone. Only baori
 * deploy and baori rollback inject it; the baori/deploy library never imports it, so a library caller brings its own.
 */
export const goDeploy: RunDeploy = (args) => runDeployProgram(args)
