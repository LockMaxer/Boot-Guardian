import { runCapture } from '../exec'
import type { CommandCapture, ExternalDrive, DrivePartition } from '../../shared/types'
import {
  classifyDriveKind,
  deriveBootIndicators,
  deriveUsage,
  driveId,
  firstMountPoint,
  normalizeFileSystem,
  normalizeInterface,
  normalizeMountState,
  parseFindmntPairs,
  parseLsblkJson,
  parseSizeBytes,
  sortDrives,
  toBool,
  type LsblkNode
} from './parse'
import { readDiskAttributes } from './sysfs'
import type { DriveCollector } from './types'

const LSBLK_COLUMNS = [
  'NAME',
  'PATH',
  'SIZE',
  'TYPE',
  'FSTYPE',
  'MOUNTPOINT',
  'MOUNTPOINTS',
  'MODEL',
  'SERIAL',
  'RM',
  'RO',
  'ROTA',
  'LOG-SEC',
  'PHY-SEC',
  'UUID',
  'PARTUUID',
  'PARTTYPE',
  'PARTLABEL',
  'PKNAME'
].join(',')

/** Block-device types that are never physical storage. */
const SKIP_TYPES = new Set(['loop', 'ram', 'zram', 'rom', 'dm', 'md', 'crypt', 'lvm'])

interface MountRow {
  source: string
  target: string
  fstype: string
  size: string
  used: string
  avail: string
  /** Raw findmnt OPTIONS, e.g. "ro,nosuid,nodev,relatime". */
  options: string
}

function parseMountRows(raw: string): MountRow[] {
  return parseFindmntPairs(raw).map((row) => ({
    source: row['SOURCE'] ?? '',
    target: row['TARGET'] ?? '',
    fstype: row['FSTYPE'] ?? '',
    size: row['SIZE'] ?? '',
    used: row['USED'] ?? '',
    avail: row['AVAIL'] ?? '',
    options: row['OPTIONS'] ?? ''
  }))
}

/**
 * True when the mount itself is read-only.
 *
 * This is a different fact from the block device's own RO flag: a writable
 * device can be mounted `ro` (a live-boot medium, a deliberately protected
 * volume, or one mounted with `errors=remount-ro` after a fault). A real
 * pendrive in this configuration reports device RO=0 and mount ro, so checking
 * only lsblk said "writable" about a partition that cannot be written.
 */
function mountIsReadOnly(options: string): boolean {
  // Match a standalone `ro` option only: `relatime`, `errors=remount-ro` and
  // friends must not count.
  return /(^|,)ro(,|$)/.test(options)
}

/**
 * Infers the bus from the kernel device name when `udevadm` cannot tell us.
 *
 * The name is assigned by the driver, so it is a reliable signal even with no
 * udev database: `nvme0n1` is NVMe, `mmcblk0` is an SD/eMMC card, `vdX` is
 * virtio, and `sdX`/`hdX` is SCSI/ATA. Only `sdX` is genuinely ambiguous — it
 * covers both internal SATA disks and USB sticks — and there the removable
 * flag is what separates them.
 */
function interfaceFromDeviceName(name: string, removable: boolean): string {
  const device = name.trim().toLowerCase()
  if (device.startsWith('nvme')) return 'nvme'
  if (device.startsWith('mmcblk')) return 'sd'
  if (device.startsWith('vd')) return 'virtual'
  if (device.startsWith('hd')) return 'sata'
  if (device.startsWith('sd')) return removable ? 'usb' : 'sata'
  return removable ? 'usb' : 'sata'
}

async function udevBus(devicePath: string): Promise<string | undefined> {
  let result: CommandCapture
  try {
    result = await runCapture('udevadm', ['info', '--query=property', `--name=${devicePath}`], { timeoutMs: 4_000 })
  } catch {
    return undefined
  }
  if (result.exitCode !== 0) return undefined
  for (const line of result.stdout.split(/\r?\n/)) {
    const match = /^ID_BUS=(.*)$/.exec(line.trim())
    if (match) return (match[1] as string).toLowerCase()
  }
  return undefined
}

/**
 * Linux collector.
 *
 * Data sources, all read-only:
 *  - `lsblk -b -J`      → device tree, sizes, filesystems, partition types
 *  - `findmnt -P -n`    → mount points and used/available space
 *  - `/sys/block/...`   → removable/rotational flags, model, serial, sectors
 *  - `udevadm info`     → bus type (usb / mmc / ata / nvme), best effort
 *
 * `udevadm` failing is expected inside a sandbox; the collector then reports
 * the bus as unknown and still returns everything else.
 */
export class LinuxDriveCollector implements DriveCollector {
  readonly platform = 'linux'
  tools = [
    { name: 'lsblk', available: false },
    { name: 'findmnt', available: false },
    { name: 'udevadm', available: false },
    { name: 'sysfs', available: false }
  ]

  async collect(): Promise<{ drives: ExternalDrive[]; errors: string[] }> {
    try {
      return await this.collectInner()
    } catch (error) {
      // `runCapture` resolves rather than rejects, but a collector must still
      // never throw: the UI shows whatever was gathered plus this message.
      return { drives: [], errors: [`linux collector failed: ${error instanceof Error ? error.message : String(error)}`] }
    }
  }

  private async collectInner(): Promise<{ drives: ExternalDrive[]; errors: string[] }> {
    const errors: string[] = []

    const lsblk = await runCapture('lsblk', ['-b', '-J', '-o', LSBLK_COLUMNS], { timeoutMs: 12_000 })
    this.tools[0]!.available = lsblk.exitCode === 0
    if (lsblk.exitCode !== 0) {
      errors.push(`lsblk failed: ${lsblk.stderr.trim() || `exit ${lsblk.exitCode}`}`)
    }

    const findmnt = await runCapture('findmnt', ['-P', '-n', '-o', 'SOURCE,TARGET,FSTYPE,SIZE,USED,AVAIL,OPTIONS'], { timeoutMs: 12_000 })
    this.tools[1]!.available = findmnt.exitCode === 0
    if (findmnt.exitCode !== 0) {
      errors.push(`findmnt failed: ${findmnt.stderr.trim() || `exit ${findmnt.exitCode}`}`)
    }

    // A successful exit with unparsable JSON is still a failure: without the
    // device tree there is nothing to report, and saying nothing would look
    // identical to "no disks attached".
    let nodes: ReturnType<typeof parseLsblkJson> = []
    if (lsblk.exitCode === 0) {
      nodes = parseLsblkJson(lsblk.stdout)
      if (nodes.length === 0 && lsblk.stdout.trim().length > 0) {
        errors.push('lsblk returned no parsable device tree')
        this.tools[0]!.available = false
      }
    }

    // Probe sysfs with a path that cannot exist, purely to confirm the tree is
    // readable. A missing device returns undefined attributes, not an error; a
    // throw (EACCES in a sandbox) simply means "unknown", never a failure.
    let sysfsProbe: Awaited<ReturnType<typeof readDiskAttributes>> | undefined
    try {
      sysfsProbe = await readDiskAttributes('bootguardian-sysfs-probe')
    } catch {
      sysfsProbe = undefined
    }
    this.tools[3]!.available = sysfsProbe !== undefined

    const mountRows = parseMountRows(findmnt.stdout)
    const mountBySource = new Map(mountRows.map((row) => [row.source, row]))

    const drives: ExternalDrive[] = []

    for (const node of nodes) {
      const type = (node.type ?? '').toLowerCase()
      if (SKIP_TYPES.has(type)) continue
      const name = node.name ?? ''
      const devicePath = node.path ?? (name ? `/dev/${name}` : '')
      if (!devicePath) continue

      const sizeBytes = parseSizeBytes(node.size)
      if (sizeBytes <= 0) continue

      // sysfs reads can fail outright (EACCES inside a sandbox, a device removed
      // mid-scan). A failure must degrade to "no extra attributes", never abort
      // the whole scan.
      let attrs: Awaited<ReturnType<typeof readDiskAttributes>> = { removable: false }
      try {
        attrs = await readDiskAttributes(name)
      } catch {
        attrs = { removable: false }
      }
      const bus = await udevBus(devicePath)
      if (bus) this.tools[2]!.available = true

      const removable = toBool(node.rm) || attrs.removable || bus === 'usb' || bus === 'mmc'
      // `udevadm` is the only source of the real bus, and it is unavailable in
      // plenty of legitimate environments (containers, hardened hosts). Rather
      // than guessing `sata` for everything, fall back to the kernel device
      // name, which encodes the driver: `nvme0n1`, `mmcblk0`, `vdX`, `sdX`.
      const iface = normalizeInterface(bus ?? interfaceFromDeviceName(name, removable))
      const kind = classifyDriveKind({
        interface: iface,
        removable,
        sizeBytes,
        // `lsblk -b -J` reports ROTA directly; sysfs is the fallback when the
        // flag is absent from the JSON (older lsblk, or a filtered -o list).
        rotational: node.rota !== undefined ? toBool(node.rota) : attrs.rotational,
        busHint: bus
      })

      const partitions: DrivePartition[] = []
      for (const child of node.children ?? []) {
        const childType = (child.type ?? '').toLowerCase()
        if (childType !== 'part' && childType !== 'crypt' && childType !== 'lvm') continue
        const childPath = child.path ?? (child.name ? `/dev/${child.name}` : '')
        if (!childPath) continue
        partitions.push(this.buildPartition(child, childPath, mountBySource))
      }

      const drive: ExternalDrive = {
        id: driveId('linux', devicePath),
        devicePath,
        model: node.model?.trim() || attrs.model?.trim() || undefined,
        vendor: node.vendor?.trim() || attrs.vendor?.trim() || undefined,
        serial: node.serial?.trim() || attrs.serial?.trim() || undefined,
        revision: node.rev?.trim() || undefined,
        kind,
        interface: iface,
        removable,
        sizeBytes,
        logicalSectorSize: attrs.logicalBlockSize ?? (node['log-sec'] !== undefined ? Number(node['log-sec']) : undefined),
        physicalSectorSize: attrs.physicalBlockSize ?? (node['phy-sec'] !== undefined ? Number(node['phy-sec']) : undefined),
        partitions,
        bootIndicators: this.deriveDriveBootIndicators(node, partitions),
        notes: []
      }

      if (!bus) drive.notes.push('Bus type could not be determined (udevadm unavailable); interface inferred.')
      if (partitions.length === 0) drive.notes.push('No partition table detected — the device may be blank or use a whole-disk filesystem.')

      drives.push(drive)
    }

    return { drives: sortDrives(drives), errors }
  }

  private buildPartition(node: LsblkNode, devicePath: string, mountBySource: Map<string, MountRow>): DrivePartition {
    const mountPoint = firstMountPoint(node)
    const mountRow = mountBySource.get(devicePath)
    const fileSystem = normalizeFileSystem(node.fstype)
    const isEfi =
      (node.parttype ?? '').toLowerCase() === 'c12a7328-f81f-11d2-ba4b-00a0c93ec93b' ||
      (node.partlabel ?? '').toLowerCase().includes('efi') ||
      (fileSystem === 'vfat' && (mountPoint ?? '').startsWith('/boot/efi'))

    const partition: DrivePartition = {
      id: driveId('linux', devicePath),
      device: devicePath,
      name: node.name,
      label: node.partlabel?.trim() || undefined,
      fileSystem,
      uuid: node.uuid?.trim() || undefined,
      partUuid: node.partuuid?.trim() || undefined,
      sizeBytes: parseSizeBytes(node.size),
      ...deriveUsage(parseSizeBytes(node.size), mountRow ? parseSizeBytes(mountRow.used) : undefined, mountRow ? parseSizeBytes(mountRow.avail) : undefined),
      mountPoint,
      mountState: normalizeMountState(mountPoint),
      isBootPartition: (node.parttype ?? '').toLowerCase() === 'c12a7328-f81f-11d2-ba4b-00a0c93ec93b' && mountPoint === '/boot/efi',
      isEfi,
      // Read-only is the OR of two independent facts: the block device's own
      // RO flag (lsblk) and whether this mount is `ro` (findmnt OPTIONS). Both
      // were previously reported as a hardcoded `false`, so a write-protected
      // device and a read-only mount both looked writable.
      //
      // `undefined` only when neither source said anything — never a guess that
      // the partition is writable.
      readOnly:
        node.ro !== undefined || mountRow !== undefined
          ? (node.ro !== undefined && toBool(node.ro)) || (mountRow !== undefined && mountIsReadOnly(mountRow.options))
          : undefined
    }

    return partition
  }

  private deriveDriveBootIndicators(node: LsblkNode, partitions: DrivePartition[]): string[] {
    const indicators: string[] = []
    for (const partition of partitions) {
      const child = (node.children ?? []).find((c) => (c.path ?? (c.name ? `/dev/${c.name}` : '')) === partition.device)
      indicators.push(
        ...deriveBootIndicators({
          device: partition.device,
          fileSystem: partition.fileSystem,
          mountPoint: partition.mountPoint,
          partType: child?.parttype ?? undefined,
          partLabel: child?.partlabel ?? undefined,
          isEfi: partition.isEfi,
          isBootPartition: partition.isBootPartition
        })
      )
    }
    return [...new Set(indicators)]
  }
}