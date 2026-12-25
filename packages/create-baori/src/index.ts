import type { Io, Main } from './types.ts'

export type { Io, Main } from './types.ts'

const command = 'create'

/** What tells baori create that no flag was given here, so it starts with an example instead of refusing. */
const starter = '--starter'

/**
 * npm create baori is a thin door into baori create (I5, FR-26): it runs baori create with exactly the arguments
 * it was given, so there is one writer and both give the same project. With no flag, as a new person types it, baori
 * create makes its first example.
 */
export function createBaori(argv: readonly string[], io: Io, main: Main): Promise<number> {
  const flagged = argv.some((argument) => argument.startsWith('-'))
  return main([command, ...argv, ...(flagged ? [] : [starter])], io)
}

/** Where baori's own CLI entry sits in the installed baori package. The bin imports it from there. */
export function cliEntry(): string {
  return new URL('cli/main.js', import.meta.resolve('baori')).href
}
