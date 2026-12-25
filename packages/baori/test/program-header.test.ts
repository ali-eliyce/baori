// AC-39: a ready program this machine cannot run is refused from its first bytes, the same on Linux and macOS, before it
// is started. Linux would hand such a file to /bin/sh, which ends with exit 127 and no reason of the system's own.
import assert from 'node:assert/strict'
import { openSync, readSync, closeSync } from 'node:fs'
import { test } from 'node:test'

import { foreignReason } from '../src/cli/program/header.js'

const linux = (arch: string) => ({ platform: 'linux', arch })
const darwin = (arch: string) => ({ platform: 'darwin', arch })

/** A 64-bit ELF header of this machine field, little or big endian. */
const elf = (machine: number, bigEndian = false): Buffer => {
  const bytes = Buffer.alloc(64)
  bytes.write('\u007fELF', 0, 'latin1')
  bytes[4] = 2
  bytes[5] = bigEndian ? 2 : 1
  if (bigEndian) bytes.writeUInt16BE(machine, 18)
  else bytes.writeUInt16LE(machine, 18)
  return bytes
}

/** A thin 64-bit Mach-O header of this cpu type. */
const macho = (cpu: number): Buffer => {
  const bytes = Buffer.alloc(32)
  bytes.writeUInt32LE(0xfe_ed_fa_cf, 0)
  bytes.writeUInt32LE(cpu, 4)
  return bytes
}

/** A universal Mach-O header holding these cpu types. */
const universal = (...cpus: number[]): Buffer => {
  const bytes = Buffer.alloc(8 + cpus.length * 20)
  bytes.writeUInt32BE(0xca_fe_ba_be, 0)
  bytes.writeUInt32BE(cpus.length, 4)
  cpus.forEach((cpu, at) => bytes.writeUInt32BE(cpu, 8 + at * 20))
  return bytes
}

const X64 = { elf: 62, macho: 0x01_00_00_07 }
const ARM64 = { elf: 183, macho: 0x01_00_00_0c }

void test('AC-39: the program of this platform and processor, or a #! script, may start', () => {
  for (const [bytes, machine] of [
    [elf(X64.elf), linux('x64')],
    [elf(ARM64.elf), linux('arm64')],
    [macho(ARM64.macho), darwin('arm64')],
    [macho(X64.macho), darwin('x64')],
    [universal(X64.macho, ARM64.macho), darwin('arm64')],
    [Buffer.from('#!/bin/sh\necho\n'), linux('x64')],
    [Buffer.from('#!/bin/sh\necho\n'), darwin('arm64')],
  ] as const)
    assert.equal(foreignReason(bytes, machine), undefined, JSON.stringify(machine))
})

void test('AC-39: the Node that runs this test is a program this machine may start', () => {
  const head = Buffer.alloc(4096)
  const fd = openSync(process.execPath, 'r')
  const read = readSync(fd, head, 0, head.length, 0)
  closeSync(fd)
  assert.equal(foreignReason(head.subarray(0, read), process), undefined)
})

void test('AC-39: another processor, another system or no program header is refused with the reason', () => {
  for (const [bytes, machine, reason] of [
    [
      elf(ARM64.elf),
      linux('x64'),
      /Linux program for another processor \(ELF machine 183\), and this machine is linux-x64/,
    ],
    [elf(ARM64.elf, true), linux('x64'), /another processor \(ELF machine 183\)/],
    [elf(X64.elf), darwin('x64'), /it is a Linux program, and this machine is darwin-x64/],
    [
      macho(X64.macho),
      darwin('arm64'),
      /macOS program for another processor, and this machine is darwin-arm64/,
    ],
    [universal(X64.macho), darwin('arm64'), /macOS program for another processor/],
    [macho(ARM64.macho), linux('arm64'), /it is a macOS program, and this machine is linux-arm64/],
    [Buffer.from('\u007fELF'), linux('x64'), /does not start as an ELF or Mach-O program/],
    [
      Buffer.from('no header at all'),
      linux('x64'),
      /does not start as an ELF or Mach-O program or a #! script/,
    ],
    [Buffer.alloc(0), darwin('arm64'), /does not start as/],
  ] as const)
    assert.match(foreignReason(bytes, machine) ?? 'it may start', reason)
})
