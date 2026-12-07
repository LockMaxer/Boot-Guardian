import type { DriveScanResult, ExternalDrive, PlatformId } from '../../shared/types'
import { LinuxDriveCollector } from './linux'
import { WindowsDriveCollector } from './windows'
import { MacOsDriveCollector } from './macos'
import type { DriveCollector } from './types'

export { LinuxDriveCollector } from './linux'
export { WindowsDriveCollector } from './windows'
export { MacOsDriveCollector } from './macos'
export * from './parse'
export * from './types'

function collectorFor(platform: PlatformId): DriveCollector {
  if (platform === 'win32') return new WindowsDriveCollector()
  if (platform === 'darwin') return new MacOsDriveCollector()
  return new LinuxDriveCollector()
}

/**
 * Scans attached storage. Strictly read-only: every underlying command only
 * queries the kernel, the firmware or the mount table. This function never
 * formats, partitions, mounts, unmounts or writes to a device, and never
 * elevates privileges on its own.
 */
export async function scanExternalDrives(platform: PlatformId = process.platform as PlatformId): Promise<DriveScanResult> {
  const collector = collectorFor(platform)
  const { drives, errors } = await collector.collect()
  return {
    schemaVersion: 1,
    scannedAt: new Date().toISOString(),
    platform,
    readOnly: true,
    drives,
    tools: collector.tools,
    errors
  }
}

/** Convenience helper used by the UI and tests. */
export function countExternal(drives: ExternalDrive[]): number {
  return drives.filter((drive) => drive.kind !== 'internal').length
}