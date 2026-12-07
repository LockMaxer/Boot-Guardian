import type { ExternalDrive, PlatformId } from '../../shared/types'

/**
 * Every platform collector must produce the same `ExternalDrive` shape and must
 * be strictly read-only: the commands below only ever *query* the kernel, the
 * firmware, or the mount table. No collector may format, partition, mount,
 * unmount, or write to a device.
 */
export interface DriveCollector {
  readonly platform: PlatformId
  /** Query tools this platform relies on, with availability for diagnostics. */
  readonly tools: Array<{ name: string; available: boolean }>
  collect(): Promise<{ drives: ExternalDrive[]; errors: string[] }>
}

/** Commands a Linux collector is allowed to run. Kept as a literal so the
 * read-only contract is reviewable in one place and assertable in tests. */
export const LINUX_READONLY_COMMANDS = [
  'lsblk',
  'findmnt',
  'udevadm',
  'blkid',
  'df'
] as const

export const WINDOWS_READONLY_COMMANDS = [
  'Get-Disk',
  'Get-Partition',
  'Get-Volume',
  'Get-CimInstance',
  'Get-DiskImage'
] as const

export const MACOS_READONLY_COMMANDS = ['diskutil', 'df', 'system_profiler'] as const

/** Commands no drive collector may ever contain, in any shell form. */
export const FORBIDDEN_DRIVE_COMMANDS: RegExp[] = [
  /\bmkfs(\.\w+)?\b/i,
  /\bmkpart\b/i,
  /\bparted\b/i,
  /\bfdisk\b/i,
  /\bsfdisk\b/i,
  /\bdiskpart\b/i,
  /\bformat\b/i,
  /\bformat-volume\b/i,
  /\bclear-disk\b/i,
  /\binitialize-disk\b/i,
  /\bnew-partition\b/i,
  /\bresize-partition\b/i,
  /\bremove-partition\b/i,
  /\bdd\b/i,
  /\bwipefs\b/i,
  /\bmkswap\b/i,
  /\bswapon\b/i,
  /\bswapoff\b/i,
  /\bmount\b/i,
  /\bumount\b/i,
  /\bmountvol\b/i,
  /\bdiskutil\s+(erase|partition|apfs\s+delete|apfs\s+create|unmount|mount|repairVolume|reformat)/i,
  /\bnew-partition\b/i,
  /\bchmod\b/i,
  /\bchown\b/i,
  /\bset-partition\b/i,
  /\bset-disk\b/i,
  /\bupdate-disk\b/i,
  /\brepair-volume\b/i,
  /\brepartition\b/i,
  /\bdismount-volume\b/i,
  /\berasedisk\b/i,
  // Two-word and camelCase forms. `\s*` also catches the PowerShell cmdlet
  // spellings `apfsDelete` / `apfsCreate` when the space is dropped.
  /\bapfs\s*delete\b/i,
  /\bapfs\s*create\b/i,
  /\berase\s*volume\b/i,
  /\bformat\s*volume\b/i,
  /\binitialize\s*volume\b/i,
  /\bresize\s*volume\b/i,
  // No leading \b here: `\b>` cannot match " > " because a space before `>` is
  // not a word boundary, which would have let `echo x > /dev/sda` through.
  />\s*\/dev\//i
]