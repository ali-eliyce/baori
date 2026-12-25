// Which tarballs a clean-machine check walks. In a release the pack job gives the sha256 of its record as a job output,
// outside the artifact, so the check walks the very files the publish job will send and refuses replaced ones.
import process from 'node:process'

import { readRelease } from '../npm-release/pack.mjs'

/** Refuses tarballs that are not the ones of the given record. Outside a release no record is given and none is asked. */
export const refuseReplaced = (tarballs, record = process.env.BAORI_RELEASE_RECORD) => {
  if (record !== undefined) readRelease(tarballs, record)
}
