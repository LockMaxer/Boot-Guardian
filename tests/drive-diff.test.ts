import { describe, expect, it } from 'vitest'
import { diffDriveScans, describeDriveDelta, driveSignature } from '../src/shared/drive-diff'
import type { DriveScanResult, ExternalDrive } from '../src/shared/types'

function partition(overrides: Partial<ExternalDrive['partitions'][number]> = {}): ExternalDrive['partitions'][number] {
  return {
    id: 'linux:/dev/sdb1',
    device: '/dev/sdb1',
    name: 'sdb1',
    label: 'PENDRIVE',
    fileSystem: 'vfat',
    sizeBytes: 8_000_000_000,
    mountState: 'mounted',
    mountPoint: '/media/user/PENDRIVE',
    isBootPartition: false,
    isEfi: false,
    readOnly: false,
    ...overrides
  }
}

function drive(overrides: Partial<ExternalDrive> = {}): ExternalDrive {
  return {
    id: 'linux:/dev/sdb',
    devicePath: '/dev/sdb',
    model: 'Ultra Fit',
    kind: 'usb-flash',
    interface: 'usb',
    removable: true,
    sizeBytes: 16_000_000_000,
    partitions: [partition()],
    bootIndicators: ['EFI system partition (UEFI boot capable)'],
    notes: [],
    ...overrides
  }
}

function scan(drives: ExternalDrive[], scannedAt = '2026-12-07T10:00:00.000Z'): DriveScanResult {
  return { schemaVersion: 1, scannedAt, platform: 'linux', readOnly: true, drives, tools: [], errors: [] }
}

describe('driveSignature', () => {
  it('is stable for an identical drive', () => {
    expect(driveSignature(drive())).toBe(driveSignature(drive()))
  })

  it('changes when a partition is mounted', () => {
    const before = drive()
    const after = drive({
      partitions: [partition({ mountState: 'not-mounted', mountPoint: undefined })]
    })
    expect(driveSignature(before)).not.toBe(driveSignature(after))
  })

  it('changes when the filesystem differs', () => {
    const before = drive()
    const after = drive({ partitions: [partition({ fileSystem: 'exfat' })] })
    expect(driveSignature(before)).not.toBe(driveSignature(after))
  })

  it('ignores the scan timestamp', () => {
    expect(driveSignature(drive())).toBe(driveSignature(drive()))
  })
})

describe('diffDriveScans', () => {
  it('reports every drive as added when there is no previous scan', () => {
    const delta = diffDriveScans(null, scan([drive()]))
    expect(delta.added).toHaveLength(1)
    expect(delta.removed).toHaveLength(0)
    expect(delta.changed).toHaveLength(0)
  })

  it('detects a pendrive being plugged in', () => {
    const previous = scan([])
    const next = scan([drive()])
    const delta = diffDriveScans(previous, next)
    expect(delta.added.map((d) => d.id)).toEqual(['linux:/dev/sdb'])
    expect(delta.removed).toHaveLength(0)
  })

  it('detects a pendrive being removed', () => {
    const previous = scan([drive()])
    const next = scan([])
    const delta = diffDriveScans(previous, next)
    expect(delta.removed.map((d) => d.id)).toEqual(['linux:/dev/sdb'])
    expect(delta.added).toHaveLength(0)
  })

  it('reports nothing when two identical scans are compared', () => {
    const delta = diffDriveScans(scan([drive()], '2026-12-07T10:00:00.000Z'), scan([drive()], '2026-12-07T10:00:05.000Z'))
    expect(delta.added).toHaveLength(0)
    expect(delta.removed).toHaveLength(0)
    expect(delta.changed).toHaveLength(0)
    expect(describeDriveDelta(delta)).toBe('No changes')
  })

  it('detects a mount-state change on the same device', () => {
    const previous = scan([drive()])
    const next = scan([drive({ partitions: [partition({ mountState: 'not-mounted', mountPoint: undefined })] })])
    const delta = diffDriveScans(previous, next)
    expect(delta.changed.map((d) => d.id)).toEqual(['linux:/dev/sdb'])
    expect(delta.added).toHaveLength(0)
    expect(delta.removed).toHaveLength(0)
  })

  it('detects used-space changing', () => {
    const previous = scan([drive({ partitions: [partition({ usedBytes: 1_000_000, freeBytes: 7_000_000 })] })])
    const next = scan([drive({ partitions: [partition({ usedBytes: 2_000_000, freeBytes: 6_000_000 })] })])
    expect(diffDriveScans(previous, next).changed).toHaveLength(1)
  })

  it('separates added, removed and changed in one pass', () => {
    const previous = scan([
      drive({ id: 'linux:/dev/sdb', devicePath: '/dev/sdb' }),
      drive({ id: 'linux:/dev/sdc', devicePath: '/dev/sdc' }),
      drive({ id: 'linux:/dev/sdd', devicePath: '/dev/sdd' })
    ])
    const next = scan([
      drive({ id: 'linux:/dev/sdb', devicePath: '/dev/sdb' }),
      drive({ id: 'linux:/dev/sdc', devicePath: '/dev/sdc', partitions: [] }),
      drive({ id: 'linux:/dev/sde', devicePath: '/dev/sde' })
    ])
    const delta = diffDriveScans(previous, next)
    expect(delta.added.map((d) => d.id)).toEqual(['linux:/dev/sde'])
    expect(delta.removed.map((d) => d.id)).toEqual(['linux:/dev/sdd'])
    expect(delta.changed.map((d) => d.id)).toEqual(['linux:/dev/sdc'])
  })

  it('does not mutate either scan', () => {
    const previous = scan([drive()])
    const next = scan([])
    const snapshot = JSON.stringify(previous)
    diffDriveScans(previous, next)
    expect(JSON.stringify(previous)).toBe(snapshot)
  })
})

describe('describeDriveDelta', () => {
  it('summarises connections and disconnections', () => {
    expect(describeDriveDelta({ added: [drive()], removed: [drive()], changed: [] })).toBe('1 connected · 1 disconnected')
  })

  it('includes changes', () => {
    expect(describeDriveDelta({ added: [], removed: [], changed: [drive(), drive()] })).toBe('2 changed')
  })
})