import type { Machine } from './installed.js'

/** The ELF machine and the Mach-O cpu type of each processor of the platform table. */
const ELF_MACHINE: Readonly<Record<string, number>> = { x64: 62, arm64: 183 }
const MACHO_CPU: Readonly<Record<string, number>> = { x64: 0x01_00_00_07, arm64: 0x01_00_00_0c }

const ELF = Buffer.from('\u007fELF', 'latin1')
const MACHO_64 = 0xfe_ed_fa_cf
const FAT = 0xca_fe_ba_be

/** The ELF machine field, read in the byte order the file names. */
const elfMachine = (bytes: Buffer): number =>
  bytes[5] === 2 ? bytes.readUInt16BE(18) : bytes.readUInt16LE(18)

/** The cpu types a Mach-O file holds: one for a thin file, every slice of a universal one. */
function machoCpus(bytes: Buffer): number[] | undefined {
  if (bytes.readUInt32LE(0) === MACHO_64) return [bytes.readUInt32LE(4)]
  if (bytes.readUInt32BE(0) !== FAT) return undefined
  const slices = Math.min(bytes.readUInt32BE(4), Math.floor((bytes.length - 8) / 20))
  return Array.from({ length: slices }, (_, at) => bytes.readUInt32BE(8 + at * 20))
}

/** Why this machine cannot run an ELF program, or nothing when it is a Linux program of this processor. */
function elfReason(bytes: Buffer, platform: string, arch: string): string | undefined {
  const here = `this machine is ${platform}-${arch}`
  if (platform !== 'linux') return `it is a Linux program, and ${here}`
  const machine = elfMachine(bytes)
  if (machine === ELF_MACHINE[arch]) return undefined
  return `it is a Linux program for another processor (ELF machine ${String(machine)}), and ${here}`
}

/**
 * Why this machine cannot run a file with these first bytes, or nothing when it can: an ELF program of this processor
 * on Linux, a Mach-O program holding this processor on macOS, or a script with a #! line. Linux would otherwise hand
 * any other file to /bin/sh, which ends with its own exit code and no reason, so the refusal is made here.
 */
export function foreignReason(bytes: Buffer, { platform, arch }: Machine): string | undefined {
  if (bytes.subarray(0, 2).toString('latin1') === '#!') return undefined
  const here = `this machine is ${platform}-${arch}`
  if (bytes.length >= 20 && bytes.subarray(0, 4).equals(ELF))
    return elfReason(bytes, platform, arch)
  const cpus = bytes.length >= 8 ? machoCpus(bytes) : undefined
  if (cpus === undefined)
    return `it does not start as an ELF or Mach-O program or a #! script, so ${here} cannot run it`
  if (platform !== 'darwin') return `it is a macOS program, and ${here}`
  if (cpus.includes(MACHO_CPU[arch] ?? -1)) return undefined
  return `it is a macOS program for another processor, and ${here}`
}
