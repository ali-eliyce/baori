// The real checks behind the pack job. The pin check needs the installed contract package, so only the pack loads this
// file: the publish job installs nothing.
import { spawnSync } from 'node:child_process'

import { check } from '../deploy-pin/check.mjs'

export const packIo = (root) => ({
  pinProblems: () => check(root),
  lockfileCurrent: () =>
    spawnSync('npm', ['ci', '--dry-run', '--ignore-scripts'], { cwd: root, stdio: 'ignore' })
      .status === 0,
})
