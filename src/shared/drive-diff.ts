import type { DriveScanResult, ExternalDrive } from './types'

/**
 * Drive-scan diffing.
 *
 * The USB & External Drives view rescans on an interval so a pendrive that is
 * plugged in or pulled out shows up without a restart. This module computes
 * what changed between two scans, so the UI can say "added" / "removed"
 * instead of just re-rendering an identical list.
 *
 * Pure and platform-independent: no device access, no subprocess, so it is
 * unit-testable without any hardware attached.
 */

export interface DriveScanDelta {
  added: ExternalDrive[]
  removed: ExternalDrive[]
  /** Same device, but size, partitions, mount state or flags changed. */
  changed: ExternalDrive[]
}

/**
 * A stable signature of everything the UI displays about a drive. Two scans
 * with the same signature are indistinguishable to the user.
 */
export function driveSignature(drive: ExternalDrive): string {
  return JSON.stringify({
    devicePath: drive.devicePath,
    model: drive.model ?? null,
    kind: drive.kind,
    interface: drive.interface,
    removable: drive.removable,
    sizeBytes: drive.sizeBytes,
    partitions: drive.partitions.map((p) => ({
      device: p.device,
      label: p.label ?? null,
      fileSystem: p.fileSystem ?? null,
      sizeBytes: p.sizeBytes,
      usedBytes: p.usedBytes ?? null,
      freeBytes: p.freeBytes ?? null,
      mountPoint: p.mountPoint ?? null,
      mountState: p.mountState,
      isBootPartition: p.isBootPartition,
      isEfi: p.isEfi,
      readOnly: p.readOnly
    })),
    bootIndicators: [...drive.bootIndicators].sort()
  })
}

/** Diffs two scans. A null previous scan reports every drive as added. */
export function diffDriveScans(previous: DriveScanResult | null, next: DriveScanResult): DriveScanDelta {
  const before = new Map<string, string>()
  for (const drive of previous?.drives ?? []) before.set(drive.id, driveSignature(drive))

  const added: ExternalDrive[] = []
  const changed: ExternalDrive[] = []
  const seen = new Set<string>()

  for (const drive of next.drives) {
    seen.add(drive.id)
    const signature = driveSignature(drive)
    const prior = before.get(drive.id)
    if (prior === undefined) added.push(drive)
    else if (prior !== signature) changed.push(drive)
  }

  const removed = (previous?.drives ?? []).filter((drive) => !seen.has(drive.id))
  return { added, removed, changed }
}

/** One-line human summary of a delta, used for the change banner. */
export function describeDriveDelta(delta: DriveScanDelta): string {
  const parts: string[] = []
  if (delta.added.length > 0) parts.push(`${delta.added.length} connected`)
  if (delta.removed.length > 0) parts.push(`${delta.removed.length} disconnected`)
  if (delta.changed.length > 0) parts.push(`${delta.changed.length} changed`)
  return parts.length > 0 ? parts.join(' · ') : 'No changes'
}