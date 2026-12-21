/** The codes of a guard or deploy program that is not built or not started. Both programs share the guard-* ones. */
export const programCodes = [
  'go-missing',
  'runtime-missing',
  'guard-stopped',
  'guard-not-installed',
  'guard-mismatch',
  'guard-no-platform',
  'guard-cannot-start',
] as const
