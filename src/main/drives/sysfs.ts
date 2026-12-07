import { readFile } from 'node:fs/promises'

/**
 * Read-only sysfs access.
 *
 * These attributes are world-readable and require no privileges and no
 * subprocess, which makes them more reliable than `udevadm` on locked-down
 * systems (and inside sandboxes that block /run/udev). Nothing here writes.
 */
export interface SysfsDiskAttributes {
  removable: boolean
  rotational?: boolean
  model?: string
  vendor?: string
  serial?: string
  logicalBlockSize?: number
  physicalBlockSize?: number
  sectorCount?: number
}

async function readTrim(path: string): Promise<string | undefined> {
  try {
    const value = (await readFile(path, 'utf8')).trim()
    return value.length > 0 ? value : undefined
  } catch {
    return undefined
  }
}

function truthy(value: string | undefined): boolean {
  return value === '1' || value?.toLowerCase() === 'true'
}

/** Reads the attributes of `/sys/block/<name>`. Missing files are simply absent. */
export async function readDiskAttributes(blockName: string): Promise<SysfsDiskAttributes> {
  const base = `/sys/block/${blockName}`
  const [removableRaw, rotationalRaw, model, vendor, serial, logicalRaw, physicalRaw, sectorsRaw] = await Promise.all([
    readTrim(`${base}/removable`),
    readTrim(`${base}/queue/rotational`),
    readTrim(`${base}/device/model`),
    readTrim(`${base}/device/vendor`),
    readTrim(`${base}/device/serial`),
    readTrim(`${base}/queue/logical_block_size`),
    readTrim(`${base}/queue/physical_block_size`),
    readTrim(`${base}/size`)
  ])

  const logical = logicalRaw !== undefined ? Number(logicalRaw) : undefined
  const sectors = sectorsRaw !== undefined ? Number(sectorsRaw) : undefined

  return {
    removable: truthy(removableRaw),
    rotational: rotationalRaw === undefined ? undefined : truthy(rotationalRaw),
    model,
    vendor,
    serial,
    logicalBlockSize: logical !== undefined && Number.isFinite(logical) ? logical : undefined,
    physicalBlockSize: physicalRaw !== undefined && Number.isFinite(Number(physicalRaw)) ? Number(physicalRaw) : undefined,
    sectorCount: sectors !== undefined && Number.isFinite(sectors) ? sectors : undefined
  }
}

/** True when `/sys/block/<name>` exists at all. */
export async function blockDeviceExists(blockName: string): Promise<boolean> {
  return (await readTrim(`/sys/block/${blockName}/dev`)) !== undefined
}