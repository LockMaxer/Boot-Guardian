import { runCapture } from '../exec'
import type { ExternalDrive, DriveInterface, DrivePartition, FileSystemId } from '../../shared/types'
import {
  classifyDriveKind,
  deriveBootIndicators,
  deriveUsage,
  driveId,
  emptyPartition,
  isScannableDisk,
  normalizeFileSystem,
  normalizeMountState,
  parseSizeBytes,
  sortDrives
} from './parse'
import { parsePlist } from './plist'
import type { DriveCollector } from './types'

const COMMAND_TIMEOUT_MS = 20_000

/**
 * macOS drive collector.
 *
 * Data sources, all read-only:
 *  - `diskutil list -plist`                       → the whole disk/partition tree
 *  - `diskutil info -plist <deviceIdentifier>`    → bus protocol, media type, sizes
 *  - `df -k -P`                                   → used/available space per filesystem
 *
 * Read-only contract (see `MACOS_READONLY_COMMANDS` and `FORBIDDEN_DRIVE_COMMANDS`
 * in `./types`): only the two listing subcommands of `diskutil` and `df` are
 * ever run — never a mutating subcommand, and never an APFS verb that changes
 * a container. Nothing here elevates privileges or writes to a device.
 *
 * `plutil` is reported in `tools` for diagnostics only: BootGuardian parses the
 * plist itself (`./plist`) so it never has to shell out, and its availability
 * flag reflects whether the plist payloads actually decoded.
 */
export class MacOsDriveCollector implements DriveCollector {
  readonly platform = 'darwin'
  readonly tools: Array<{ name: string; available: boolean }>

  constructor() {
    this.tools = [
      { name: 'diskutil', available: false },
      { name: 'plutil', available: false },
      { name: 'df', available: false }
    ]
  }

  async collect(): Promise<{ drives: ExternalDrive[]; errors: string[] }> {
    const errors: string[] = []
    const drives: ExternalDrive[] = []

    try {
      const list = await runCapture('diskutil', ['list', '-plist'], { timeoutMs: COMMAND_TIMEOUT_MS })
      this.tools[0]!.available = list.exitCode === 0 && !list.timedOut
      if (list.exitCode !== 0 || list.timedOut) {
        errors.push(`diskutil list failed: ${list.stderr.trim() || (list.timedOut ? 'timed out' : `exit ${list.exitCode}`)}`)
        return { drives: [], errors }
      }

      const listPlist = parsePlist(list.stdout)
      const listInfo = asRecord(listPlist)
      if (listPlist === undefined || Object.keys(listInfo).length === 0) {
        errors.push('diskutil list -plist returned no parsable plist')
        return { drives: [], errors }
      }
      this.tools[1]!.available = true

      const df = await runCapture('df', ['-k', '-P'], { timeoutMs: COMMAND_TIMEOUT_MS })
      this.tools[2]!.available = df.exitCode === 0 && !df.timedOut
      if (df.exitCode !== 0 || df.timedOut) {
        errors.push(`df failed: ${df.stderr.trim() || (df.timedOut ? 'timed out' : `exit ${df.exitCode}`)}`)
      }
      const usage = parseDfRows(df.stdout)

      const identifiers = collectIdentifiers(listInfo)
      const infos = new Map<string, Record<string, unknown>>()
      for (const identifier of identifiers) {
        const info = await runCapture('diskutil', ['info', '-plist', identifier], { timeoutMs: COMMAND_TIMEOUT_MS })
        if (info.exitCode !== 0 || info.timedOut) {
          errors.push(
            `diskutil info failed for ${identifier}: ${info.stderr.trim() || (info.timedOut ? 'timed out' : `exit ${info.exitCode}`)}`
          )
          continue
        }
        const parsed = parsePlist(info.stdout)
        if (parsed === undefined) {
          errors.push(`diskutil info returned no parsable plist for ${identifier}`)
          continue
        }
        const record = asRecord(parsed)
        if (Object.keys(record).length === 0) {
          errors.push(`diskutil info returned an empty plist for ${identifier}`)
          continue
        }
        infos.set(identifier, record)
      }

      // Every source that can carry `AllDisksAndPartitions`, so a partition's
      // own `diskutil info` output can stand in for an older `diskutil list`.
      const treeSources: Array<Record<string, unknown>> = [listInfo, ...infos.values()]

      for (const wholeId of collectWholeDiskIds(listInfo)) {
        const info = infos.get(wholeId)
        if (!info) continue // already reported in `errors`

        const devicePath = firstString(info, ['DeviceNode', 'DevicePath']) ?? `/dev/${wholeId}`
        const sizeBytes = parseSizeBytes(firstNumber(info, ['Size', 'TotalBytes', 'MediaSize'])) || sizeFromTree(wholeId, treeSources)
        const busProtocol = firstString(info, ['BusProtocol', 'Protocol'])
        const iface = interfaceFromBusProtocol(busProtocol)
        const solidState = optionalBool(info['SolidState'])
        const rotational = solidState === undefined ? undefined : !solidState

        const rawPartitions = partitionsForWholeDisk(wholeId, treeSources)
        const built = rawPartitions
          .map((raw) => this.buildPartition(raw, infos, usage))
          .filter((entry): entry is { partition: DrivePartition; indicators: string[] } => entry !== undefined)

        const ownMountPoint = firstString(info, ['MountPoint'])
        const isStartup = ownMountPoint === '/' || built.some((entry) => entry.partition.mountPoint === '/')
        const removable = optionalBool(info['RemovableMedia']) === true || (iface === 'usb' && !isStartup)
        const kind = classifyDriveKind({ interface: iface, removable, sizeBytes, rotational })
        if (!isScannableDisk({ sizeBytes, kind, interface: iface })) continue

        const drive: ExternalDrive = {
          id: driveId('darwin', devicePath),
          devicePath,
          model: firstString(info, ['MediaName', 'DeviceMediaName', 'DeviceModel', 'DeviceModelName', 'ProductName', 'Model']),
          vendor: firstString(info, ['DeviceVendor', 'DeviceManufacturer', 'Vendor', 'Manufacturer']),
          serial: firstString(info, ['DeviceSerialNumber', 'SerialNumber', 'DeviceSerial']),
          revision: firstString(info, ['DeviceRevision', 'Revision', 'FirmwareRevision']),
          kind,
          interface: iface,
          removable,
          sizeBytes,
          logicalSectorSize: firstNumber(info, ['DeviceBlockSize', 'BlockSize']),
          partitions: built.map((entry) => entry.partition),
          bootIndicators: [...new Set(built.flatMap((entry) => entry.indicators))],
          notes: []
        }

        if (iface === 'unknown') {
          drive.notes.push('Bus protocol could not be determined; interface reported as unknown.')
        }
        if (built.length === 0) {
          drive.notes.push('No partition table detected — the device may be blank or use a whole-disk filesystem.')
        }

        drives.push(drive)
      }
    } catch (error) {
      errors.push(`macos collector failed: ${errorMessage(error)}`)
    }

    return { drives: sortDrives(drives), errors }
  }

  /**
   * Builds one partition row from the `AllDisksAndPartitions` entry, enriched
   * with the matching `diskutil info -plist <partition>` output when available.
   */
  private buildPartition(
    raw: RawPartitionEntry,
    infos: Map<string, Record<string, unknown>>,
    usage: DfUsage
  ): { partition: DrivePartition; indicators: string[] } | undefined {
    const deviceIdentifier = asString(raw['DeviceIdentifier'])
    if (!deviceIdentifier) return undefined
    const device = `/dev/${deviceIdentifier}`
    const enriched = infos.get(deviceIdentifier)

    const rawFields = raw as Record<string, unknown>
    const pick = (key: string): unknown => {
      const fromInfo = enriched?.[key]
      if (fromInfo !== undefined && fromInfo !== null && fromInfo !== '') return fromInfo
      return rawFields[key]
    }

    const sizeBytes = sizeOf(pick('Size'))
    const content = asString(pick('Content')) ?? ''
    const volumeName = asString(pick('VolumeName'))
    const mountPoint = asString(pick('MountPoint'))
    const fileSystem = mapMacFileSystem(asString(pick('FilesystemType')))
    const isEfi = content.toLowerCase() === 'efi'

    // `df` is authoritative about what is actually mounted, so it fills in a
    // mountpoint `diskutil` left blank (e.g. the APFS container of a boot volume).
    const row = usage.byDevice.get(device) ?? (mountPoint ? usage.byMount.get(mountPoint) : undefined)
    const resolvedMountPoint = mountPoint ?? row?.mountPoint
    const isBootPartition = resolvedMountPoint === '/'

    const partition: DrivePartition = {
      ...emptyPartition(device, 'darwin'),
      name: deviceIdentifier,
      label: volumeName,
      fileSystem,
      uuid: asString(pick('VolumeUUID')),
      partUuid: asString(pick('PartitionUUID')),
      sizeBytes,
      ...deriveUsage(sizeBytes, row?.usedBytes, row?.freeBytes),
      mountPoint: resolvedMountPoint,
      mountState: normalizeMountState(resolvedMountPoint),
      isBootPartition,
      isEfi,
      // `ReadOnlyMedia` (the device is write-protected) or `ReadOnlyVolume`
      // (the filesystem is mounted read-only) — reported rather than hardcoded
      // false, which would read as "definitely writable".
      readOnly: readOnlyFlag(pick('ReadOnlyMedia'), pick('ReadOnlyVolume'))
    }

    return { partition, indicators: macBootIndicators(partition, content, volumeName) }
  }
}

/* ───────────────────────────── raw payload shapes ─────────────────────────── */

interface RawPartitionEntry {
  DeviceIdentifier?: unknown
  Size?: unknown
  Content?: unknown
  VolumeName?: unknown
  MountPoint?: unknown
  FilesystemType?: unknown
  VolumeUUID?: unknown
  PartitionUUID?: unknown
  /** `diskutil info -plist` read-only keys; absent on read-write media. */
  ReadOnlyMedia?: unknown
  ReadOnlyVolume?: unknown
  [key: string]: unknown
}

interface RawAllDisksEntry {
  DeviceIdentifier?: unknown
  Size?: unknown
  Partitions?: unknown
}

interface DfRow {
  usedBytes: number
  freeBytes: number
  mountPoint?: string
}

interface DfUsage {
  byDevice: Map<string, DfRow>
  byMount: Map<string, DfRow>
}

/* ─────────────────────────────── value coercion ───────────────────────────── */

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function asArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[]
  if (value === null || value === undefined) return []
  return [value as T]
}

function asString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return undefined
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string') {
    const parsed = Number(value.trim())
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

function optionalBool(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

/** Coerces a plist size field (a number, or a numeric string) into bytes. */
function sizeOf(value: unknown): number {
  return typeof value === 'number' || typeof value === 'string' ? parseSizeBytes(value) : 0
}

function firstString(source: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = asString(source[key])
    if (value !== undefined) return value
  }
  return undefined
}

function firstNumber(source: Record<string, unknown>, keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const value = asNumber(source[key])
    if (value !== undefined) return value
  }
  return undefined
}

/**
 * `true` when either the media or the mounted volume is read-only, `false` when
 * diskutil positively reported both as writable, and `undefined` when it said
 * nothing — an unknown flag must not be rendered as "writable".
 */
function readOnlyFlag(media: unknown, volume: unknown): boolean | undefined {
  const mediaRo = optionalBool(media)
  const volumeRo = optionalBool(volume)
  if (mediaRo === true || volumeRo === true) return true
  if (mediaRo === false && volumeRo === false) return false
  return undefined
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/* ───────────────────────────── classification ─────────────────────────────── */

/**
 * Maps `BusProtocol` onto `DriveInterface`. Beyond the values the macOS
 * collector was specified for, plain `SATA`/`ATA` (internal spinning disks on
 * older Macs) is mapped to `sata` so they are not all reported as `unknown`.
 */
function interfaceFromBusProtocol(busProtocol: string | undefined): DriveInterface {
  const bus = (busProtocol ?? '').trim().toUpperCase()
  if (!bus) return 'unknown'
  if (bus.includes('USB')) return 'usb'
  if (bus.includes('THUNDERBOLT')) return 'thunderbolt'
  if (bus.includes('NVME') || bus.includes('PCI')) return 'nvme'
  if (bus.includes('APPLE FABRIC') || bus.includes('SATA') || bus.includes('ATA')) return 'sata'
  if (bus.includes('SECURE DIGITAL') || bus.includes('SD')) return 'sd'
  return 'unknown'
}

/** Maps `diskutil`'s `FilesystemType` spellings onto the shared `FileSystemId`. */
function mapMacFileSystem(raw: string | undefined): FileSystemId | undefined {
  const text = (raw ?? '').trim()
  if (!text) return undefined
  const upper = text.toUpperCase()
  if (upper.includes('EXFAT')) return 'exfat'
  if (upper.includes('NTFS')) return 'ntfs'
  if (upper.includes('APFS')) return 'apfs'
  if (upper.includes('HFS')) return 'hfs+'
  if (upper.includes('FAT')) return 'vfat'
  if (upper.includes('UDF')) return 'udf'
  if (upper.includes('ISO 9660') || upper.includes('ISO9660')) return 'iso9660'
  return normalizeFileSystem(text)
}

/** Boot indicators that only macOS can express, merged with the shared ones. */
function macBootIndicators(partition: DrivePartition, content: string, volumeName?: string): string[] {
  const indicators: string[] = []
  const normalized = content.trim().toLowerCase()

  if (partition.isEfi || normalized === 'efi') indicators.push('EFI system partition (UEFI boot capable)')
  if (normalized === 'apple_corestorage') indicators.push('Core Storage container (FileVault or Fusion Drive)')
  if (normalized === 'apple_apfs') indicators.push('Apple APFS container (may hold the boot volume)')
  if (normalized === 'apple_hfs') indicators.push('Apple HFS+ volume')
  if (normalized === 'microsoft basic data') indicators.push('Microsoft basic data partition (Windows/EFI data)')
  if (normalized === 'windows recovery') indicators.push('Windows Recovery Environment partition present')
  // A DOS_FAT_32 partition is what a bootable pendrive or a Boot Camp EFI
  // partition looks like on macOS; the content type is the only signal here.
  if (normalized === 'dos_fat_32' || normalized === 'dos_fat_16' || normalized === 'dos_fat_12') {
    indicators.push(`${content.toUpperCase()} partition (FAT — bootable media format)`)
  }
  if (partition.mountPoint === '/') indicators.push('Mounted at the active boot path (/)')

  indicators.push(
    ...deriveBootIndicators({
      device: partition.device,
      fileSystem: partition.fileSystem,
      mountPoint: partition.mountPoint,
      partLabel: volumeName,
      isEfi: partition.isEfi,
      isBootPartition: partition.isBootPartition
    })
  )

  return [...new Set(indicators)]
}

/* ───────────────────────────── tree extraction ────────────────────────────── */

/** Every identifier worth a `diskutil info` call, in document order, deduped. */
function collectIdentifiers(listInfo: Record<string, unknown>): string[] {
  const ordered: string[] = []
  const seen = new Set<string>()
  const add = (value: unknown): void => {
    const identifier = asString(value)
    if (identifier === undefined || seen.has(identifier)) return
    seen.add(identifier)
    ordered.push(identifier)
  }

  for (const identifier of asArray<unknown>(listInfo['WholeDisks'])) add(identifier)
  for (const identifier of asArray<unknown>(listInfo['AllDisks'])) add(identifier)
  for (const entry of asArray<RawAllDisksEntry>(listInfo['AllDisksAndPartitions'])) {
    add(entry['DeviceIdentifier'])
    for (const partition of asArray<RawPartitionEntry>(entry['Partitions'])) add(partition['DeviceIdentifier'])
  }
  return ordered
}

/** Identifiers that are whole disks (i.e. the ones a drive is built from). */
function collectWholeDiskIds(listInfo: Record<string, unknown>): string[] {
  const ordered: string[] = []
  const seen = new Set<string>()
  const add = (value: unknown): void => {
    const identifier = asString(value)
    if (identifier === undefined || seen.has(identifier)) return
    seen.add(identifier)
    ordered.push(identifier)
  }

  for (const identifier of asArray<unknown>(listInfo['WholeDisks'])) add(identifier)
  for (const identifier of asArray<unknown>(listInfo['AllDisks'])) add(identifier)
  for (const entry of asArray<RawAllDisksEntry>(listInfo['AllDisksAndPartitions'])) add(entry['DeviceIdentifier'])
  return ordered
}

function partitionsForWholeDisk(wholeId: string, sources: ReadonlyArray<Record<string, unknown>>): RawPartitionEntry[] {
  for (const source of sources) {
    for (const entry of asArray<RawAllDisksEntry>(source['AllDisksAndPartitions'])) {
      if (asString(entry['DeviceIdentifier']) !== wholeId) continue
      return asArray<RawPartitionEntry>(entry['Partitions'])
    }
  }
  return []
}

function sizeFromTree(wholeId: string, sources: ReadonlyArray<Record<string, unknown>>): number {
  for (const source of sources) {
    for (const entry of asArray<RawAllDisksEntry>(source['AllDisksAndPartitions'])) {
      if (asString(entry['DeviceIdentifier']) !== wholeId) continue
      const size = asNumber(entry['Size'])
      if (size !== undefined && size > 0) return size
    }
  }
  return 0
}

/* ───────────────────────────────── df parsing ─────────────────────────────── */

/**
 * Parses `df -k -P` into used/available space, keyed by device node and by
 * mountpoint. POSIX `-P` keeps the mountpoint last, so it may contain spaces.
 */
function parseDfRows(raw: string): DfUsage {
  const usage: DfUsage = { byDevice: new Map(), byMount: new Map() }
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('Filesystem')) continue
    const fields = trimmed.split(/\s+/)
    if (fields.length < 6) continue
    const source = fields[0] ?? ''
    const used = Number(fields[2])
    const available = Number(fields[3])
    const mountPoint = fields.slice(5).join(' ')
    if (!Number.isFinite(used) || !Number.isFinite(available)) continue
    if (!source.startsWith('/dev/')) continue
    const row: DfRow = {
      usedBytes: Math.max(0, used) * 1024,
      freeBytes: Math.max(0, available) * 1024,
      mountPoint
    }
    usage.byDevice.set(source, row)
    if (mountPoint) usage.byMount.set(mountPoint, row)
  }
  return usage
}
