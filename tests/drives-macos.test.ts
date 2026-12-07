import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommandCapture } from '../src/shared/types'

/**
 * macOS drive collector, tested against captured `diskutil list -plist`,
 * `diskutil info -plist` and `df -k -P` output. No diskutil runs and no disk is
 * touched: `runCapture` is mocked.
 */

const runCapture = vi.fn<(command: string, args: string[], options?: unknown) => Promise<CommandCapture>>()

vi.mock('../src/main/exec', () => ({
  runCapture: (command: string, args: string[], options?: unknown) => runCapture(command, args, options)
}))

const { MacOsDriveCollector } = await import('../src/main/drives/macos')

function capture(stdout: string, exitCode = 0): CommandCapture {
  return { command: 'diskutil', stdout, stderr: '', exitCode, timedOut: false, durationMs: 10 }
}

/** `diskutil list -plist` for a USB stick (disk4) plus the internal APFS disk. */
const LIST_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>AllDisks</key>
  <array>
    <string>disk4</string>
    <string>disk0</string>
  </array>
  <key>AllDisksAndPartitions</key>
  <array>
    <dict>
      <key>DeviceIdentifier</key>
      <string>disk4</string>
      <key>Partitions</key>
      <array>
        <dict>
          <key>DeviceIdentifier</key>
          <string>disk4s1</string>
          <key>Size</key>
          <integer>8000000000</integer>
          <key>Content</key>
          <string>DOS_FAT_32</string>
        </dict>
      </array>
    </dict>
    <dict>
      <key>DeviceIdentifier</key>
      <string>disk0</string>
      <key>Partitions</key>
      <array>
        <dict>
          <key>DeviceIdentifier</key>
          <string>disk0s1</string>
          <key>Size</key>
          <integer>1000000000</integer>
          <key>Content</key>
          <string>EFI</string>
        </dict>
        <dict>
          <key>DeviceIdentifier</key>
          <string>disk0s2</string>
          <key>Size</key>
          <integer>499000000000</integer>
          <key>Content</key>
          <string>Apple_APFS</string>
        </dict>
      </array>
    </dict>
  </array>
  <key>WholeDisks</key>
  <array>
    <string>disk4</string>
    <string>disk0</string>
  </array>
</dict>
</plist>`

function infoPlist(fields: Record<string, string | number | boolean>): string {
  const body = Object.entries(fields)
    .map(([key, value]) => {
      // Booleans are self-closing elements; they take no text content.
      if (typeof value === 'boolean') return `  <key>${key}</key>\n  <${value ? 'true' : 'false'}/>`
      const tag = typeof value === 'number' ? 'integer' : 'string'
      return `  <key>${key}</key>\n  <${tag}>${value}</${tag}>`
    })
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n${body}\n</dict>\n</plist>`
}

const INFO = {
  disk4: infoPlist({
    DeviceIdentifier: 'disk4',
    DeviceNode: '/dev/disk4',
    DeviceMediaName: 'Ultra Fit',
    DeviceModel: 'Ultra Fit',
    MediaName: 'Ultra Fit',
    Size: 16000000000,
    RemovableMedia: true,
    SolidState: true,
    BusProtocol: 'USB',
    VolumeName: 'PENDRIVE',
    MountPoint: '/Volumes/PENDRIVE',
    FilesystemType: 'MS-DOS FAT32',
    FilesystemName: 'msdos',
    VolumeUUID: 'UUID-FLASH',
    PartitionMapType: 'FDisk_partition_scheme',
    Content: 'DOS_FAT_32'
  }),
  'disk4s1': infoPlist({
    DeviceIdentifier: 'disk4s1',
    DeviceNode: '/dev/disk4s1',
    Size: 8000000000,
    Content: 'DOS_FAT_32',
    VolumeName: 'PENDRIVE',
    MountPoint: '/Volumes/PENDRIVE',
    FilesystemType: 'MS-DOS FAT32',
    VolumeUUID: 'UUID-FLASH',
    PartitionUUID: 'PART-UUID-FLASH'
  }),
  disk0: infoPlist({
    DeviceIdentifier: 'disk0',
    DeviceNode: '/dev/disk0',
    DeviceMediaName: 'APPLE SSD AP0512M',
    Size: 500000000000,
    RemovableMedia: false,
    SolidState: true,
    BusProtocol: 'Apple Fabric',
    MountPoint: '/',
    VolumeName: 'Macintosh HD',
    FilesystemType: 'APFS',
    PartitionMapType: 'GUID_partition_scheme',
    Content: 'Apple_APFS'
  }),
  'disk0s1': infoPlist({
    DeviceIdentifier: 'disk0s1',
    DeviceNode: '/dev/disk0s1',
    Size: 1000000000,
    Content: 'EFI',
    PartitionUUID: 'PART-UUID-EFI'
  }),
  'disk0s2': infoPlist({
    DeviceIdentifier: 'disk0s2',
    DeviceNode: '/dev/disk0s2',
    Size: 499000000000,
    Content: 'Apple_APFS',
    VolumeName: 'Macintosh HD',
    MountPoint: '/',
    FilesystemType: 'APFS',
    VolumeUUID: 'UUID-APFS'
  })
}

const DF_OUTPUT = `Filesystem    1024-blocks      Used Available Capacity  Mounted on
/dev/disk4s1     7812500    117188   7695312       2% /Volumes/PENDRIVE
/dev/disk0s2  488000000 120000000 368000000      25% /
map file://                           976         976         0     100% /map
`

function mockRun(): void {
  runCapture.mockImplementation((command: string, args: string[]) => {
    if (command === 'diskutil' && args[0] === 'list') return Promise.resolve(capture(LIST_PLIST))
    if (command === 'diskutil' && args[0] === 'info') {
      const identifier = args[2] ?? ''
      const body = INFO[identifier as keyof typeof INFO]
      return Promise.resolve(body ? capture(body) : capture('', 1))
    }
    if (command === 'df') return Promise.resolve(capture(DF_OUTPUT))
    return Promise.resolve(capture('', 127))
  })
}

beforeEach(() => {
  runCapture.mockReset()
  mockRun()
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('MacOsDriveCollector', () => {
  it('finds both disks', async () => {
    const { drives, errors } = await new MacOsDriveCollector().collect()
    expect(errors).toEqual([])
    expect(drives).toHaveLength(2)
  })

  it('identifies the USB flash drive', async () => {
    const { drives } = await new MacOsDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath === '/dev/disk4')
    expect(flash?.kind).toBe('usb-flash')
    expect(flash?.interface).toBe('usb')
    expect(flash?.removable).toBe(true)
    expect(flash?.model).toBe('Ultra Fit')
    expect(flash?.sizeBytes).toBe(16_000_000_000)
  })

  it('identifies the internal SSD', async () => {
    const { drives } = await new MacOsDriveCollector().collect()
    const internal = drives.find((drive) => drive.devicePath === '/dev/disk0')
    expect(internal?.kind).toBe('internal')
    expect(internal?.removable).toBe(false)
    expect(internal?.interface).toBe('sata')
  })

  it('sorts the removable device ahead of the internal disk', async () => {
    const { drives } = await new MacOsDriveCollector().collect()
    expect(drives[0]?.devicePath).toBe('/dev/disk4')
  })

  it('reads the partition filesystem, label and mount point', async () => {
    const { drives } = await new MacOsDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath === '/dev/disk4')
    const partition = flash?.partitions[0]
    expect(partition?.device).toBe('/dev/disk4s1')
    expect(partition?.fileSystem).toBe('vfat')
    expect(partition?.label).toBe('PENDRIVE')
    expect(partition?.mountPoint).toBe('/Volumes/PENDRIVE')
    expect(partition?.mountState).toBe('mounted')
  })

  it('computes used and free space from df', async () => {
    const { drives } = await new MacOsDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath === '/dev/disk4')
    const partition = flash?.partitions[0]
    // df reports 1024-byte blocks: 7812500 * 1024 total, 117188 * 1024 used.
    expect(partition?.freeBytes).toBe(7_695_312 * 1024)
    expect(partition?.usedBytes).toBe(117_188 * 1024)
  })

  it('keeps the partition UUID', async () => {
    const { drives } = await new MacOsDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath === '/dev/disk4')
    expect(flash?.partitions[0]?.partUuid).toBe('PART-UUID-FLASH')
    expect(flash?.partitions[0]?.uuid).toBe('UUID-FLASH')
  })

  it('flags the EFI partition on the internal disk', async () => {
    const { drives } = await new MacOsDriveCollector().collect()
    const internal = drives.find((drive) => drive.devicePath === '/dev/disk0')
    const efi = internal?.partitions.find((partition) => partition.isEfi)
    expect(efi).toBeDefined()
    expect(efi?.mountState).toBe('not-mounted')
    expect(efi?.sizeBytes).toBe(1_000_000_000)
  })

  it('flags the volume mounted at / as the active boot partition', async () => {
    const { drives } = await new MacOsDriveCollector().collect()
    const internal = drives.find((drive) => drive.devicePath === '/dev/disk0')
    expect(internal?.partitions.some((partition) => partition.isBootPartition)).toBe(true)
    expect(internal?.bootIndicators.some((indicator) => /active boot/i.test(indicator))).toBe(true)
  })

  it('reports boot indicators for the removable device', async () => {
    const { drives } = await new MacOsDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath === '/dev/disk4')
    expect(flash?.bootIndicators.some((indicator) => /FAT32|bootable/i.test(indicator))).toBe(true)
  })

  it('reports every tool as available when diskutil succeeds', async () => {
    const collector = new MacOsDriveCollector()
    await collector.collect()
    expect(collector.tools[0]?.available).toBe(true)
    expect(collector.tools[2]?.available).toBe(true)
  })
})

describe('MacOsDriveCollector — failure modes', () => {
  it('reports an error and no drives when diskutil list fails', async () => {
    runCapture.mockImplementation((command: string, args: string[]) => {
      if (command === 'diskutil' && args[0] === 'list') {
        return Promise.resolve({ command, stdout: '', stderr: 'diskutil: not found', exitCode: 1, timedOut: false, durationMs: 3 })
      }
      return Promise.resolve(capture('', 127))
    })
    const { drives, errors } = await new MacOsDriveCollector().collect()
    expect(drives).toEqual([])
    expect(errors[0]).toMatch(/diskutil list failed/)
    expect(errors[0]).toContain('not found')
  })

  it('reports a timeout distinctly', async () => {
    runCapture.mockImplementation((command: string, args: string[]) => {
      if (command === 'diskutil' && args[0] === 'list') {
        return Promise.resolve({ command, stdout: '', stderr: '', exitCode: null, timedOut: true, durationMs: 20_000 })
      }
      return Promise.resolve(capture('', 127))
    })
    const { errors } = await new MacOsDriveCollector().collect()
    expect(errors[0]).toMatch(/timed out/)
  })

  it('survives a malformed plist without throwing', async () => {
    runCapture.mockImplementation((command: string, args: string[]) => {
      if (command === 'diskutil' && args[0] === 'list') return Promise.resolve(capture('<plist><dict><key>oops'))
      return Promise.resolve(capture('', 127))
    })
    await expect(new MacOsDriveCollector().collect()).resolves.toBeDefined()
  })

  it('still reports the disks it could read when one diskutil info fails', async () => {
    runCapture.mockImplementation((command: string, args: string[]) => {
      if (command === 'diskutil' && args[0] === 'list') return Promise.resolve(capture(LIST_PLIST))
      if (command === 'diskutil' && args[0] === 'info') {
        const identifier = args[2] ?? ''
        // Only the internal disk fails; the flash drive still resolves.
        if (identifier.startsWith('disk0')) return Promise.resolve(capture('', 1))
        const body = INFO[identifier as keyof typeof INFO]
        return Promise.resolve(body ? capture(body) : capture('', 1))
      }
      return Promise.resolve(capture('', 127))
    })
    const { drives, errors } = await new MacOsDriveCollector().collect()
    expect(drives.some((drive) => drive.devicePath === '/dev/disk4')).toBe(true)
    expect(errors.length).toBeGreaterThan(0)
  })

  it('tolerates a missing df', async () => {
    runCapture.mockImplementation((command: string, args: string[]) => {
      if (command === 'diskutil' && args[0] === 'list') return Promise.resolve(capture(LIST_PLIST))
      if (command === 'diskutil' && args[0] === 'info') {
        const body = INFO[(args[2] ?? '') as keyof typeof INFO]
        return Promise.resolve(body ? capture(body) : capture('', 1))
      }
      return Promise.resolve({ command, stdout: '', stderr: 'df: not found', exitCode: 127, timedOut: false, durationMs: 2 })
    })
    const { drives, errors } = await new MacOsDriveCollector().collect()
    // Drives are still reported; only used/free space is missing.
    expect(drives).toHaveLength(2)
    expect(errors.some((error) => /df/.test(error))).toBe(true)
    expect(drives[0]?.partitions[0]?.usedBytes).toBeUndefined()
  })

  it('never throws when runCapture rejects', async () => {
    runCapture.mockRejectedValue(new Error('spawn failed'))
    await expect(new MacOsDriveCollector().collect()).resolves.toBeDefined()
  })

  it('handles an empty disk list', async () => {
    runCapture.mockImplementation((command: string, args: string[]) => {
      if (command === 'diskutil' && args[0] === 'list') {
        return Promise.resolve(capture('<?xml version="1.0"?><plist version="1.0"><dict><key>AllDisks</key><array/></dict></plist>'))
      }
      if (command === 'df') return Promise.resolve(capture('Filesystem    1024-blocks\n'))
      return Promise.resolve(capture('', 127))
    })
    const { drives, errors } = await new MacOsDriveCollector().collect()
    expect(drives).toEqual([])
    expect(errors).toEqual([])
  })
})

[executed on device: LinuxMint (07d26072-608d-4638-ab1d-0e014f155998)]