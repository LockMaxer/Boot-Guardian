import type {
  DriveInterface,
  DriveKind,
  DrivePartition,
  ExternalDrive,
  FileSystemId,
  MountState
} from '../../shared/types'

/* ─────────────────────────────── size parsing ─────────────────────────────── */

/**
 * Byte-count parsing and formatting live in `shared/format` so the renderer and
 * every drive collector share exactly one implementation. They are re-exported
 * here because the collectors (and `drives/index.ts` via `export * from './parse'`)
 * have always imported these two names from `./parse`.
 */
export { parseSizeBytes, formatBytes } from '../../shared/format'

/* ──────────────────────────── field normalisation ─────────────────────────── */

export function normalizeFileSystem(raw: string | null | undefined): FileSystemId | undefined {
  if (!raw) return undefined
  const text = raw.trim().toLowerCase().replace(/^"|"$/g, '')
  if (!text || text === 'unknown' || text === 'none') return undefined
  const aliases: Record<string, FileSystemId> = {
    'vfat': 'vfat',
    'fat': 'vfat',
    'fat12': 'vfat',
    'fat16': 'vfat',
    'fat32': 'vfat',
    'msdos': 'vfat',
    'exfat': 'exfat',
    'ntfs': 'ntfs',
    'ntfs3': 'ntfs',
    'ext2': 'ext2',
    'ext3': 'ext3',
    'ext4': 'ext4',
    'btrfs': 'btrfs',
    'xfs': 'xfs',
    'f2fs': 'f2fs',
    'hfs': 'hfs+',
    'hfs+': 'hfs+',
    'hfsplus': 'hfs+',
    'apfs': 'apfs',
    'iso9660': 'iso9660',
    'udf': 'udf',
    'zfs_member': 'zfs',
    'zfs': 'zfs',
    'swap': 'swap',
    'linux-swap': 'swap',
    'swsuspend': 'swap'
  }
  return aliases[text] ?? 'unknown'
}

export function normalizeMountState(mountPoint: string | null | undefined, explicit?: MountState): MountState {
  if (explicit) return explicit
  const text = (mountPoint ?? '').trim()
  return text && text !== '-' && text !== 'none' ? 'mounted' : 'not-mounted'
}

export function normalizeInterface(raw: string | null | undefined): DriveInterface {
  const text = (raw ?? '').trim().toLowerCase()
  if (!text) return 'unknown'
  if (text.includes('usb')) return 'usb'
  if (text.includes('thunderbolt') || text.includes('tb')) return 'thunderbolt'
  if (text.includes('nvme')) return 'nvme'
  if (text.includes('ata') || text.includes('sata') || text.includes('ide')) return 'sata'
  if (text.includes('mmc') || text.includes('sd')) return 'sd'
  if (text.includes('virt') || text.includes('loop') || text.includes('ram')) return 'virtual'
  return 'unknown'
}

/**
 * Classifies a block device from the signals every platform can supply.
 * `rotational` is only meaningful on Linux/Windows; callers pass `undefined`
 * when unknown, in which case size and interface decide.
 */
export function classifyDriveKind(input: {
  interface: DriveInterface
  removable: boolean
  sizeBytes: number
  rotational?: boolean
  busHint?: string
}): DriveKind {
  const { interface: iface, removable, sizeBytes, rotational, busHint } = input
  const bus = (busHint ?? '').toLowerCase()

  if (bus.includes('mmc') || iface === 'sd') return 'sd-card'
  if (!removable && iface !== 'usb' && iface !== 'thunderbolt') return 'internal'

  // Externally-attached storage: decide flash vs spinning disk vs SSD.
  if (iface === 'usb' || iface === 'thunderbolt') {
    if (rotational === true) return 'external-hdd'
    // A Thunderbolt enclosure is an external SSD/HDD bay, not a pendrive: its
    // size says nothing about whether the media inside is flash. Only USB gets
    // the size heuristic, where a small non-rotational device really is a stick.
    if (iface === 'thunderbolt') return 'external-ssd'
    if (rotational === false) {
      // Small non-rotational USB devices are flash drives; larger ones are SSDs.
      return sizeBytes > 0 && sizeBytes <= 512 * 1024 ** 3 ? 'usb-flash' : 'external-ssd'
    }
    return sizeBytes > 0 && sizeBytes <= 64 * 1024 ** 3 ? 'usb-flash' : 'external-ssd'
  }

  return removable ? 'removable-other' : 'internal'
}

/* ───────────────────────── partition / boot indicators ───────────────────── */

/** GPT partition type GUIDs that matter for boot diagnostics. */
export const GPT_TYPE_GUIDS: Record<string, string> = {
  'c12a7328-f81f-11d2-ba4b-00a0c93ec93b': 'EFI System Partition',
  '21686148-6449-6e6f-744e-656564454649': 'BIOS boot partition',
  'bc13c2ff-59e6-4262-a352-b275fd6f7172': 'Extended Boot Loader Partition',
  'de94bba4-06d1-4d40-a16a-bfd50179d6ac': 'Windows Recovery Environment',
  'ebd0a0a2-b9e5-4433-87c0-68b6b72699c7': 'Microsoft basic data',
  '0fc63daf-8483-4772-8e79-3d69d8477de4': 'Linux filesystem data'
}

/** MBR partition type bytes that matter for boot diagnostics. */
export const MBR_TYPE_BYTES: Record<string, string> = {
  '0xee': 'GPT protective MBR',
  '0xef': 'EFI System Partition (MBR)',
  '0x0c': 'FAT32 with LBA (bootable)',
  '0x0e': 'FAT16 with LBA (bootable)',
  '0x27': 'Windows Recovery Environment',
  '0x42': 'Windows dynamic disk',
  '0x82': 'Linux swap',
  '0x83': 'Linux filesystem',
  '0x8e': 'Linux LVM'
}

const BOOT_MOUNT_POINTS = ['/boot', '/boot/efi', '/efi', '/boot/grub', '/boot/efi/EFI']

function normalizeGuid(raw: string | null | undefined): string {
  return (raw ?? '').trim().toLowerCase().replace(/[{}\s]/g, '')
}

/**
 * Derives human-readable boot indicators from a partition. Deliberately
 * descriptive: BootGuardian never *acts* on these, it only reports them so a
 * user can see why a pendrive may or may not boot.
 */
export function deriveBootIndicators(partition: {
  device: string
  fileSystem?: FileSystemId
  mountPoint?: string
  partType?: string
  partLabel?: string
  isEfi?: boolean
  isBootPartition?: boolean
}): string[] {
  const indicators: string[] = []
  const guid = normalizeGuid(partition.partType)
  const label = (partition.partLabel ?? '').toLowerCase()
  const mount = (partition.mountPoint ?? '').toLowerCase()

  if (partition.isEfi || guid in GPT_TYPE_GUIDS && GPT_TYPE_GUIDS[guid] === 'EFI System Partition') {
    indicators.push('EFI system partition (UEFI boot capable)')
  }
  const guidName = GPT_TYPE_GUIDS[guid]
  if (guidName && !indicators.some((i) => i.includes(guidName))) {
    if (guidName === 'BIOS boot partition') indicators.push('GRUB BIOS boot partition present')
    else if (guidName === 'Extended Boot Loader Partition') indicators.push('Extended Boot Loader partition present')
    else if (guidName === 'Windows Recovery Environment') indicators.push('Windows Recovery Environment partition present')
  }
  const mbrName = MBR_TYPE_BYTES[normalizeGuid(partition.partType)]
  if (mbrName) indicators.push(mbrName)

  if (label.includes('efi') || label.includes('boot')) indicators.push(`Partition label suggests boot use: ${partition.partLabel}`)
  if (BOOT_MOUNT_POINTS.some((prefix) => mount === prefix || mount.startsWith(`${prefix}/`))) {
    indicators.push(`Mounted at the active boot path (${partition.mountPoint})`)
  }
  if (partition.isBootPartition) indicators.push('Flagged as the active/boot partition')
  if (partition.fileSystem === 'iso9660') indicators.push('Optical/bootable media filesystem (ISO 9660)')
  if (partition.fileSystem === 'udf') indicators.push('Universal Disk Format filesystem')
  // FAT12/16/32 is what a bootable pendrive or a Boot Camp EFI partition looks
  // like, and it is the one boot signal available when the partition carries no
  // EFI type GUID and is not mounted at a boot path. macOS reported this from
  // its own collector; stating it here makes all three platforms agree.
  if (partition.fileSystem === 'vfat' && !partition.isEfi) {
    indicators.push('FAT partition (bootable media format)')
  }

  return [...new Set(indicators)]
}

/** Splits an `udevadm info` style KEY=value dump into a record. */
export function parseKeyValueDump(raw: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    const value = trimmed.slice(eq + 1).trim().replace(/^"|"$/g, '')
    if (key) out[key] = value
  }
  return out
}

/** Extracts the `SOURCE=`, `TARGET=` … pairs from `findmnt -P` output. */
export function parseFindmntPairs(raw: string): Array<Record<string, string>> {
  const rows: Array<Record<string, string>> = []
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const row: Record<string, string> = {}
    const pattern = /(\w+)=("([^"]*)"|\S+)/g
    let match: RegExpExecArray | null
    while ((match = pattern.exec(trimmed)) !== null) {
      row[match[1] as string] = match[3] ?? match[2] ?? ''
    }
    if (Object.keys(row).length > 0) rows.push(row)
  }
  return rows
}

/* ───────────────────────────── lsblk JSON parsing ─────────────────────────── */

export interface LsblkNode {
  name?: string
  path?: string
  size?: number | string
  type?: string
  fstype?: string | null
  mountpoint?: string | null
  mountpoints?: Array<string | null>
  model?: string | null
  vendor?: string | null
  serial?: string | null
  rev?: string | null
  rm?: boolean | string | number
  ro?: boolean | string | number
  rota?: boolean | string | number
  'log-sec'?: number | string
  'phy-sec'?: number | string
  uuid?: string | null
  partuuid?: string | null
  parttype?: string | null
  partlabel?: string | null
  pkname?: string | null
  children?: LsblkNode[]
}

/** Parses `lsblk -b -J` output. Never throws: malformed JSON yields []. */
export function parseLsblkJson(raw: string): LsblkNode[] {
  const text = raw.trim()
  if (!text) return []
  try {
    const parsed = JSON.parse(text) as { blockdevices?: LsblkNode[] }
    return Array.isArray(parsed.blockdevices) ? parsed.blockdevices : []
  } catch {
    return []
  }
}

/** Coerces lsblk's mixed boolean/number encoding into a real boolean. */
export function toBool(value: boolean | string | number | null | undefined): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') return value === '1' || value.toLowerCase() === 'true'
  return false
}

/** First non-empty mount point across the singular and plural lsblk fields. */
export function firstMountPoint(node: LsblkNode): string | undefined {
  const singular = (node.mountpoint ?? '').trim()
  if (singular) return singular
  for (const candidate of node.mountpoints ?? []) {
    const value = (candidate ?? '').trim()
    if (value) return value
  }
  return undefined
}

/** Builds a stable id for a device so the renderer can key React lists. */
export function driveId(platform: PlatformIdLike, devicePath: string): string {
  return `${platform}:${devicePath.replace(/\\/g, '/')}`
}

type PlatformIdLike = 'linux' | 'darwin' | 'win32'

/** Applies size/usage sanity checks so the UI never shows negative free space. */
export function deriveUsage(sizeBytes: number, usedBytes?: number, freeBytes?: number): Pick<DrivePartition, 'usedBytes' | 'freeBytes'> {
  const out: Pick<DrivePartition, 'usedBytes' | 'freeBytes'> = {}
  if (typeof usedBytes === 'number' && usedBytes >= 0) out.usedBytes = Math.min(usedBytes, sizeBytes || usedBytes)
  if (typeof freeBytes === 'number' && freeBytes >= 0) out.freeBytes = Math.min(freeBytes, sizeBytes || freeBytes)
  if (!out.usedBytes && typeof out.freeBytes === 'number') out.usedBytes = Math.max(0, sizeBytes - out.freeBytes)
  if (!out.freeBytes && typeof out.usedBytes === 'number') out.freeBytes = Math.max(0, sizeBytes - out.usedBytes)
  return out
}

/** Sort helper: external/removable first, then largest first. */
export function sortDrives(drives: ExternalDrive[]): ExternalDrive[] {
  const rank: Record<DriveKind, number> = {
    'usb-flash': 0,
    'card-reader': 1,
    'sd-card': 2,
    'external-ssd': 3,
    'external-hdd': 4,
    'removable-other': 5,
    internal: 6
  }
  return [...drives].sort((a, b) => {
    const delta = (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9)
    return delta !== 0 ? delta : b.sizeBytes - a.sizeBytes
  })
}

/** Drops devices that carry no storage and would only add noise. */
export function isScannableDisk(input: { sizeBytes: number; kind: DriveKind; interface: DriveInterface }): boolean {
  if (input.sizeBytes <= 0) return false
  if (input.interface === 'virtual') return false
  if (input.kind === 'internal' && input.sizeBytes <= 0) return false
  return true
}

export function emptyPartition(device: string, platform: PlatformIdLike): DrivePartition {
  return {
    id: driveId(platform, device),
    device,
    sizeBytes: 0,
    mountState: 'unknown',
    isBootPartition: false,
    isEfi: false,
    readOnly: false
  }
}