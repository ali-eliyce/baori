// Reads where a published version came from: npm's attestations of it. npm audit signatures checks their signatures; this
// reads what they say, so a version that another repository, another workflow or a person's machine sent is refused.
import { Buffer } from 'node:buffer'

const REPOSITORY = 'https://github.com/baori-ai/baori'
const WORKFLOW = '.github/workflows/npm-release.yml'
const SLSA = 'https://slsa.dev/provenance/v1'

const statementOf = ({ bundle }) =>
  JSON.parse(Buffer.from(bundle.dsseEnvelope.payload, 'base64').toString('utf8'))

const hexOf = (integrity) => Buffer.from(integrity.replace('sha512-', ''), 'base64').toString('hex')

/** Refuses a version whose attestations (npm's answer, or nothing) do not name this repository's release workflow. */
export const refuseOtherOrigin = ({ name, version, integrity }, answer) => {
  const at = `${name}@${version}`
  const found = answer?.attestations?.find((one) => one.predicateType === SLSA)
  if (found === undefined) {
    throw new Error(
      `broken: ${at} has no provenance on npm, so the release workflow did not send it`,
    )
  }
  const { subject, predicate } = statementOf(found)
  const { repository, path } = predicate.buildDefinition.externalParameters.workflow
  if (repository !== REPOSITORY || path !== WORKFLOW) {
    throw new Error(
      `broken: ${at} came from ${repository} ${path}, not from ${REPOSITORY} ${WORKFLOW}`,
    )
  }
  if (!subject.some(({ digest }) => digest.sha512 === hexOf(integrity))) {
    throw new Error(`broken: the provenance of ${at} is for other bytes than the installed ones`)
  }
}
