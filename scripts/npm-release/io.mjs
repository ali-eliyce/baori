// The real git, npm and registry calls behind the publish of scripts/npm-release.mjs. The release code takes these as
// one object so the tests can swap in a fake registry. Nothing here reads or writes a token: the registry login is
// the GitHub OIDC trusted publisher, which npm does on its own.
import { execFileSync, spawnSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'

import { NPM_REGISTRY, registryAt } from './registry.mjs'

const git = (root, args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

export const realIo = (root) => ({
  git: (args) => git(root, args).trim(),
  tagCommit: (tag) => {
    try {
      return git(root, ['rev-list', '-n', '1', `refs/tags/${tag}`]).trim()
    } catch {
      return ''
    }
  },
  onMain: () =>
    spawnSync('git', ['merge-base', '--is-ancestor', 'HEAD', 'refs/remotes/origin/main'], {
      cwd: root,
      stdio: 'ignore',
    }).status === 0,
  registry: registryAt(NPM_REGISTRY),
  wait,
  publish: (args) => {
    execFileSync('npm', [...args, '--registry', NPM_REGISTRY], { cwd: root, stdio: 'inherit' })
  },
})
