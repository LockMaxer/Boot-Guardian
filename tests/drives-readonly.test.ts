import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  FORBIDDEN_DRIVE_COMMANDS,
  LINUX_READONLY_COMMANDS,
  MACOS_READONLY_COMMANDS,
  WINDOWS_READONLY_COMMANDS
} from '../src/main/drives/types'

/**
 * The drive scanners are the one part of BootGuardian that touches storage, so
 * their read-only contract is asserted rather than assumed. Three independent
 * checks run here:
 *
 *  1. The declared allowlists contain only query commands.
 *  2. The binaries a collector actually spawns are drawn from those allowlists.
 *  3. No collector source contains a destructive storage operation, with
 *     comments stripped so prose like "never mounts a device" cannot trip it.
 */

const DRIVES_DIR = path.join(__dirname, '..', 'src', 'main', 'drives')

const COLLECTOR_SOURCES = ['linux.ts', 'windows.ts', 'macos.ts', 'index.ts', 'sysfs.ts']

function sourceOf(file: string): string {
  try {
    return readFileSync(path.join(DRIVES_DIR, file), 'utf8')
  } catch {
    return ''
  }
}

/** Removes block and line comments so only executable code is scanned. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

/** The first string argument of every `runCapture(...)` call in a file. */
function spawnedBinaries(source: string): string[] {
  const pattern = /runCapture\(\s*(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/g
  const out: string[] = []
  let match: RegExpExecArray | null
  while ((match = pattern.exec(source)) !== null) out.push(match[2] ?? '')
  return out
}

/** Words that only ever appear in a destructive storage operation. */
const DESTRUCTIVE_VERBS = [
  'mkfs', 'mkswap', 'wipefs', 'sfdisk', 'fdisk', 'parted', 'diskpart',
  'format-volume', 'clear-disk', 'initialize-disk', 'new-partition',
  'remove-partition', 'resize-partition', 'set-partition', 'set-disk',
  'update-disk', 'repair-volume', 'repartition', 'swapon', 'swapoff',
  'mount-volume', 'dismount-volume', 'erasedisk'
]

/**
 * Phrases, matched case-insensitively as substrings, that only ever appear in a
 * destructive operation. These are the two-word forms (`apfs delete`) and the
 * PowerShell camelCase cmdlets, which a single-word list cannot express.
 */
const DESTRUCTIVE_PHRASES = [
  'apfs delete',
  'apfs create',
  'apfsdelete',
  'apfscreate',
  'erasevolume',
  'formatvolume',
  'initializevolume',
  'resizevolume'
]

describe('read-only command allowlists', () => {
  it('declares only query commands for Linux', () => {
    expect([...LINUX_READONLY_COMMANDS].sort()).toEqual(['blkid', 'df', 'findmnt', 'lsblk', 'udevadm'])
  })

  it('declares only query cmdlets for Windows', () => {
    for (const command of WINDOWS_READONLY_COMMANDS) {
      expect(command.startsWith('Get-')).toBe(true)
    }
  })

  it('declares only query commands for macOS', () => {
    expect([...MACOS_READONLY_COMMANDS].sort()).toEqual(['df', 'diskutil', 'system_profiler'])
  })

  it('forbids every destructive verb in the shared blocklist', () => {
    for (const verb of DESTRUCTIVE_VERBS) {
      const blocked = FORBIDDEN_DRIVE_COMMANDS.some((pattern) => pattern.test(verb))
      expect(blocked, `expected "${verb}" to be blocked`).toBe(true)
    }
  })

  it('forbids every destructive phrase in the shared blocklist', () => {
    for (const phrase of DESTRUCTIVE_PHRASES) {
      const blocked = FORBIDDEN_DRIVE_COMMANDS.some((pattern) => pattern.test(phrase))
      expect(blocked, `expected "${phrase}" to be blocked`).toBe(true)
    }
  })
})

describe('FORBIDDEN_DRIVE_COMMANDS', () => {
  it('blocks shell redirection into a device', () => {
    expect(FORBIDDEN_DRIVE_COMMANDS.some((pattern) => pattern.test('echo x > /dev/sda'))).toBe(true)
  })

  it('blocks destructive diskutil subcommands', () => {
    for (const script of [
      'diskutil eraseDisk FAT2 NAME /dev/disk2',
      'diskutil partitionDisk /dev/disk2',
      'diskutil unmount /dev/disk2s1'
    ]) {
      expect(FORBIDDEN_DRIVE_COMMANDS.some((pattern) => pattern.test(script)), script).toBe(true)
    }
  })

  it('allows the read-only commands each collector needs', () => {
    const allowed = [
      'lsblk -b -J -o NAME',
      'findmnt -P -n -o SOURCE',
      'udevadm info --query=property',
      'blkid /dev/sdb1',
      'df -k -P',
      'Get-Disk | Select-Object Number,FriendlyName',
      'Get-Partition | Select-Object DiskNumber',
      'Get-Volume | Select-Object DriveLetter',
      'Get-CimInstance Win32_DiskDrive',
      'diskutil list',
      'diskutil list -plist',
      'diskutil info -plist /dev/disk2'
    ]
    for (const script of allowed) {
      expect(FORBIDDEN_DRIVE_COMMANDS.some((pattern) => pattern.test(script)), script).toBe(false)
    }
  })
})

describe('collectors spawn only allowlisted binaries', () => {
  it.each(COLLECTOR_SOURCES)('%s spawns nothing outside its allowlist', (file) => {
    const source = sourceOf(file)
    if (!source) return
    const allowed = new Set<string>([
      ...LINUX_READONLY_COMMANDS,
      ...MACOS_READONLY_COMMANDS,
      'powershell.exe',
      '/bin/bash',
      '/bin/sh'
    ])
    for (const binary of spawnedBinaries(source)) {
      const name = binary.replace(/^.*\//, '')
      expect(allowed.has(binary) || allowed.has(name), `${file} spawns "${binary}"`).toBe(true)
    }
  })
})

describe('collector source contains no destructive operation', () => {
  /**
   * Scans the *executable* command strings a collector builds, not free text.
   * A bare identifier like `const mount = …` is a variable name, not a command,
   * so matching against whole source text would flag harmless code. Instead the
   * command lines are reconstructed from their argv arrays and string literals.
   */
  it.each(COLLECTOR_SOURCES)('%s executes no forbidden command', (file) => {
    const code = stripComments(sourceOf(file))
    if (!code) return

    // 1. Every argv array passed to runCapture.
    const argvCalls = [...code.matchAll(/runCapture\(\s*\[([\s\S]*?)\]/g)]
      .flatMap((call) => call[1] ?? '')
      .flatMap((body) => [...body.matchAll(/(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/g)].map((literal) => literal[2] ?? ''))
      .join(' ')

    // 2. Every standalone string literal that looks like a command line
    //    (starts with a word character and contains a space or a flag).
    const literals = [...code.matchAll(/(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/g)]
      .map((literal) => literal[2] ?? '')
      .filter((text) => /^[a-z][\w.-]*(\s+-|$)/i.test(text.trim()))

    const executable = [argvCalls, ...literals].join('\n')

    for (const pattern of FORBIDDEN_DRIVE_COMMANDS) {
      expect(pattern.test(executable), `${file} executes something matching ${pattern}`).toBe(false)
    }
  })

  it.each(COLLECTOR_SOURCES)('%s names no destructive verb', (file) => {
    const code = stripComments(sourceOf(file)).toLowerCase()
    if (!code) return
    for (const verb of DESTRUCTIVE_VERBS) {
      expect(code).not.toContain(verb.toLowerCase())
    }
  })

  it.each(COLLECTOR_SOURCES)('%s names no destructive phrase', (file) => {
    const code = stripComments(sourceOf(file)).toLowerCase()
    if (!code) return
    for (const phrase of DESTRUCTIVE_PHRASES) {
      expect(code).not.toContain(phrase.toLowerCase())
    }
  })

  it('no collector spawns a shell or uses a synchronous exec', () => {
    for (const file of COLLECTOR_SOURCES) {
      const code = stripComments(sourceOf(file))
      if (!code) continue
      expect(code).not.toMatch(/runShell\s*\(/)
      expect(code).not.toMatch(/shell\s*:\s*true/)
      expect(code).not.toMatch(/execSync|spawnSync/)
    }
  })

  it('no collector writes to a device path', () => {
    for (const file of COLLECTOR_SOURCES) {
      const code = stripComments(sourceOf(file))
      if (!code) continue
      expect(code).not.toMatch(/writeFile\s*\(\s*['"`]\/dev\//)
      expect(code).not.toMatch(/createWriteStream\s*\(\s*['"`]\/dev\//)
      expect(code).not.toMatch(/appendFile\s*\(\s*['"`]\/dev\//)
    }
  })

  it('sysfs access is read-only and confined to /sys/block', () => {
    const code = stripComments(sourceOf('sysfs.ts'))
    if (!code) return
    expect(code).toMatch(/readFile/)
    expect(code).not.toMatch(/writeFile|appendFile|createWriteStream/)
    const paths = [...code.matchAll(/['"`](\/sys\/[^'"`]+)['"`]/g)].map((match) => match[1] as string)
    expect(paths.length).toBeGreaterThan(0)
    for (const sysPath of paths) {
      expect(sysPath.startsWith('/sys/block/')).toBe(true)
    }
  })
})