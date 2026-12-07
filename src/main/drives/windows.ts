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
  normalizeInterface,
  normalizeMountState,
  parseSizeBytes,
  sortDrives
} from './parse'
import type { DriveCollector } from './types'

/**
 * Windows drive collector.
 *
 * Data sources, all read-only, gathered in ONE PowerShell invocation:
 *  - `Get-Disk`            → disk number, bus type, size, boot/system flags
 *  - `Get-Partition`       → partition numbers, drive letters, GPT GUIDs, sizes
 *  - `Get-Volume`          → filesystem, label, free space, drive type
 *  - `Get-CimInstance Win32_DiskDrive` → model, media type, interface type
 *
 * Read-only contract (asserted by `WINDOWS_READONLY_COMMANDS` and the
 * `FORBIDDEN_DRIVE_COMMANDS` list in `./types`): the script below contains only
 * those four query cmdlets, plus `Select-Object`, `ConvertTo-Json` and
 * hashtable assignment. No state-changing cmdlet of any kind appears, and no
 * verb that mutates a disk, a volume or a partition. Each query is additionally
 * wrapped in `try/catch` so a single failing cmdlet cannot abort the whole scan.
 *
 * `$ErrorActionPreference = 'Stop'` is what makes those `catch` blocks
 * meaningful: by default these cmdlets fail *non-terminating*, which `catch`
 * would silently miss.
 *
 * The four `…Ok` hashtable entries are plain hashtable assignment (no extra
 * cmdlet). They exist so `tools[]` can report per-cmdlet availability instead
 * of guessing it from "the array came back empty".
 */
const POWERSHELL_SCRIPT = [
  "$ErrorActionPreference='Stop'",
  '$out=@{AllDisks=@();AllPartitions=@();AllVolumes=@();DiskDrives=@();Errors=@();DisksOk=$false;PartitionsOk=$false;VolumesOk=$false;DiskDrivesOk=$false}',
  "try { $out['AllDisks'] = @(Get-Disk | Select-Object Number,FriendlyName,SerialNumber,BusType,Size,IsBoot,IsSystem,PartitionStyle,HealthStatus,OperationalStatus); $out['DisksOk'] = $true } catch { $out['AllDisks'] = @(); $out['DisksOk'] = $false; $out['Errors'] += ,$_.Exception.Message }",
  "try { $out['AllPartitions'] = @(Get-Partition | Select-Object DiskNumber,PartitionNumber,DriveLetter,Type,Size,IsBoot,IsActive,IsReadOnly,Offset,Guid); $out['PartitionsOk'] = $true } catch { $out['AllPartitions'] = @(); $out['PartitionsOk'] = $false; $out['Errors'] += ,$_.Exception.Message }",
  "try { $out['AllVolumes'] = @(Get-Volume | Select-Object DriveLetter,FileSystemLabel,FileSystem,Size,SizeRemaining,DriveType); $out['VolumesOk'] = $true } catch { $out['AllVolumes'] = @(); $out['VolumesOk'] = $false; $out['Errors'] += ,$_.Exception.Message }",
  "try { $out['DiskDrives'] = @(Get-CimInstance Win32_DiskDrive | Select-Object Model,InterfaceType,Size,SerialNumber,MediaType,PNPDeviceID,Index); $out['DiskDrivesOk'] = $true } catch { $out['DiskDrives'] = @(); $out['DiskDrivesOk'] = $false; $out['Errors'] += ,$_.Exception.Message }",
  '$out | ConvertTo-Json -Depth 5 -Compress'
].join('\n')

/* ───────────────────────────── raw payload shapes ─────────────────────────── */

interface RawDisk {
  Number?: number | string | null
  FriendlyName?: string | null
  SerialNumber?: string | null
  BusType?: string | null
  Size?: number | string | null
  IsBoot?: boolean | null
  IsSystem?: boolean | null
  PartitionStyle?: string | null
  HealthStatus?: string | null
  OperationalStatus?: string | null
}

interface RawPartition {
  DiskNumber?: number | string | null
  PartitionNumber?: number | string | null
  DriveLetter?: string | null
  Type?: string | null
  Size?: number | string | null
  IsBoot?: boolean | null
  IsActive?: boolean | null
  IsReadOnly?: boolean | null
  Offset?: number | string | null
  Guid?: string | null
}

interface RawVolume {
  DriveLetter?: string | null
  FileSystemLabel?: string | null
  FileSystem?: string | null
  Size?: number | string | null
  SizeRemaining?: number | string | null
  DriveType?: string | null
  /** Present on letterless volumes; absent on the mandated select list, so
   *  these are read defensively and the size fallback covers their absence. */
  DiskNumber?: number | string | null
  PartitionNumber?: number | string | null
}

interface RawDiskDrive {
  Model?: string | null
  InterfaceType?: string | null
  Size?: number | string | null
  SerialNumber?: string | null
  MediaType?: string | null
  PNPDeviceID?: string | null
  Index?: number | string | null
}

/* ─────────────────────────────── value coercion ───────────────────────────── */

function asArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[]
  // PowerShell's `ConvertTo-Json` collapses a single-row result into a bare
  // object rather than a one-element array, so normalise it here.
  if (value === null || value === undefined) return []
  return [value as T]
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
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

function asBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') return value.trim().toLowerCase() === 'true'
  return false
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Parses the `ConvertTo-Json` payload without ever throwing. */
function parsePayload(stdout: string): Record<string, unknown> | undefined {
  const text = stdout.trim()
  if (!text) return undefined
  try {
    const parsed: unknown = JSON.parse(text)
    return asRecord(parsed)
  } catch {
    return undefined
  }
}

/* ───────────────────────────── classification ─────────────────────────────── */

/** Maps `Get-Disk.BusType` onto `DriveInterface`, `unknown` when unmapped. */
function interfaceFromBusType(busType: string | undefined): DriveInterface {
  switch ((busType ?? '').trim().toUpperCase()) {
    case 'USB':
      return 'usb'
    case 'SD':
    case 'MMC':
      return 'sd'
    case 'NVME':
      return 'nvme'
    case 'ATA':
    case 'SAS':
    case 'SATA':
      return 'sata'
    case 'ISCSI':
    case 'RAID':
      return 'unknown'
    default:
      return 'unknown'
  }
}

/**
 * `BusType` wins; when it is missing or unmapped (iSCSI, RAID, File Backed
 * Virtual) fall back to `Win32_DiskDrive.InterfaceType`.
 */
function resolveInterface(disk: RawDisk, diskDrive: RawDiskDrive | undefined): DriveInterface {
  const fromBus = interfaceFromBusType(asString(disk.BusType))
  if (fromBus !== 'unknown') return fromBus
  return normalizeInterface(asString(diskDrive?.InterfaceType))
}

function isRemovable(disk: RawDisk, diskDrive: RawDiskDrive | undefined): boolean {
  const mediaType = (asString(diskDrive?.MediaType) ?? '').toLowerCase()
  if (mediaType.includes('removable') || mediaType.includes('external')) return true
  return (asString(diskDrive?.InterfaceType) ?? '').toUpperCase() === 'USB'
}

/**
 * Whether the platters spin, read from `Win32_DiskDrive.MediaType`.
 *
 * Windows has no direct rotational flag, but the media type spells it out:
 * "External Hard Disk Media" is a spinning disk, while "Removable Media" and
 * "Fixed hard disk media" are not. Returning `undefined` when the type is
 * unknown lets `classifyDriveKind` fall back to its size heuristic rather than
 * guessing.
 */
function isRotational(diskDrive: RawDiskDrive | undefined): boolean | undefined {
  const mediaType = (asString(diskDrive?.MediaType) ?? '').toLowerCase()
  if (!mediaType) return undefined
  if (mediaType.includes('hard disk')) return true
  if (mediaType.includes('removable') || mediaType.includes('ssd') || mediaType.includes('solid')) return false
  return undefined
}

/** Extracts `VEN_xxx` out of a `PNPDeviceID`, e.g. `USBSTOR\DISK&VEN_SANDISK&…`. */
function vendorFromPnpDeviceId(pnpDeviceId: string | undefined): string | undefined {
  const match = /VEN[&_]([^&\\]+)/i.exec(asString(pnpDeviceId) ?? '')
  const vendor = match?.[1]?.trim()
  return vendor ? vendor : undefined
}

/** Maps the `Get-Volume.FileSystem` spellings onto the shared `FileSystemId`. */
function mapFileSystem(raw: string | undefined): FileSystemId | undefined {
  const text = (raw ?? '').trim()
  if (!text) return undefined
  switch (text.toUpperCase()) {
    case 'FAT32':
    case 'FAT':
    case 'FAT16':
    case 'FAT12':
      return 'vfat'
    case 'EXFAT':
      return 'exfat'
    case 'NTFS':
      return 'ntfs'
    case 'UDF':
      return 'udf'
    default:
      return normalizeFileSystem(text)
  }
}

/** Upper-case single drive letter, e.g. `"c"` / `"C"` → `"C"`. */
function driveLetter(raw: unknown): string | undefined {
  const letter = asString(raw)
  if (!letter) return undefined
  const first = letter.slice(0, 1).toUpperCase()
  return /[A-Z]/.test(first) ? first : undefined
}

/**
 * An ESP is either explicitly typed as EFI/System, or it is a ~100 MB FAT
 * partition that carries no drive letter (Windows never letters the ESP).
 */
function isEfiPartition(partition: RawPartition, volume: RawVolume | undefined, letter: string | undefined): boolean {
  const type = (asString(partition.Type) ?? '').toLowerCase()
  const guid = (asString(partition.Guid) ?? '').toLowerCase()
  if (type.includes('efi') || type.includes('system')) return true
  if (guid.includes('efi') || guid.includes('system')) return true
  if (letter) return false
  const sizeBytes = parseSizeBytes(partition.Size)
  if (sizeBytes < 32 * 1024 ** 2 || sizeBytes > 512 * 1024 ** 2) return false
  const fileSystem = (asString(volume?.FileSystem) ?? '').toUpperCase()
  return fileSystem === '' || fileSystem.includes('FAT')
}

/* ──────────────────────────────── collector ───────────────────────────────── */

export class WindowsDriveCollector implements DriveCollector {
  readonly platform = 'win32'
  readonly tools: Array<{ name: string; available: boolean }>

  constructor() {
    this.tools = [
      { name: 'powershell', available: false },
      { name: 'Get-Disk', available: false },
      { name: 'Get-Partition', available: false },
      { name: 'Get-Volume', available: false },
      { name: 'Win32_DiskDrive', available: false }
    ]
  }

  async collect(): Promise<{ drives: ExternalDrive[]; errors: string[] }> {
    const errors: string[] = []
    const drives: ExternalDrive[] = []

    try {
      const capture = await runCapture('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', POWERSHELL_SCRIPT], {
        timeoutMs: 25_000
      })
      this.tools[0]!.available = capture.exitCode === 0 && !capture.timedOut
      if (capture.exitCode !== 0 || capture.timedOut) {
        errors.push(`powershell failed: ${capture.stderr.trim() || (capture.timedOut ? 'timed out' : `exit ${capture.exitCode}`)}`)
        return { drives: [], errors }
      }

      const payload = parsePayload(capture.stdout)
      if (!payload) {
        errors.push('powershell returned no parsable JSON payload')
        return { drives: [], errors }
      }

      const disks = asArray<RawDisk>(payload['AllDisks'])
      const partitions = asArray<RawPartition>(payload['AllPartitions'])
      const volumes = asArray<RawVolume>(payload['AllVolumes'])
      const diskDrives = asArray<RawDiskDrive>(payload['DiskDrives'])

      this.tools[1]!.available = asBool(payload['DisksOk'])
      this.tools[2]!.available = asBool(payload['PartitionsOk'])
      this.tools[3]!.available = asBool(payload['VolumesOk'])
      this.tools[4]!.available = asBool(payload['DiskDrivesOk'])

      for (const entry of asArray<unknown>(payload['Errors'])) {
        const message = asString(entry)
        if (message) errors.push(`powershell: ${message}`)
      }

      const partitionsByDisk = new Map<number, RawPartition[]>()
      for (const partition of partitions) {
        const diskNumber = asNumber(partition.DiskNumber)
        if (diskNumber === undefined) continue
        const bucket = partitionsByDisk.get(diskNumber)
        if (bucket) bucket.push(partition)
        else partitionsByDisk.set(diskNumber, [partition])
      }

      const volumeByLetter = new Map<string, RawVolume>()
      /** Volumes with no drive letter (EFI, recovery), keyed by disk+partition. */
      const volumeByPartition = new Map<string, RawVolume>()
      /** Last-resort index of letterless volumes by exact byte size. */
      const volumeBySize = new Map<number, RawVolume>()
      for (const volume of volumes) {
        const letter = driveLetter(volume.DriveLetter)
        if (letter) {
          volumeByLetter.set(letter, volume)
          continue
        }
        const diskNumber = asNumber(volume.DiskNumber)
        const partitionNumber = asNumber(volume.PartitionNumber)
        if (diskNumber !== undefined && partitionNumber !== undefined) {
          volumeByPartition.set(`${diskNumber}/${partitionNumber}`, volume)
          continue
        }
        const size = asNumber(volume.Size)
        if (size !== undefined && size > 0 && !volumeBySize.has(size)) volumeBySize.set(size, volume)
      }

      const diskDriveByIndex = new Map<number, RawDiskDrive>()
      for (const diskDrive of diskDrives) {
        const index = asNumber(diskDrive.Index)
        if (index === undefined) continue
        diskDriveByIndex.set(index, diskDrive)
      }

      for (const disk of disks) {
        const number = asNumber(disk.Number)
        if (number === undefined) continue

        const sizeBytes = parseSizeBytes(disk.Size)
        const diskDrive = diskDriveByIndex.get(number)
        const iface = resolveInterface(disk, diskDrive)
        const removable = isRemovable(disk, diskDrive)
        const kind = classifyDriveKind({ interface: iface, removable, sizeBytes, rotational: isRotational(diskDrive) })
        if (!isScannableDisk({ sizeBytes, kind, interface: iface })) continue

        const devicePath = `\\\\.\\PHYSICALDRIVE${number}`
        const built = (partitionsByDisk.get(number) ?? [])
          .map((partition) => this.buildPartition(disk, partition, volumeByLetter, volumeByPartition, volumeBySize))
          .filter((entry): entry is { partition: DrivePartition; indicators: string[] } => entry !== undefined)

        const drive: ExternalDrive = {
          id: driveId('win32', devicePath),
          devicePath,
          model: asString(disk.FriendlyName) ?? asString(diskDrive?.Model),
          vendor: vendorFromPnpDeviceId(asString(diskDrive?.PNPDeviceID)),
          serial: asString(disk.SerialNumber) ?? asString(diskDrive?.SerialNumber),
          kind,
          interface: iface,
          removable,
          sizeBytes,
          partitions: built.map((entry) => entry.partition),
          bootIndicators: [...new Set(built.flatMap((entry) => entry.indicators))],
          notes: []
        }

        if (iface === 'unknown') {
          drive.notes.push('Bus type could not be determined; interface reported as unknown.')
        }
        if (built.length === 0 || (asString(disk.PartitionStyle) ?? '').toLowerCase() === 'raw') {
          drive.notes.push('No partition table detected — the device may be blank or use a whole-disk filesystem.')
        }

        drives.push(drive)
      }
    } catch (error) {
      errors.push(`windows collector failed: ${errorMessage(error)}`)
    }

    return { drives: sortDrives(drives), errors }
  }

  /**
   * Builds one partition row. Windows has no `/dev/`-style node per partition,
   * so `device` is a stable synthetic path (`\\.\PhysicalDrive0\Partition1`)
   * keyed off the identifiers `Get-Partition` actually reports.
   */
  private buildPartition(
    disk: RawDisk,
    partition: RawPartition,
    volumeByLetter: Map<string, RawVolume>,
    volumeByPartition: Map<string, RawVolume>,
    volumeBySize: Map<number, RawVolume>
  ): { partition: DrivePartition; indicators: string[] } | undefined {
    const partitionNumber = asNumber(partition.PartitionNumber)
    const diskNumber = asNumber(partition.DiskNumber) ?? asNumber(disk.Number)
    if (partitionNumber === undefined || diskNumber === undefined) return undefined

    const letter = driveLetter(partition.DriveLetter)
    // A letterless partition (EFI, recovery, an unmounted data volume) has no
    // `Get-Volume` row keyed by drive letter, so fall back to the disk+partition
    // index and then to an exact byte-size match.
    const sizeBytes = parseSizeBytes(partition.Size)
    const volume = letter
      ? volumeByLetter.get(letter)
      : volumeByPartition.get(`${diskNumber}/${partitionNumber}`) ??
        (sizeBytes > 0 ? volumeBySize.get(sizeBytes) : undefined)
    const mountPoint = letter ? `${letter}:` : undefined
    const fileSystem = mapFileSystem(asString(volume?.FileSystem))
    const label = asString(volume?.FileSystemLabel)
    const guid = asString(partition.Guid)
    const type = asString(partition.Type)

    const device = `\\\\.\\PhysicalDrive${diskNumber}\\Partition${partitionNumber}`

    const volumeSize = asNumber(volume?.Size)
    const sizeRemaining = asNumber(volume?.SizeRemaining)
    const usedBytes = volumeSize !== undefined && sizeRemaining !== undefined ? Math.max(0, volumeSize - sizeRemaining) : undefined

    const isEfi = isEfiPartition(partition, volume, letter)
    const isBootPartition = asBool(partition.IsBoot) || (asBool(disk.IsSystem) && letter === 'C')

    const built: DrivePartition = {
      ...emptyPartition(device, 'win32'),
      name: `Partition ${partitionNumber}`,
      label,
      fileSystem,
      partUuid: guid,
      sizeBytes,
      ...deriveUsage(sizeBytes, usedBytes, sizeRemaining),
      mountPoint,
      mountState: normalizeMountState(mountPoint),
      isBootPartition,
      isEfi,
      // MSFT_Partition.IsReadOnly — a write-protected partition is reported as
      // such rather than as writable, which is the one thing a user might act
      // on from this page. Absent on older builds, hence optional.
      readOnly: asBool(partition.IsReadOnly)
    }

    const indicators = deriveBootIndicators({
      device,
      fileSystem,
      mountPoint,
      partType: guid ?? type,
      partLabel: label,
      isEfi,
      isBootPartition
    })

    return { partition: built, indicators }
  }
}
