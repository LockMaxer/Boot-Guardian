import { describe, expect, it } from 'vitest'
import {
  classifyDriveKind,
  deriveBootIndicators,
  deriveUsage,
  driveId,
  emptyPartition,
  firstMountPoint,
  GPT_TYPE_GUIDS,
  isScannableDisk,
  MBR_TYPE_BYTES,
  normalizeFileSystem,
  normalizeInterface,
  normalizeMountState,
  parseFindmntPairs,
  parseKeyValueDump,
  parseLsblkJson,
  parseSizeBytes,
  sortDrives,
  toBool,
  formatBytes
} from '../src/main/drives/parse'
import type { ExternalDrive } from '../src/shared/types'

/**
 * Drive-collection parsing, tested against fixtures. No test here touches a
 * real block device: every input is a captured command output or a literal.
 */

const EFI_GUID = 'c12a7328-f81f-11d2-ba4b-00a0c93ec93b'

function drive(overrides: Partial<ExternalDrive> = {}): ExternalDrive {
  return {
    id: 'linux:/dev/sdb',
    devicePath: '/dev/sdb',
    kind: 'usb-flash',
    interface: 'usb',
    removable: true,
    sizeBytes: 16_000_000_000,
    partitions: [],
    bootIndicators: [],
    notes: [],
    ...overrides
  }
}

describe('parseSizeBytes', () => {
  it('parses lsblk -b byte counts', () => {
    expect(parseSizeBytes(16_000_000_000)).toBe(16_000_000_000)
    expect(parseSizeBytes('16000000000')).toBe(16_000_000_000)
  })

  it('parses human-readable sizes', () => {
    expect(parseSizeBytes('1.5T')).toBe(Math.trunc(1.5 * 1024 ** 4))
    expect(parseSizeBytes('512M')).toBe(512 * 1024 ** 2)
    expect(parseSizeBytes('976762584K')).toBe(976_762_584 * 1024)
  })

  it('returns 0 rather than throwing on junk', () => {
    for (const junk of ['', '   ', 'nonsense', null, undefined, Number.NaN, -1]) {
      expect(parseSizeBytes(junk as string | number | null | undefined)).toBe(0)
    }
  })
})

describe('formatBytes re-export', () => {
  it('is the same implementation the renderer uses', () => {
    expect(formatBytes(16_000_000_000)).toBe('14.9 GB')
  })
})

describe('normalizeFileSystem', () => {
  it('collapses the FAT family to vfat', () => {
    for (const raw of ['vfat', 'FAT', 'fat12', 'fat16', 'FAT32', 'msdos']) {
      expect(normalizeFileSystem(raw)).toBe('vfat')
    }
  })

  it('maps the common Linux filesystems', () => {
    expect(normalizeFileSystem('ext4')).toBe('ext4')
    expect(normalizeFileSystem('EXT4')).toBe('ext4')
    expect(normalizeFileSystem('btrfs')).toBe('btrfs')
    expect(normalizeFileSystem('xfs')).toBe('xfs')
    expect(normalizeFileSystem('ntfs3')).toBe('ntfs')
    expect(normalizeFileSystem('linux-swap')).toBe('swap')
    expect(normalizeFileSystem('zfs_member')).toBe('zfs')
  })

  it('maps the macOS filesystems', () => {
    expect(normalizeFileSystem('hfs+')).toBe('hfs+')
    expect(normalizeFileSystem('apfs')).toBe('apfs')
  })

  it('keeps an unrecognised filesystem as unknown rather than dropping it', () => {
    expect(normalizeFileSystem('f2fs')).toBe('f2fs')
    expect(normalizeFileSystem('weird-fs')).toBe('unknown')
  })

  it('returns undefined for an absent or empty filesystem', () => {
    expect(normalizeFileSystem('')).toBeUndefined()
    expect(normalizeFileSystem(null)).toBeUndefined()
    expect(normalizeFileSystem('none')).toBeUndefined()
  })
})

describe('normalizeInterface', () => {
  it('recognises each interface', () => {
    expect(normalizeInterface('usb')).toBe('usb')
    expect(normalizeInterface('USB')).toBe('usb')
    expect(normalizeInterface('thunderbolt')).toBe('thunderbolt')
    expect(normalizeInterface('nvme')).toBe('nvme')
    expect(normalizeInterface('ata')).toBe('sata')
    expect(normalizeInterface('SATA')).toBe('sata')
    expect(normalizeInterface('mmc')).toBe('sd')
    expect(normalizeInterface('virtio')).toBe('virtual')
  })

  it('returns unknown for anything else', () => {
    expect(normalizeInterface('')).toBe('unknown')
    expect(normalizeInterface(null)).toBe('unknown')
    expect(normalizeInterface('firewire')).toBe('unknown')
  })
})

describe('normalizeMountState', () => {
  it('reads the mount point', () => {
    expect(normalizeMountState('/media/user/PEN')).toBe('mounted')
    expect(normalizeMountState('')).toBe('not-mounted')
    expect(normalizeMountState('-')).toBe('not-mounted')
    expect(normalizeMountState(undefined)).toBe('not-mounted')
  })

  it('honours an explicit state', () => {
    expect(normalizeMountState('/x', 'unknown')).toBe('unknown')
  })
})

describe('classifyDriveKind', () => {
  it('identifies a small non-rotational USB device as a flash drive', () => {
    expect(classifyDriveKind({ interface: 'usb', removable: true, sizeBytes: 16_000_000_000, rotational: false })).toBe('usb-flash')
  })

  it('identifies a large non-rotational USB device as an external SSD', () => {
    expect(classifyDriveKind({ interface: 'usb', removable: true, sizeBytes: 1_000_000_000_000, rotational: false })).toBe('external-ssd')
  })

  it('identifies a rotational USB device as an external HDD', () => {
    expect(classifyDriveKind({ interface: 'usb', removable: true, sizeBytes: 2_000_000_000_000, rotational: true })).toBe('external-hdd')
  })

  it('falls back to size when the rotational flag is unknown', () => {
    expect(classifyDriveKind({ interface: 'usb', removable: true, sizeBytes: 8_000_000_000 })).toBe('usb-flash')
    expect(classifyDriveKind({ interface: 'usb', removable: true, sizeBytes: 512_000_000_000 })).toBe('external-ssd')
  })

  it('identifies an SD card by bus or interface', () => {
    expect(classifyDriveKind({ interface: 'usb', removable: true, sizeBytes: 32_000_000_000, busHint: 'mmc' })).toBe('sd-card')
    expect(classifyDriveKind({ interface: 'sd', removable: true, sizeBytes: 32_000_000_000 })).toBe('sd-card')
  })

  it('identifies a Thunderbolt disk as external', () => {
    expect(classifyDriveKind({ interface: 'thunderbolt', removable: false, sizeBytes: 500_000_000_000, rotational: false })).toBe('external-ssd')
  })

  it('identifies an internal disk', () => {
    expect(classifyDriveKind({ interface: 'nvme', removable: false, sizeBytes: 512_000_000_000, rotational: false })).toBe('internal')
    expect(classifyDriveKind({ interface: 'sata', removable: false, sizeBytes: 1_000_000_000_000, rotational: true })).toBe('internal')
  })

  it('classifies a removable device on an unknown bus', () => {
    expect(classifyDriveKind({ interface: 'unknown', removable: true, sizeBytes: 1_000_000 })).toBe('removable-other')
  })
})

describe('deriveBootIndicators', () => {
  it('recognises an EFI system partition by GUID', () => {
    const indicators = deriveBootIndicators({ device: '/dev/sdb1', partType: EFI_GUID })
    expect(indicators).toContain('EFI system partition (UEFI boot capable)')
  })

  it('recognises a BIOS boot partition', () => {
    const indicators = deriveBootIndicators({ device: '/dev/sdb1', partType: '21686148-6449-6e6f-744e-656564454649' })
    expect(indicators).toContain('GRUB BIOS boot partition present')
  })

  it('recognises the Windows Recovery partition', () => {
    const indicators = deriveBootIndicators({ device: '/dev/sdb1', partType: 'de94bba4-06d1-4d40-a16a-bfd50179d6ac' })
    expect(indicators).toContain('Windows Recovery Environment partition present')
  })

  it('recognises an MBR EFI partition', () => {
    expect(deriveBootIndicators({ device: '/dev/sdb1', partType: '0xef' })).toContain('EFI System Partition (MBR)')
  })

  it('recognises a GPT protective MBR', () => {
    expect(deriveBootIndicators({ device: '/dev/sdb1', partType: '0xee' })).toContain('GPT protective MBR')
  })

  it('recognises a bootable MBR filesystem', () => {
    expect(deriveBootIndicators({ device: '/dev/sdb1', partType: '0x0c' })).toContain('FAT32 with LBA (bootable)')
  })

  it('reports a partition mounted at the active boot path', () => {
    const indicators = deriveBootIndicators({ device: '/dev/sda1', mountPoint: '/boot/efi' })
    expect(indicators).toContain('Mounted at the active boot path (/boot/efi)')
  })

  it('reports a partition whose label suggests boot use', () => {
    const indicators = deriveBootIndicators({ device: '/dev/sdb1', partLabel: 'EFI System' })
    expect(indicators.some((i) => i.includes('EFI System'))).toBe(true)
  })

  it('recognises the Microsoft basic data GUID', () => {
    // Regression: the map carried ...b7269997 instead of ...b72699c7, so the
    // most common data-partition GUID on GPT disks — the one a real pendrive
    // reports — was never matched.
    expect(GPT_TYPE_GUIDS['ebd0a0a2-b9e5-4433-87c0-68b6b72699c7']).toBe('Microsoft basic data')
    expect(GPT_TYPE_GUIDS['ebd0a0a2-b9e5-4433-87c0-68b6b7269997']).toBeUndefined()
  })

  it('reports a FAT partition as bootable media', () => {
    // Regression found on real hardware: a vfat "Main Data Partition" on a
    // removable stick showed no boot indicator on Linux or Windows, while
    // macOS reported it. FAT is the one boot signal available when there is no
    // EFI type GUID and no boot-path mount.
    expect(deriveBootIndicators({ device: '/dev/sda1', fileSystem: 'vfat' })).toContain(
      'FAT partition (bootable media format)'
    )
  })

  it('does not double-report a FAT partition that is already an EFI partition', () => {
    const indicators = deriveBootIndicators({
      device: '/dev/sdb1',
      fileSystem: 'vfat',
      isEfi: true,
      partType: EFI_GUID
    })
    expect(indicators).toContain('EFI system partition (UEFI boot capable)')
    expect(indicators).not.toContain('FAT partition (bootable media format)')
  })

  it('recognises optical media', () => {
    expect(deriveBootIndicators({ device: '/dev/sr0', fileSystem: 'iso9660' })).toContain(
      'Optical/bootable media filesystem (ISO 9660)'
    )
  })

  it('reports nothing for an ordinary data partition', () => {
    expect(deriveBootIndicators({ device: '/dev/sdb1', fileSystem: 'ext4', mountPoint: '/media/user/data' })).toEqual([])
  })

  it('never repeats an indicator', () => {
    const indicators = deriveBootIndicators({ device: '/dev/sdb1', partType: EFI_GUID, isEfi: true })
    expect(new Set(indicators).size).toBe(indicators.length)
  })
})

describe('GPT and MBR type tables', () => {
  it('map the boot-relevant GUIDs', () => {
    expect(GPT_TYPE_GUIDS[EFI_GUID]).toBe('EFI System Partition')
    expect(Object.keys(GPT_TYPE_GUIDS).length).toBeGreaterThan(4)
  })

  it('map the boot-relevant MBR bytes', () => {
    expect(MBR_TYPE_BYTES['0xee']).toBe('GPT protective MBR')
    expect(Object.keys(MBR_TYPE_BYTES).length).toBeGreaterThan(4)
  })
})

describe('parseLsblkJson', () => {
  it('parses a real lsblk -b -J tree', () => {
    const raw = JSON.stringify({
      blockdevices: [
        {
          name: 'sdb',
          path: '/dev/sdb',
          size: 16000000000,
          type: 'disk',
          model: 'Ultra Fit',
          serial: 'ABC123',
          rm: true,
          rota: false,
          'log-sec': 512,
          'phy-sec': 512,
          children: [
            { name: 'sdb1', path: '/dev/sdb1', size: 8000000000, type: 'part', fstype: 'vfat', mountpoint: '/media/u/PEN' }
          ]
        }
      ]
    })
    const nodes = parseLsblkJson(raw)
    expect(nodes).toHaveLength(1)
    expect(nodes[0]?.name).toBe('sdb')
    expect(nodes[0]?.children?.[0]?.fstype).toBe('vfat')
  })

  it('returns an empty array for empty, malformed or non-tree JSON', () => {
    expect(parseLsblkJson('')).toEqual([])
    expect(parseLsblkJson('   ')).toEqual([])
    expect(parseLsblkJson('{ not json')).toEqual([])
    expect(parseLsblkJson('{"blockdevices": "nope"}')).toEqual([])
    expect(parseLsblkJson('[]')).toEqual([])
  })
})

describe('toBool', () => {
  it('coerces lsblk mixed encodings', () => {
    expect(toBool(true)).toBe(true)
    expect(toBool(false)).toBe(false)
    expect(toBool(1)).toBe(true)
    expect(toBool(0)).toBe(false)
    expect(toBool('1')).toBe(true)
    expect(toBool('true')).toBe(true)
    expect(toBool('0')).toBe(false)
    expect(toBool(null)).toBe(false)
    expect(toBool(undefined)).toBe(false)
  })
})

describe('firstMountPoint', () => {
  it('prefers the singular field', () => {
    expect(firstMountPoint({ mountpoint: '/a', mountpoints: ['/b'] })).toBe('/a')
  })

  it('falls back to the first non-empty plural entry', () => {
    expect(firstMountPoint({ mountpoint: '', mountpoints: [null, '', '/b'] })).toBe('/b')
  })

  it('returns undefined when nothing is mounted', () => {
    expect(firstMountPoint({ mountpoint: null, mountpoints: [null, null] })).toBeUndefined()
    expect(firstMountPoint({})).toBeUndefined()
  })
})

describe('parseFindmntPairs', () => {
  it('parses findmnt -P output', () => {
    const rows = parseFindmntPairs(
      'SOURCE="/dev/sdb1" TARGET="/media/u/PEN" FSTYPE="vfat" SIZE="7.9G" USED="120M" AVAIL="7.8G"\nSOURCE="tmpfs" TARGET="/run" FSTYPE="tmpfs"'
    )
    expect(rows).toHaveLength(2)
    expect(rows[0]?.['SOURCE']).toBe('/dev/sdb1')
    expect(rows[0]?.['TARGET']).toBe('/media/u/PEN')
    expect(rows[1]?.['FSTYPE']).toBe('tmpfs')
  })

  it('handles unquoted values', () => {
    expect(parseFindmntPairs('SOURCE=/dev/sdb1 TARGET=/mnt')).toEqual([{ SOURCE: '/dev/sdb1', TARGET: '/mnt' }])
  })

  it('ignores blank lines', () => {
    expect(parseFindmntPairs('\n\n  \n')).toEqual([])
  })
})

describe('parseKeyValueDump', () => {
  it('parses udevadm info output', () => {
    const parsed = parseKeyValueDump('ID_BUS=usb\nID_MODEL=Ultra_Fit\n# a comment\n\nID_SERIAL=ABC123')
    expect(parsed['ID_BUS']).toBe('usb')
    expect(parsed['ID_MODEL']).toBe('Ultra_Fit')
    expect(parsed['ID_SERIAL']).toBe('ABC123')
  })

  it('strips surrounding quotes', () => {
    expect(parseKeyValueDump('ID_BUS="usb"')['ID_BUS']).toBe('usb')
  })
})

describe('driveId', () => {
  it('is stable and platform-prefixed', () => {
    expect(driveId('linux', '/dev/sdb')).toBe('linux:/dev/sdb')
    expect(driveId('linux', '/dev/sdb')).toBe(driveId('linux', '/dev/sdb'))
  })

  it('normalises Windows backslashes so ids are comparable', () => {
    expect(driveId('win32', '\\\\.\\PHYSICALDRIVE1')).toBe('win32://./PHYSICALDRIVE1')
  })
})

describe('deriveUsage', () => {
  it('clamps used and free to the partition size', () => {
    const usage = deriveUsage(1000, 1500, 500)
    expect(usage.usedBytes).toBe(1000)
    expect(usage.freeBytes).toBe(500)
  })

  it('derives the missing side from the other', () => {
    expect(deriveUsage(1000, 250)).toEqual({ usedBytes: 250, freeBytes: 750 })
    expect(deriveUsage(1000, undefined, 750)).toEqual({ usedBytes: 250, freeBytes: 750 })
  })

  it('returns nothing when no usage is known', () => {
    expect(deriveUsage(1000)).toEqual({})
  })
})

describe('sortDrives', () => {
  it('puts removable media first and larger devices first within a kind', () => {
    const sorted = sortDrives([
      drive({ id: 'a', kind: 'internal', sizeBytes: 2_000_000_000_000 }),
      drive({ id: 'b', kind: 'external-ssd', sizeBytes: 500_000_000_000 }),
      drive({ id: 'c', kind: 'usb-flash', sizeBytes: 8_000_000_000 }),
      drive({ id: 'd', kind: 'usb-flash', sizeBytes: 64_000_000_000 })
    ])
    expect(sorted.map((d) => d.id)).toEqual(['d', 'c', 'b', 'a'])
  })
})

describe('isScannableDisk', () => {
  it('rejects zero-size and virtual devices', () => {
    expect(isScannableDisk({ sizeBytes: 0, kind: 'usb-flash', interface: 'usb' })).toBe(false)
    expect(isScannableDisk({ sizeBytes: 100, kind: 'usb-flash', interface: 'virtual' })).toBe(false)
  })

  it('accepts a real disk', () => {
    expect(isScannableDisk({ sizeBytes: 100, kind: 'usb-flash', interface: 'usb' })).toBe(true)
  })
})

describe('emptyPartition', () => {
  it('produces a safe placeholder', () => {
    const partition = emptyPartition('/dev/sdb1', 'linux')
    expect(partition.id).toBe('linux:/dev/sdb1')
    expect(partition.sizeBytes).toBe(0)
    expect(partition.mountState).toBe('unknown')
    expect(partition.isBootPartition).toBe(false)
    expect(partition.readOnly).toBe(false)
  })
})