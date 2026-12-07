import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommandCapture } from '../src/shared/types'

/**
 * Windows drive collector, tested against a captured `Get-Disk` /
 * `Get-Partition` / `Get-Volume` / `Get-CimInstance Win32_DiskDrive` payload.
 * No PowerShell runs and no disk is touched: `runCapture` is mocked.
 */

const runCapture = vi.fn<(command: string, args: string[], options?: unknown) => Promise<CommandCapture>>()

vi.mock('../src/main/exec', () => ({
  runCapture: (command: string, args: string[], options?: unknown) => runCapture(command, args, options)
}))

const { WindowsDriveCollector } = await import('../src/main/drives/windows')

function capture(stdout: string, exitCode = 0): CommandCapture {
  return { command: 'powershell.exe', stdout, stderr: '', exitCode, timedOut: false, durationMs: 12 }
}

/** A USB flash drive, an external USB HDD, and the internal NVMe system disk. */
const FIXTURE = {
  AllDisks: [
    { Number: 1, FriendlyName: 'SanDisk Ultra Fit', SerialNumber: 'SN-FLASH', BusType: 'USB', Size: 16000000000, IsBoot: false, IsSystem: false, PartitionStyle: 'MBR' },
    { Number: 2, FriendlyName: 'Elements 25A2', SerialNumber: 'SN-HDD', BusType: 'USB', Size: 2000000000000, IsBoot: false, IsSystem: false, PartitionStyle: 'GPT' },
    { Number: 0, FriendlyName: 'Samsung SSD 990 PRO', SerialNumber: 'SN-NVME', BusType: 'NVME', Size: 1000000000000, IsBoot: true, IsSystem: true, PartitionStyle: 'GPT' }
  ],
  AllPartitions: [
    { DiskNumber: 1, PartitionNumber: 1, DriveLetter: 'E', Type: 'Basic', Size: 16000000000, IsBoot: false, IsActive: true },
    { DiskNumber: 2, PartitionNumber: 1, DriveLetter: 'F', Type: 'Basic', Size: 2000000000000, IsBoot: false, IsActive: false },
    { DiskNumber: 2, PartitionNumber: 2, DriveLetter: null, Type: 'EFI', Size: 104857600, IsBoot: false, IsActive: false },
    { DiskNumber: 0, PartitionNumber: 1, DriveLetter: 'C', Type: 'Basic', Size: 999000000000, IsBoot: true, IsActive: true },
    { DiskNumber: 0, PartitionNumber: 2, DriveLetter: null, Type: 'EFI', Size: 104857600, IsBoot: false, IsActive: false }
  ],
  AllVolumes: [
    { DriveLetter: 'E', FileSystemLabel: 'PENDRIVE', FileSystem: 'FAT32', Size: 16000000000, SizeRemaining: 12000000000, DriveType: 'Removable' },
    { DriveLetter: 'F', FileSystemLabel: 'BACKUP', FileSystem: 'NTFS', Size: 2000000000000, SizeRemaining: 500000000000, DriveType: 'Fixed' },
    { DriveLetter: 'C', FileSystemLabel: 'Windows', FileSystem: 'NTFS', Size: 999000000000, SizeRemaining: 400000000000, DriveType: 'Fixed' }
  ],
  DiskDrives: [
    { Index: 1, Model: 'SanDisk Ultra Fit USB Device', InterfaceType: 'USB', Size: 16000000000, SerialNumber: 'SN-FLASH', MediaType: 'Removable Media', PNPDeviceID: 'USBSTOR\\DISK&VEN_SANDISK&PROD_ULTRA_FIT&REV_1.00' },
    { Index: 2, Model: 'WD Elements 25A2 USB Device', InterfaceType: 'USB', Size: 2000000000000, SerialNumber: 'SN-HDD', MediaType: 'External Hard Disk Media', PNPDeviceID: 'USBSTOR\\DISK&VEN_WD&PROD_ELEMENTS' },
    { Index: 0, Model: 'Samsung SSD 990 PRO', InterfaceType: 'NVMe', Size: 1000000000000, SerialNumber: 'SN-NVME', MediaType: 'Fixed hard disk media', PNPDeviceID: 'PCI\\VEN_144D&DEV_A80A' }
  ],
  DisksOk: true,
  PartitionsOk: true,
  VolumesOk: true,
  DiskDrivesOk: true
}

beforeEach(() => {
  runCapture.mockReset()
  runCapture.mockResolvedValue(capture(JSON.stringify(FIXTURE)))
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('WindowsDriveCollector', () => {
  it('finds every attached disk', async () => {
    const { drives, errors } = await new WindowsDriveCollector().collect()
    expect(errors).toEqual([])
    expect(drives).toHaveLength(3)
  })

  it('identifies a USB flash drive', async () => {
    const { drives } = await new WindowsDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath.includes('PHYSICALDRIVE1'))
    expect(flash?.kind).toBe('usb-flash')
    expect(flash?.interface).toBe('usb')
    expect(flash?.removable).toBe(true)
    expect(flash?.model).toBe('SanDisk Ultra Fit')
    expect(flash?.vendor).toBe('SANDISK')
    expect(flash?.serial).toBe('SN-FLASH')
    expect(flash?.sizeBytes).toBe(16_000_000_000)
  })

  it('identifies an external USB HDD', async () => {
    const { drives } = await new WindowsDriveCollector().collect()
    const hdd = drives.find((drive) => drive.devicePath.includes('PHYSICALDRIVE2'))
    expect(hdd?.kind).toBe('external-hdd')
    expect(hdd?.removable).toBe(true)
  })

  it('identifies the internal NVMe system disk', async () => {
    const { drives } = await new WindowsDriveCollector().collect()
    const internal = drives.find((drive) => drive.devicePath.includes('PHYSICALDRIVE0'))
    expect(internal?.kind).toBe('internal')
    expect(internal?.interface).toBe('nvme')
    expect(internal?.removable).toBe(false)
  })

  it('maps drive letters to mount points', async () => {
    const { drives } = await new WindowsDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath.includes('PHYSICALDRIVE1'))
    expect(flash?.partitions[0]?.mountPoint).toBe('E:')
    expect(flash?.partitions[0]?.mountState).toBe('mounted')
  })

  it('normalises the filesystem spellings', async () => {
    const { drives } = await new WindowsDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath.includes('PHYSICALDRIVE1'))
    expect(flash?.partitions[0]?.fileSystem).toBe('vfat')
    const hdd = drives.find((drive) => drive.devicePath.includes('PHYSICALDRIVE2'))
    expect(hdd?.partitions[0]?.fileSystem).toBe('ntfs')
  })

  it('computes used and free space from the volume', async () => {
    const { drives } = await new WindowsDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath.includes('PHYSICALDRIVE1'))
    const partition = flash?.partitions[0]
    expect(partition?.freeBytes).toBe(12_000_000_000)
    expect(partition?.usedBytes).toBe(4_000_000_000)
  })

  it('keeps the partition label', async () => {
    const { drives } = await new WindowsDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath.includes('PHYSICALDRIVE1'))
    expect(flash?.partitions[0]?.label).toBe('PENDRIVE')
  })

  it('flags an EFI partition with no drive letter', async () => {
    const { drives } = await new WindowsDriveCollector().collect()
    const internal = drives.find((drive) => drive.devicePath.includes('PHYSICALDRIVE0'))
    const efi = internal?.partitions.find((partition) => partition.isEfi)
    expect(efi).toBeDefined()
    expect(efi?.mountPoint).toBeUndefined()
    expect(efi?.mountState).toBe('not-mounted')
    // An EFI partition has no drive letter, so Get-Volume reports nothing for
    // it and the filesystem stays unknown. That is accurate, not a gap.
    expect(efi?.fileSystem).toBeUndefined()
  })

  it('reports the filesystem of an EFI partition that does have a volume', async () => {
    runCapture.mockResolvedValue(
      capture(
        JSON.stringify({
          AllDisks: [{ Number: 3, FriendlyName: 'Stick', BusType: 'USB', Size: 8000000000, IsBoot: false, IsSystem: false }],
          AllPartitions: [{ DiskNumber: 3, PartitionNumber: 1, DriveLetter: null, Type: 'EFI', Size: 104857600, IsBoot: false }],
          AllVolumes: [{ DriveLetter: null, FileSystemLabel: 'EFI', FileSystem: 'FAT32', Size: 104857600, SizeRemaining: 104857600 }],
          DiskDrives: [{ Index: 3, Model: 'Stick', InterfaceType: 'USB', MediaType: 'Removable Media' }],
          DisksOk: true,
          PartitionsOk: true,
          VolumesOk: true,
          DiskDrivesOk: true
        })
      )
    )
    const { drives } = await new WindowsDriveCollector().collect()
    const efi = drives[0]?.partitions.find((partition) => partition.isEfi)
    expect(efi?.fileSystem).toBe('vfat')
  })

  it('flags the boot partition', async () => {
    const { drives } = await new WindowsDriveCollector().collect()
    const internal = drives.find((drive) => drive.devicePath.includes('PHYSICALDRIVE0'))
    expect(internal?.partitions.some((partition) => partition.isBootPartition)).toBe(true)
  })

  it('reports boot indicators for the system disk', async () => {
    const { drives } = await new WindowsDriveCollector().collect()
    const internal = drives.find((drive) => drive.devicePath.includes('PHYSICALDRIVE0'))
    expect(internal?.bootIndicators.some((indicator) => /EFI/i.test(indicator))).toBe(true)
  })

  it('sorts removable devices ahead of internal disks', async () => {
    const { drives } = await new WindowsDriveCollector().collect()
    expect(drives[0]?.removable).toBe(true)
    expect(drives.at(-1)?.kind).toBe('internal')
  })

  it('reports every tool as available when PowerShell succeeds', async () => {
    const collector = new WindowsDriveCollector()
    await collector.collect()
    expect(collector.tools.every((tool) => tool.available)).toBe(true)
  })

  it('handles a single object where PowerShell omitted the array', async () => {
    // ConvertTo-Json emits a bare object, not a one-element array, for one row.
    runCapture.mockResolvedValue(
      capture(
        JSON.stringify({
          AllDisks: { Number: 1, FriendlyName: 'Solo Stick', BusType: 'USB', Size: 8000000000, IsBoot: false, IsSystem: false },
          AllPartitions: { DiskNumber: 1, PartitionNumber: 1, DriveLetter: 'G', Type: 'Basic', Size: 8000000000 },
          AllVolumes: { DriveLetter: 'G', FileSystemLabel: 'SOLO', FileSystem: 'exFAT', Size: 8000000000, SizeRemaining: 8000000000 },
          DiskDrives: { Index: 1, Model: 'Solo Stick', InterfaceType: 'USB', MediaType: 'Removable Media' },
          DisksOk: true,
          PartitionsOk: true,
          VolumesOk: true,
          DiskDrivesOk: true
        })
      )
    )
    const { drives, errors } = await new WindowsDriveCollector().collect()
    expect(errors).toEqual([])
    expect(drives).toHaveLength(1)
    expect(drives[0]?.model).toBe('Solo Stick')
    expect(drives[0]?.partitions[0]?.fileSystem).toBe('exfat')
  })
})

describe('WindowsDriveCollector — failure modes', () => {
  it('reports an error and no drives when PowerShell fails', async () => {
    runCapture.mockResolvedValue({
      command: 'powershell.exe', stdout: '', stderr: 'Access denied', exitCode: 1, timedOut: false, durationMs: 5
    })
    const { drives, errors } = await new WindowsDriveCollector().collect()
    expect(drives).toEqual([])
    expect(errors[0]).toMatch(/powershell failed/)
    expect(errors[0]).toContain('Access denied')
  })

  it('reports a timeout distinctly', async () => {
    runCapture.mockResolvedValue({
      command: 'powershell.exe', stdout: '', stderr: '', exitCode: null, timedOut: true, durationMs: 25_000
    })
    const { errors } = await new WindowsDriveCollector().collect()
    expect(errors[0]).toMatch(/timed out/)
  })

  it('reports unparsable output instead of throwing', async () => {
    runCapture.mockResolvedValue(capture('this is not json at all'))
    const { drives, errors } = await new WindowsDriveCollector().collect()
    expect(drives).toEqual([])
    expect(errors[0]).toMatch(/no parsable JSON/)
  })

  it('tolerates a payload with no disks', async () => {
    runCapture.mockResolvedValue(capture(JSON.stringify({ DisksOk: true, PartitionsOk: true, VolumesOk: true, DiskDrivesOk: true })))
    const { drives, errors } = await new WindowsDriveCollector().collect()
    expect(drives).toEqual([])
    expect(errors).toEqual([])
  })

  it('never throws when runCapture rejects', async () => {
    runCapture.mockRejectedValue(new Error('spawn failed'))
    await expect(new WindowsDriveCollector().collect()).resolves.toBeDefined()
  })

  it('marks a failed query as unavailable and records its message', async () => {
    runCapture.mockResolvedValue(
      capture(
        JSON.stringify({
          AllDisks: [{ Number: 1, FriendlyName: 'Stick', BusType: 'USB', Size: 8000000000, IsBoot: false, IsSystem: false }],
          AllPartitions: [],
          AllVolumes: [],
          DiskDrives: [],
          DisksOk: true,
          PartitionsOk: true,
          VolumesOk: false,
          DiskDrivesOk: false,
          Errors: ['Get-Volume: not supported on this edition']
        })
      )
    )
    const collector = new WindowsDriveCollector()
    const { drives, errors } = await collector.collect()
    // The disk is still reported from the queries that did work.
    expect(drives).toHaveLength(1)
    expect(collector.tools[3]?.available).toBe(false)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('Get-Volume: not supported')
  })

  it('still reports a drive when every optional query fails', async () => {
    runCapture.mockResolvedValue(
      capture(
        JSON.stringify({
          AllDisks: [{ Number: 1, FriendlyName: 'Stick', BusType: 'USB', Size: 8000000000, IsBoot: false, IsSystem: false }],
          AllPartitions: [],
          AllVolumes: [],
          DiskDrives: [],
          DisksOk: true,
          PartitionsOk: false,
          VolumesOk: false,
          DiskDrivesOk: false,
          Errors: ['Get-Partition failed', 'Get-Volume failed', 'Win32_DiskDrive failed']
        })
      )
    )
    const { drives, errors } = await new WindowsDriveCollector().collect()
    expect(drives).toHaveLength(1)
    expect(drives[0]?.partitions).toEqual([])
    expect(errors).toHaveLength(3)
  })
})

[executed on device: LinuxMint (07d26072-608d-4638-ab1d-0e014f155998)]