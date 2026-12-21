// One baori dev of the clean-machine check, driven from outside as a person does: it waits on what dev prints with a
// deadline, uses the lines exactly as printed, plays one run on fakes and stops dev with Ctrl+C.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { need } from './machine.mjs'

const DEADLINE_MS = 120_000
const LOOK_MS = 250
const BANNER_END = '/api/approvals/<approvalId>'
const KEY = { authorization: 'Bearer DEV_KEY' }

const until = async (look, said) => {
  const end = Date.now() + DEADLINE_MS
  for (;;) {
    const found = await look()
    if (found !== undefined && found !== false) return found
    need(Date.now() < end, `${said()} within ${DEADLINE_MS / 1000} seconds`)
    await sleep(LOOK_MS)
  }
}

const isRunning = (pid) => {
  try {
    globalThis.process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Starts the command dev is run with, in its own group, and waits until its banner is whole. */
export const startDev = async (machine, { app, command }) => {
  const child = spawn('sh', ['-c', `exec ${command}`], {
    cwd: app,
    env: machine.env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let text = ''
  let ended
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => {
      text += chunk
    })
  const exit = new Promise((resolve) => {
    child.once('exit', (code, signal) => {
      ended = { code, signal }
      resolve(ended)
    })
  })
  const kill = () => {
    if (ended === undefined) globalThis.process.kill(-child.pid, 'SIGKILL')
  }
  globalThis.process.once('exit', kill)
  try {
    await until(
      () => {
        need(ended === undefined, `baori dev ended before it served:\n${text}`)
        return text.includes(BANNER_END)
      },
      () => `baori dev did not serve:\n${text}`,
    )
  } catch (error) {
    kill()
    throw error
  }
  return { text: () => text, child, exit, kill }
}

const printed = (text, pattern) => {
  const found = pattern.exec(text)?.[1]
  need(found !== undefined, `baori dev printed no ${pattern}:\n${text}`)
  return found
}

const json = async (address, options = {}) => {
  const answer = await globalThis.fetch(address, { headers: KEY, ...options })
  need(answer.ok, `${address} answered ${answer.status}`)
  return answer.json()
}

/** Opens the View address, starts a run with the printed curl line and reads it back until it has completed. */
export const playRun = async (machine, dev, app) => {
  const view = printed(dev.text(), /View: (\S+)/)
  const page = await globalThis.fetch(view)
  need(page.status === 200, `the View address ${view} answered ${page.status}`)
  const lines = dev.text().split('\n')
  const line = lines[lines.findIndex((one) => one.startsWith('Start a run on fakes')) + 1]
  need(line?.includes('curl'), `baori dev printed no curl line:\n${dev.text()}`)
  const { runId } = JSON.parse((await machine.pass(`${line.trim()} --silent`, app)).trim())
  need(typeof runId === 'string', 'the printed curl line gave no run id')
  const runs = printed(dev.text(), /Run API: (\S+)/)
  let last
  await until(
    async () => {
      last = (await json(`${runs}/${runId}`)).run
      return last.status === 'completed'
    },
    () =>
      `run ${runId} is ${last.status} and did not complete: ${JSON.stringify(last)}\n${dev.text()}`,
  )
  return runId
}

const pidsUnder = async (machine, pid) => {
  if (!existsSync('/proc')) {
    const { said } = await machine.run(`ps -A -o pid=,ppid=`)
    const table = said
      .trim()
      .split('\n')
      .map((line) => line.trim().split(/\s+/).map(Number))
    const under = (one) =>
      table.filter(([, up]) => up === one).flatMap(([own]) => [own, ...under(own)])
    return under(pid)
  }
  const parentOf = (own) => {
    try {
      return Number(/^PPid:\s+(\d+)/m.exec(readFileSync(`/proc/${own}/status`, 'utf8'))?.[1])
    } catch {
      return undefined
    }
  }
  const all = readdirSync('/proc')
    .filter((name) => /^\d+$/.test(name))
    .map(Number)
  const under = (one) =>
    all.filter((own) => parentOf(own) === one).flatMap((own) => [own, ...under(own)])
  return under(pid)
}

/** Sends Ctrl+C as a terminal does, to the whole group, and checks that no process and no scratch folder is left. */
const ctrlC = async (machine, dev) => {
  const under = await pidsUnder(machine, dev.child.pid)
  need(under.length > 0, 'baori dev has no guard and no worker under it')
  globalThis.process.kill(-dev.child.pid, 'SIGINT')
  const { code, signal } = await dev.exit
  await until(
    () => !under.some(isRunning),
    () => `Ctrl+C left a process of ${under.join(', ')}`,
  )
  const left = readdirSync(join(machine.work, 'tmp')).filter((name) =>
    name.startsWith('baori-dev-'),
  )
  need(left.length === 0, `Ctrl+C left the scratch folder ${left.join(', ')}`)
  return signal ?? code
}

/** Stops a baori dev that was started itself: it must exit 0. */
export const stopDev = async (machine, dev) => {
  const end = await ctrlC(machine, dev)
  need(end === 0, `Ctrl+C ended baori dev with ${end}:\n${dev.text()}`)
}

/**
 * Stops a baori dev that npx started. npx puts a shell between, and Debian's shell ends by the Ctrl+C itself, so npx then
 * reports the signal and not the exit code of baori dev.
 */
export const stopNpx = async (machine, dev) => {
  const end = await ctrlC(machine, dev)
  need([0, 130, 'SIGINT'].includes(end), `Ctrl+C ended npx baori dev with ${end}:\n${dev.text()}`)
}
