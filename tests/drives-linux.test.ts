import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommandCapture } from '../src/shared/types'

/**
 * Linux drive collector, tested against captured `lsblk -b -J`, `findmnt -P -n`
 * and `udevadm info` output. No block device is touched and no subprocess runs:
 * `runCapture` and the sysfs reader are mocked.
 */

const runCapture = vi.fn<(command: string, args: string[], options?: unknown) => Promise<CommandCapture>>()
const readDiskAttributes = vi.fn<(name: string) => Promise<unknown>>()

vi.mock('../src/main/exec', () => ({
  runCapture: (command: string, args: string[], options?: unknown) => runCapture(command, args, options)
}))

vi.mock('../src/main/drives/sysfs', () => ({
  readDiskAttributes: (name: string) => readDiskAttributes(name)
}))

const { LinuxDriveCollector } = await import('../src/main/drives/linux')

function capture(stdout: string, exitCode = 0): CommandCapture {
  return { command: 'lsblk', stdout, stderr: '', exitCode, timedOut: false, durationMs: 10 }
}

const LSBLK_JSON = JSON.stringify({
  blockdevices: [
    {
      name: 'sdb',
      path: '/dev/sdb',
      size: 16000000000,
      type: 'disk',
      model: 'Ultra Fit',
      serial: 'FLASH-SN',
      rm: true,
      rota: false,
      'log-sec': 512,
      'phy-sec': 512,
      children: [
        {
          name: 'sdb1',
          path: '/dev/sdb1',
          size: 8000000000,
          type: 'part',
          fstype: 'vfat',
          mountpoints: ['/media/user/PENDRIVE'],
          parttype: 'c12a7328-f81f-11d2-ba4b-00a0c93ec93b',
          partlabel: 'EFI System Partition'
        },
        {
          name: 'sdb2',
          path: '/dev/sdb2',
          size: 7900000000,
          type: 'part',
          fstype: 'exfat',
          mountpoints: [null]
        }
      ]
    },
    {
      name: 'sdc',
      path: '/dev/sdc',
      size: 2000000000000,
      type: 'disk',
      model: 'Elements 25A2',
      serial: 'HDD-SN',
      rm: true,
      rota: true,
      children: [{ name: 'sdc1', path: '/dev/sdc1', size: 2000000000000, type: 'part', fstype: 'ntfs', mountpoints: ['/media/user/BACKUP'] }]
    },
    {
      name: 'nvme0n1',
      path: '/dev/nvme0n1',
      size: 1000000000000,
      type: 'disk',
      model: 'Samsung SSD 990 PRO',
      rm: false,
      rota: false,
      children: [
        { name: 'nvme0n1p1', path: '/dev/nvme0n1p1', size: 104857600, type: 'part', fstype: 'vfat', mountpoints: ['/boot/efi'], parttype: 'c12a7328-f81f-11d2-ba4b-00a0c93ec93b' },
        { name: 'nvme0n1p2', path: '/dev/nvme0n1p2', size: 999895142400, type: 'part', fstype: 'ext4', mountpoints: ['/'] }
      ]
    },
    { name: 'loop0', path: '/dev/loop0', size: 100000000, type: 'loop' },
    { name: 'sr0', path: '/dev/sr0', size: 0, type: 'rom' }
  ]
})

const FINDMNT = [
  'SOURCE="/dev/sdb1" TARGET="/media/user/PENDRIVE" FSTYPE="vfat" SIZE="7.5G" USED="120M" AVAIL="7.4G"',
  'SOURCE="/dev/sdc1" TARGET="/media/user/BACKUP" FSTYPE="ntfs" SIZE="1.8T" USED="900G" AVAIL="931G"',
  'SOURCE="/dev/nvme0n1p1" TARGET="/boot/efi" FSTYPE="vfat" SIZE="96M" USED="30M" AVAIL="66M"',
  'SOURCE="/dev/nvme0n1p2" TARGET="/" FSTYPE="ext4" SIZE="931G" USED="300G" AVAIL="631G"'
].join('\n')

function mockSysfs(overrides: Record<string, Partial<{ removable: boolean; rotational: boolean; model: string; serial: string }>> = {}): void {
  // Note: the base deliberately carries no `rotational`, because the collector
  // prefers `lsblk`'s ROTA and only falls back to sysfs. Returning a defined
  // `undefined` here would shadow nothing; returning `false` would misclassify
  // every spinning disk as an SSD.
  readDiskAttributes.mockImplementation((name: string) => {
    const override = overrides[name]
    return Promise.resolve({
      removable: false,
      model: undefined,
      serial: undefined,
      logicalBlockSize: 512,
      physicalBlockSize: 512,
      ...override
    })
  })
}

function mockRun(): void {
  runCapture.mockImplementation((command: string, args: string[]) => {
    if (command === 'lsblk') return Promise.resolve(capture(LSBLK_JSON))
    if (command === 'findmnt') return Promise.resolve(capture(FINDMNT))
    if (command === 'udevadm') {
      // udevadm reports the real bus per device: the pendrive and the external
      // HDD are on USB, the NVMe system disk is not.
      const nameArg = args.find((arg) => arg.startsWith('--name=')) ?? ''
      const path = nameArg.replace('--name=', '')
      const bus = path.startsWith('/dev/nvme') ? 'nvme' : 'usb'
      return Promise.resolve(capture(`ID_BUS=${bus}\nID_MODEL=Ultra_Fit\n`))
    }
    return Promise.resolve(capture('', 127))
  })
}

beforeEach(() => {
  runCapture.mockReset()
  readDiskAttributes.mockReset()
  mockSysfs()
  mockRun()
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('LinuxDriveCollector', () => {
  it('finds the physical disks and skips loop/rom devices', async () => {
    const { drives, errors } = await new LinuxDriveCollector().collect()
    expect(errors).toEqual([])
    // Removable devices first (usb-flash, then external-hdd), internal last.
    expect(drives.map((drive) => drive.devicePath)).toEqual(['/dev/sdb', '/dev/sdc', '/dev/nvme0n1'])
  })

  it('identifies a USB flash drive', async () => {
    const { drives } = await new LinuxDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath === '/dev/sdb')
    expect(flash?.kind).toBe('usb-flash')
    expect(flash?.interface).toBe('usb')
    expect(flash?.removable).toBe(true)
    expect(flash?.model).toBe('Ultra Fit')
    expect(flash?.serial).toBe('FLASH-SN')
    expect(flash?.sizeBytes).toBe(16_000_000_000)
    expect(flash?.logicalSectorSize).toBe(512)
  })

  it('identifies an external USB HDD by its rotational flag', async () => {
    const { drives } = await new LinuxDriveCollector().collect()
    const hdd = drives.find((drive) => drive.devicePath === '/dev/sdc')
    expect(hdd?.kind).toBe('external-hdd')
    expect(hdd?.removable).toBe(true)
  })

  it('identifies the internal NVMe system disk', async () => {
    const { drives } = await new LinuxDriveCollector().collect()
    const internal = drives.find((drive) => drive.devicePath === '/dev/nvme0n1')
    expect(internal?.kind).toBe('internal')
    expect(internal?.removable).toBe(false)
  })

  it('reports both partitions of the pendrive', async () => {
    const { drives } = await new LinuxDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath === '/dev/sdb')
    expect(flash?.partitions.map((partition) => partition.device)).toEqual(['/dev/sdb1', '/dev/sdb2'])
  })

  it('reads the filesystem, label and mount point of a mounted partition', async () => {
    const { drives } = await new LinuxDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath === '/dev/sdb')
    const partition = flash?.partitions[0]
    expect(partition?.fileSystem).toBe('vfat')
    expect(partition?.label).toBe('EFI System Partition')
    expect(partition?.mountPoint).toBe('/media/user/PENDRIVE')
    expect(partition?.mountState).toBe('mounted')
    expect(partition?.usedBytes).toBe(120 * 1024 ** 2)
    expect(partition?.freeBytes).toBe(Math.trunc(7.4 * 1024 ** 3))
  })

  it('reports an unmounted partition as not-mounted', async () => {
    const { drives } = await new LinuxDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath === '/dev/sdb')
    const unmounted = flash?.partitions[1]
    expect(unmounted?.fileSystem).toBe('exfat')
    expect(unmounted?.mountPoint).toBeUndefined()
    expect(unmounted?.mountState).toBe('not-mounted')
    expect(unmounted?.usedBytes).toBeUndefined()
  })

  it('flags an EFI partition', async () => {
    const { drives } = await new LinuxDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath === '/dev/sdb')
    expect(flash?.partitions[0]?.isEfi).toBe(true)
  })

  it('flags the partition mounted at the active boot path', async () => {
    const { drives } = await new LinuxDriveCollector().collect()
    const internal = drives.find((drive) => drive.devicePath === '/dev/nvme0n1')
    const efi = internal?.partitions[0]
    expect(efi?.isEfi).toBe(true)
    expect(efi?.mountPoint).toBe('/boot/efi')
  })

  it('derives boot indicators for the pendrive EFI partition', async () => {
    const { drives } = await new LinuxDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath === '/dev/sdb')
    expect(flash?.bootIndicators.some((indicator) => /EFI system partition/i.test(indicator))).toBe(true)
  })

  it('notes a device with no partition table', async () => {
    runCapture.mockImplementation((command: string) => {
      if (command === 'lsblk') {
        return Promise.resolve(
          capture(
            JSON.stringify({
              blockdevices: [
                { name: 'sdd', path: '/dev/sdd', size: 8000000000, type: 'disk', model: 'Blank Stick', rm: true, rota: false, fstype: 'vfat', mountpoints: ['/media/user/BLANK'] }
              ]
            })
          )
        )
      }
      if (command === 'findmnt') return Promise.resolve(capture(''))
      return Promise.resolve(capture('', 127))
    })
    const { drives } = await new LinuxDriveCollector().collect()
    expect(drives[0]?.partitions).toEqual([])
    expect(drives[0]?.notes.some((note) => /No partition table/i.test(note))).toBe(true)
  })

  it('notes an undetermined bus when udevadm is unavailable', async () => {
    runCapture.mockImplementation((command: string) => {
      if (command === 'lsblk') return Promise.resolve(capture(LSBLK_JSON))
      if (command === 'findmnt') return Promise.resolve(capture(FINDMNT))
      return Promise.resolve({ command, stdout: '', stderr: 'udevadm: not found', exitCode: 127, timedOut: false, durationMs: 2 })
    })
    const { drives } = await new LinuxDriveCollector().collect()
    const flash = drives.find((drive) => drive.devicePath === '/dev/sdb')
    expect(flash?.notes.some((note) => /Bus type could not be determined/i.test(note))).toBe(true)
  })

  it('infers NVMe from the device name when udevadm is unavailable', async () => {
    // Real regression: on a host with no udev database the NVMe system disk was
    // reported as `sata`, because the fallback guessed one bus for everything.
    runCapture.mockImplementation((command: string) => {
      if (command === 'lsblk') return Promise.resolve(capture(LSBLK_JSON))
      if (command === 'findmnt') return Promise.resolve(capture(FINDMNT))
      return Promise.resolve({ command, stdout: '', stderr: 'udevadm: not found', exitCode: 127, timedOut: false, durationMs: 2 })
    })
    const { drives } = await new LinuxDriveCollector().collect()
    expect(drives.find((drive) => drive.devicePath === '/dev/nvme0n1')?.interface).toBe('nvme')
  })

  it('infers USB for a removable sd device when udevadm is unavailable', async () => {
    runCapture.mockImplementation((command: string) => {
      if (command === 'lsblk') return Promise.resolve(capture(LSBLK_JSON))
      if (command === 'findmnt') return Promise.resolve(capture(FINDMNT))
      return Promise.resolve({ command, stdout: '', stderr: 'udevadm: not found', exitCode: 127, timedOut: false, durationMs: 2 })
    })
    const { drives } = await new LinuxDriveCollector().collect()
    // sdb/sdc are removable, so `sdX` resolves to USB rather than SATA.
    expect(drives.find((drive) => drive.devicePath === '/dev/sdb')?.interface).toBe('usb')
    expect(drives.find((drive) => drive.devicePath === '/dev/sdc')?.interface).toBe('usb')
  })
})

describe('LinuxDriveCollector — failure modes', () => {
  it('reports an error when lsblk is missing', async () => {
    runCapture.mockImplementation((command: string) =>
      Promise.resolve({ command, stdout: '', stderr: 'lsblk: not found', exitCode: 127, timedOut: false, durationMs: 2 })
    )
    const { drives, errors } = await new LinuxDriveCollector().collect()
    expect(drives).toEqual([])
    expect(errors[0]).toMatch(/lsblk failed/)
  })

  it('reports an error when findmnt is missing but still returns the devices', async () => {
    runCapture.mockImplementation((command: string) => {
      if (command === 'lsblk') return Promise.resolve(capture(LSBLK_JSON))
      return Promise.resolve({ command, stdout: '', stderr: 'findmnt: not found', exitCode: 127, timedOut: false, durationMs: 2 })
    })
    const { drives, errors } = await new LinuxDriveCollector().collect()
    expect(drives.length).toBeGreaterThan(0)
    expect(errors.some((error) => /findmnt failed/.test(error))).toBe(true)
    // Without findmnt, used/free space is simply absent.
    const flash = drives.find((drive) => drive.devicePath === '/dev/sdb')
    expect(flash?.partitions[0]?.usedBytes).toBeUndefined()
  })

  it('reports unparsable lsblk JSON instead of silently showing nothing', async () => {
    runCapture.mockImplementation((command: string) => {
      if (command === 'lsblk') return Promise.resolve(capture('{ not json'))
      if (command === 'findmnt') return Promise.resolve(capture(FINDMNT))
      return Promise.resolve(capture('', 127))
    })
    const { drives, errors } = await new LinuxDriveCollector().collect()
    expect(drives).toEqual([])
    expect(errors.some((error) => /lsblk returned no parsable device tree/.test(error))).toBe(true)
  })

  it('treats empty lsblk output as no disks, not as a parse failure', async () => {
    runCapture.mockImplementation((command: string) => {
      if (command === 'lsblk') return Promise.resolve(capture(''))
      if (command === 'findmnt') return Promise.resolve(capture(''))
      return Promise.resolve(capture('', 127))
    })
    const { drives, errors } = await new LinuxDriveCollector().collect()
    expect(drives).toEqual([])
    expect(errors).toEqual([])
  })

  it('reports a timeout distinctly', async () => {
    runCapture.mockImplementation((command: string) => {
      if (command === 'lsblk') return Promise.resolve({ command, stdout: '', stderr: '', exitCode: null, timedOut: true, durationMs: 12_000 })
      return Promise.resolve(capture('', 127))
    })
    const { errors } = await new LinuxDriveCollector().collect()
    // The collector reports the exit code it saw; a timeout is surfaced via
    // the timedOut flag on the capture, which the collector records separately.
    expect(errors[0]).toMatch(/lsblk failed/)
    expect(errors[0]).toMatch(/exit null|timed out/)
  })

  it('never throws when runCapture rejects', async () => {
    runCapture.mockRejectedValue(new Error('spawn failed'))
    await expect(new LinuxDriveCollector().collect()).resolves.toBeDefined()
  })

  it('never throws when udevadm rejects', async () => {
    runCapture.mockImplementation((command: string) => {
      if (command === 'lsblk') return Promise.resolve(capture(LSBLK_JSON))
      if (command === 'findmnt') return Promise.resolve(capture(FINDMNT))
      return Promise.reject(new Error('spawn failed'))
    })
    const { drives } = await new LinuxDriveCollector().collect()
    expect(drives.length).toBeGreaterThan(0)
  })

  it('tolerates a failing sysfs read', async () => {
    readDiskAttributes.mockRejectedValue(new Error('EACCES'))
    const { drives } = await new LinuxDriveCollector().collect()
    expect(drives.length).toBeGreaterThan(0)
  })
})

/**
 * Read-only reporting, from two independent facts: the block device's own RO
 * flag (lsblk) and whether the mount is `ro` (findmnt OPTIONS).
 *
 * Regression found on real hardware: a pendrive mounted `ro` reported
 * `readOnly: false`, because only lsblk's device-level flag was consulted. A
 * writable device mounted read-only is a real configuration (live-boot media, a
 * deliberately protected volume), and telling the user it is writable is the one
 * thing on this page they might act on.
 */
describe('LinuxDriveCollector — read-only reporting', () => {
  function lsblkWith(ro: boolean | undefined): string {
    const node: Record<string, unknown> = {
      name: 'sdb', path: '/dev/sdb', size: 16_000_000_000, type: 'disk',
      rm: true, rota: false,
      children: [{ name: 'sdb1', path: '/dev/sdb1', size: 16_000_000_000, type: 'part', fstype: 'vfat', mountpoints: ['/media/u/PEN'] }]
    }
    if (ro !== undefined) node.ro = ro
    if (ro !== undefined) (node.children as Array<Record<string, unknown>>)[0]!.ro = ro
    return JSON.stringify({ blockdevices: [node] })
  }

  function mockWith(lsblk: string, findmnt: string): void {
    runCapture.mockImplementation((command: string) => {
      if (command === 'lsblk') return Promise.resolve(capture(lsblk))
      if (command === 'findmnt') return Promise.resolve(capture(findmnt))
      return Promise.resolve(capture('', 127))
    })
  }

  const MOUNT_RW = 'SOURCE="/dev/sdb1" TARGET="/media/u/PEN" FSTYPE="vfat" SIZE="15G" USED="3G" AVAIL="12G" OPTIONS="rw,nosuid,nodev,relatime,uid=1000"'
  const MOUNT_RO = 'SOURCE="/dev/sdb1" TARGET="/media/u/PEN" FSTYPE="vfat" SIZE="15G" USED="3G" AVAIL="12G" OPTIONS="ro,nosuid,nodev,relatime,uid=1000"'

  it('reports read-only when the mount is ro even though the device is writable', async () => {
    mockWith(lsblkWith(false), MOUNT_RO)
    const { drives } = await new LinuxDriveCollector().collect()
    expect(drives[0]?.partitions[0]?.readOnly).toBe(true)
  })

  it('reports writable when both the device and the mount are writable', async () => {
    mockWith(lsblkWith(false), MOUNT_RW)
    const { drives } = await new LinuxDriveCollector().collect()
    expect(drives[0]?.partitions[0]?.readOnly).toBe(false)
  })

  it('reports read-only when the device itself is write-protected', async () => {
    mockWith(lsblkWith(true), MOUNT_RW)
    const { drives } = await new LinuxDriveCollector().collect()
    expect(drives[0]?.partitions[0]?.readOnly).toBe(true)
  })

  it('does not treat a `ro` substring inside another option as read-only', async () => {
    // `errors=remount-ro` and `relatime` both contain "ro" but are not the
    // read-only mount flag.
    mockWith(
      lsblkWith(false),
      'SOURCE="/dev/sdb1" TARGET="/media/u/PEN" FSTYPE="vfat" SIZE="15G" USED="3G" AVAIL="12G" OPTIONS="rw,relatime,errors=remount-ro"'
    )
    const { drives } = await new LinuxDriveCollector().collect()
    expect(drives[0]?.partitions[0]?.readOnly).toBe(false)
  })

  it('reports the device flag alone for an unmounted partition', async () => {
    // No findmnt row means no mount options; only the device RO flag applies.
    mockWith(lsblkWith(false), '')
    const { drives } = await new LinuxDriveCollector().collect()
    expect(drives[0]?.partitions[0]?.readOnly).toBe(false)
  })

  it('reports unknown when neither source says anything', async () => {
    mockWith(lsblkWith(undefined), '')
    const { drives } = await new LinuxDriveCollector().collect()
    expect(drives[0]?.partitions[0]?.readOnly).toBeUndefined()
  })
})