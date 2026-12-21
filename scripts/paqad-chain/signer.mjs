// What the chain may do with packages/signer (AF-D132 as amended by the F5 ruling): set its version, and tell the
// reviewer which of its files changed since the last release. Any other change to it is refused.
export const SIGNER_NOTE =
  'packages/signer takes the version of the other packages. The chain never changes its code.'

const SIGNER_FOLDER = 'packages/signer/'
const SIGNER_MANIFEST = `${SIGNER_FOLDER}package.json`

/** Refuses any changed file under packages/signer but its package.json, where the version lives. */
export function refuseSignerSource(files) {
  const source = files.filter((file) => file.startsWith(SIGNER_FOLDER) && file !== SIGNER_MANIFEST)
  if (source.length > 0) {
    throw new Error(
      `${source.join(', ')} cannot be changed by the chain: ${SIGNER_NOTE} Change the signer in a pull request of its own.`,
    )
  }
}

const linesOf = (text) => text.split('\n').filter((line) => line !== '')

/** Refuses a chain commit that changes more of packages/signer than the version in its package.json. */
export function refuseSignerChange(call) {
  refuseSignerSource(linesOf(call('git', ['show', '--name-only', '--format=', 'HEAD']).stdout))
  const changed = linesOf(
    call('git', ['show', '--format=', '--unified=0', 'HEAD', '--', SIGNER_MANIFEST]).stdout,
  ).filter((line) => /^[+-](?![+-]{2} )/.test(line))
  const other = changed.filter((line) => !/^[+-]\s*"version": "[^"]*",?$/.test(line))
  if (other.length > 0) {
    throw new Error(
      `the chain changes more than the version in ${SIGNER_MANIFEST} (${other.join(' ').trim()}), so no pull request is opened.`,
    )
  }
}

/** What the reviewer is told about the signer: each file of it that changed since the last v* tag, or that none did. */
export function signerReview(call) {
  const merged = call('git', ['tag', '--list', 'v*', '--merged', 'HEAD~1', '--sort=-v:refname'])
  const [tag] = linesOf(merged.stdout)
  if (tag === undefined)
    return 'Signer: no earlier v* tag was found, so review every file of packages/signer before you merge.'
  const files = linesOf(
    call('git', ['diff', '--name-only', tag, 'HEAD~1', '--', 'packages/signer']).stdout,
  )
  if (files.length === 0) return `Signer: nothing under packages/signer changed since ${tag}.`
  return [
    `Signer: these files changed since ${tag} and are released with this version. Review them before you merge:`,
    ...files.map((file) => `- ${file}`),
  ].join('\n')
}
