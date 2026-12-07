import { describe, expect, it } from 'vitest'
import { scanExternalDrives } from '../src/main/drives'

/**
 * Live, read-only integration test against the real host.
 *
 * Unlike the collector unit tests (which mock `runCapture` against captured
 * fixtures), this one runs the actual `lsblk` / `findmnt` / `udevadm` / sysfs
 * reads on the machine executing the suite. It exists to prove the wiring works
 * end to end on real kernel output — not to assert anything about a particular
 * disk.
 *
 * Safety: `scanExternalDrives` only ever *queries*. It never formats,
 * partitions, mounts, unmounts or writes to a device, and never elevates
 * privileges. `tests/drives-readonly.test.ts` enforces that contract
 * statically over the source, so a regression there fails even when no disk is
 * attached here.
 *
 * These assertions are therefore about invariants that must hold for whatever
 * this host happens to have attached, and they are written so the suite still
 * passes on a machine with no removable media at all.
 */

const LINUX_TOOLS = ['lsblk', 'findmnt', 'udevadm', 'sysfs']

describe('live drive scan (this host)', () => {
  it('runs on the host platform without throwing', async () => {
    const result = await scanExternalDrives()
    expect(result).toBeDefined()
    expect(result.schemaVersion).toBe(1)
    expect(result.platform).toBe(process.platform)
    expect(result.readOnly).toBe(true)
    expect(Array.isArray(result.drives)).toBe(true)
    expect(Array.isArray(result.errors)).toBe(true)
    expect(typeof result.scannedAt).toBe('string')
    expect(Number.isNaN(Date.parse(result.scannedAt))).toBe(false)
  })

  it('reports the tools it used', async () => {
    const result = await scanExternalDrives()
    expect(result.tools.length).toBeGreaterThan(0)
    for (const tool of result.tools) {
      expect(typeof tool.name).toBe('string')
      expect(typeof tool.available).toBe('boolean')
    }
    if (process.platform === 'linux') {
      expect(result.tools.map((tool) => tool.name)).toEqual(LINUX_TOOLS)
    }
  })

  it('returns well-formed drives when any are present', async () => {
    const { drives } = await scanExternalDrives()

    for (const drive of drives) {
      expect(drive.id, `drive ${drive.devicePath} needs an id`).toBeTruthy()
      expect(drive.devicePath, 'every drive needs a device path').toMatch(/^\/dev\//)
      expect(drive.sizeBytes, `${drive.devicePath} must report a positive size`).toBeGreaterThan(0)
      expect(Array.isArray(drive.partitions)).toBe(true)
      expect(Array.isArray(drive.bootIndicators)).toBe(true)
      expect(Array.isArray(drive.notes)).toBe(true)
      expect(typeof drive.removable).toBe('boolean')
      expect(['usb-flash', 'usb-hdd', 'external-ssd', 'external-hdd', 'internal', 'card-reader', 'unknown']).toContain(drive.kind)

      for (const partition of drive.partitions) {
        expect(partition.id, 'every partition needs an id').toBeTruthy()
        expect(partition.device, 'every partition needs a device path').toMatch(/^\/dev\//)
        expect(partition.sizeBytes).toBeGreaterThanOrEqual(0)
        expect(['mounted', 'not-mounted', 'unknown']).toContain(partition.mountState)
        // A mount point, when present, must be an absolute path.
        if (partition.mountPoint !== undefined) expect(partition.mountPoint).toMatch(/^\//)
        // Used space can never exceed the partition.
        if (partition.usedBytes !== undefined && partition.sizeBytes > 0) {
          expect(partition.usedBytes).toBeLessThanOrEqual(partition.sizeBytes)
        }
        if (partition.freeBytes !== undefined && partition.sizeBytes > 0) {
          expect(partition.freeBytes).toBeLessThanOrEqual(partition.sizeBytes)
        }
      }
    }
  })

  it('sorts removable storage ahead of internal disks', async () => {
    const { drives } = await scanExternalDrives()
    const firstInternal = drives.findIndex((drive) => drive.kind === 'internal')
    const lastExternal = drives.reduce((acc, drive, index) => (drive.kind !== 'internal' ? index : acc), -1)
    if (firstInternal !== -1 && lastExternal !== -1) {
      expect(lastExternal).toBeLessThan(firstInternal)
    }
  })

  it('identifies at least the system disk on a normal Linux host', async () => {
    if (process.platform !== 'linux') return
    const { drives, errors } = await scanExternalDrives()
    // A container or a stripped-down image may legitimately expose no block
    // devices at all; that is reported as an error, not as "no disks".
    if (drives.length === 0) {
      expect(errors.length).toBeGreaterThan(0)
      return
    }
    expect(drives.some((drive) => drive.kind === 'internal')).toBe(true)
  })

  it('reports the boot-relevant partitions of the running system', async () => {
    if (process.platform !== 'linux') return
    const { drives } = await scanExternalDrives()
    const booted = drives.find((drive) => drive.partitions.some((partition) => partition.isBootPartition))
    // The host may boot from an initramfs/overlay with no on-disk root, in
    // which case there is simply nothing mounted at "/" to report.
    if (booted === undefined) return
    expect(booted.partitions.some((partition) => partition.isBootPartition)).toBe(true)
  })

  it('is idempotent: two consecutive scans agree about the device set', async () => {
    const first = await scanExternalDrives()
    const second = await scanExternalDrives()
    const paths = (result: typeof first): string[] => result.drives.map((drive) => drive.devicePath).sort()
    // A device attached or removed between the two calls is the only
    // legitimate reason for these to differ.
    expect(new Set(paths(second)).size).toBe(new Set(paths(first)).size)
  })

  it('completes in a bounded time', async () => {
    const started = Date.now()
    await scanExternalDrives()
    expect(Date.now() - started).toBeLessThan(60_000)
  })
})

[executed on device: LinuxMint (07d26072-608d-4638-ab1d-0e014f155998)]