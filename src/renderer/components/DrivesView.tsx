import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  DrivePartition,
  DriveScanDelta,
  DriveScanResult,
  ExternalDrive,
  FileSystemId,
  MountState
} from '../../shared/types'
import { diffDriveScans, describeDriveDelta } from '../../shared/drive-diff'
import { formatBytes, formatPercent } from '../../shared/format'

/**
 * "USB & EXTERNAL DRIVES" — identification and diagnostics only.
 *
 * BootGuardian never formats, partitions, mounts, unmounts, writes to or repairs
 * anything on this page. Every device fact here comes from a read-only scan in
 * the main process. The panel rescans on an interval and diffs consecutive
 * scans, so a pendrive being plugged in or pulled out is visible immediately.
 *
 * Internal disks live in a separate collapsed section so a single pendrive is
 * never lost among them.
 */

const RESCAN_INTERVAL_MS = 5000

const INTERFACE_LABEL: Record<string, string> = {
  usb: 'USB',
  thunderbolt: 'Thunderbolt',
  nvme: 'NVMe',
  sata: 'SATA',
  sd: 'SD',
  virtual: 'Virtual',
  unknown: 'Unknown'
}

const KIND_LABEL: Record<string, string> = {
  'usb-flash': 'USB flash drive',
  'external-hdd': 'External hard disk',
  'external-ssd': 'External SSD',
  'sd-card': 'SD card',
  'card-reader': 'Card reader',
  'removable-other': 'Removable device',
  internal: 'Internal disk'
}

const MOUNT_LABEL: Record<MountState, string> = {
  mounted: 'mounted',
  'not-mounted': 'not mounted',
  unknown: 'unknown'
}

const MOUNT_TONE: Record<MountState, string> = {
  mounted: 'badge-ok',
  'not-mounted': 'badge-warn',
  unknown: 'badge'
}

function interfaceLabel(value: string): string {
  return INTERFACE_LABEL[value] ?? value
}

function kindLabel(value: string): string {
  return KIND_LABEL[value] ?? value
}

function fileSystemLabel(value: FileSystemId | undefined): string {
  return value ?? 'unknown'
}

function driveName(drive: ExternalDrive): string {
  return drive.model?.trim() || drive.devicePath
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return String(error)
}

function PartitionRows({ partitions }: { partitions: DrivePartition[] }) {
  if (partitions.length === 0) {
    return <p className="muted-note">No partition table on this device — no filesystem was found to inspect.</p>
  }
  return (
    <table className="partition-table">
      <thead>
        <tr>
          <th scope="col">Device</th>
          <th scope="col">Label / FS</th>
          <th scope="col">Size</th>
          <th scope="col">Used / free</th>
          <th scope="col">Mount</th>
          <th scope="col">Flags</th>
        </tr>
      </thead>
      <tbody>
        {partitions.map((partition) => {
          const used =
            typeof partition.usedBytes === 'number' && typeof partition.freeBytes === 'number'
              ? partition.sizeBytes > 0
                ? formatPercent(partition.usedBytes / partition.sizeBytes)
                : null
              : null
          return (
            <tr
              key={partition.id}
              className={partition.mountState === 'not-mounted' ? 'is-not-mounted' : ''}
            >
              <td>
                <code>{partition.device}</code>
                {partition.name && partition.name !== partition.device && (
                  <span className="muted-note"> {partition.name}</span>
                )}
              </td>
              <td>
                <span className="partition-label">{partition.label ?? '—'}</span>
                <span className="kind-badge">{fileSystemLabel(partition.fileSystem)}</span>
              </td>
              <td>{formatBytes(partition.sizeBytes)}</td>
              <td>
                {typeof partition.usedBytes === 'number' || typeof partition.freeBytes === 'number' ? (
                  <>
                    {typeof partition.usedBytes === 'number' ? formatBytes(partition.usedBytes) : '—'}
                    {' / '}
                    {typeof partition.freeBytes === 'number' ? formatBytes(partition.freeBytes) : '—'}
                    {used && <span className="muted-note"> ({used})</span>}
                  </>
                ) : (
                  '—'
                )}
              </td>
              <td>
                <span className={`badge ${MOUNT_TONE[partition.mountState]}`}>
                  {MOUNT_LABEL[partition.mountState]}
                </span>
                {partition.mountPoint && <code className="mount-point">{partition.mountPoint}</code>}
              </td>
              <td>
                <span className="flag-row">
                  {partition.isEfi && <span className="badge badge-strong">EFI</span>}
                  {partition.isBootPartition && <span className="badge badge-strong">boot</span>}
                  {partition.readOnly && <span className="badge">read-only</span>}
                  {/* Only a partition the collector positively reported as
                      writable gets a dash; an unknown flag shows nothing rather
                      than implying the partition is safe to write to. */}
                  {partition.readOnly === false &&
                    !partition.isEfi &&
                    !partition.isBootPartition && <span className="muted-note">—</span>}
                </span>
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function DriveCard({ drive }: { drive: ExternalDrive }) {
  const notMounted = drive.partitions.filter((partition) => partition.mountState === 'not-mounted')
  return (
    <article className="card drive-card">
      <header className="drive-head">
        <div className="drive-title">
          <strong>{driveName(drive)}</strong>
          <span className="kind-badge">{kindLabel(drive.kind)}</span>
          <span className="badge">{interfaceLabel(drive.interface)}</span>
          <span className={`badge ${drive.removable ? 'badge-warn' : ''}`}>
            {drive.removable ? 'removable' : 'not removable'}
          </span>
          {notMounted.length > 0 && <span className="badge badge-warn">{notMounted.length} not mounted</span>}
        </div>
        <div className="drive-size">{formatBytes(drive.sizeBytes)}</div>
      </header>

      <dl className="drive-facts">
        <dt>Device</dt>
        <dd><code>{drive.devicePath}</code></dd>
        {drive.vendor && (<><dt>Vendor</dt><dd>{drive.vendor}</dd></>)}
        {drive.serial && (<><dt>Serial</dt><dd>{drive.serial}</dd></>)}
        {drive.revision && (<><dt>Revision</dt><dd>{drive.revision}</dd></>)}
        {(typeof drive.logicalSectorSize === 'number' || typeof drive.physicalSectorSize === 'number') && (
          <>
            <dt>Sectors</dt>
            <dd>
              {typeof drive.logicalSectorSize === 'number' ? `${drive.logicalSectorSize} B logical` : ''}
              {typeof drive.logicalSectorSize === 'number' && typeof drive.physicalSectorSize === 'number' ? ' · ' : ''}
              {typeof drive.physicalSectorSize === 'number' ? `${drive.physicalSectorSize} B physical` : ''}
            </dd>
          </>
        )}
      </dl>

      <div className="drive-section">
        <h4>Partitions</h4>
        <PartitionRows partitions={drive.partitions} />
      </div>

      {drive.bootIndicators.length > 0 && (
        <div className="drive-section">
          <h4>Boot indicators</h4>
          <ul className="drive-bullets">
            {drive.bootIndicators.map((indicator) => (
              <li key={indicator}>{indicator}</li>
            ))}
          </ul>
        </div>
      )}

      {drive.notes.length > 0 && (
        <div className="drive-section">
          <h4>Notes</h4>
          <ul className="drive-bullets muted">
            {drive.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      )}
    </article>
  )
}

export function DrivesView() {
  const [scan, setScan] = useState<DriveScanResult | null>(null)
  const [delta, setDelta] = useState<DriveScanDelta | null>(null)
  const [error, setError] = useState('')
  const [scanning, setScanning] = useState(true)
  const [showInternal, setShowInternal] = useState(false)
  const previousRef = useRef<DriveScanResult | null>(null)
  const inFlightRef = useRef(false)
  const aliveRef = useRef(true)

  const scanOnce = useCallback(async () => {
    if (inFlightRef.current) return
    inFlightRef.current = true
    setScanning(true)
    try {
      const next = await window.bootguardian.scanDrives()
      if (!aliveRef.current) return
      setDelta(diffDriveScans(previousRef.current, next))
      previousRef.current = next
      setScan(next)
      setError('')
    } catch (caught) {
      if (aliveRef.current) setError(messageOf(caught))
    } finally {
      inFlightRef.current = false
      if (aliveRef.current) setScanning(false)
    }
  }, [])

  useEffect(() => {
    aliveRef.current = true
    void scanOnce()
    const timer = setInterval(() => { void scanOnce() }, RESCAN_INTERVAL_MS)
    return () => {
      aliveRef.current = false
      clearInterval(timer)
    }
  }, [scanOnce])

  const drives = scan?.drives ?? []
  const external = drives.filter((drive) => drive.kind !== 'internal')
  const internal = drives.filter((drive) => drive.kind === 'internal')
  const deltaText = delta ? describeDriveDelta(delta) : ''

  return (
    <div className="drives-page">
      <div className="card notice notice-strong">
        <div>
          <div className="notice-title">Identification and diagnostics only — read-only</div>
          <p>
            BootGuardian never formats, partitions, mounts, unmounts, writes to or repairs any device on this page. It
            only reads what the system already reports. Any repair of a boot problem stays a separate, explicit
            per-command approval in the Repair Plan tab — nothing here is ever changed automatically.
          </p>
        </div>
      </div>

      <div className="card drives-toolbar">
        <div className="drives-toolbar-info">
          <h2>USB & external drives</h2>
          <span className="muted-note">
            {scan ? `Scanned ${new Date(scan.scannedAt).toLocaleTimeString()} · ${scan.platform}` : 'Scanning…'}
            {scanning ? ' · scanning' : ''}
          </span>
        </div>
        <button type="button" className="btn btn-ghost" onClick={() => void scanOnce()} disabled={scanning}>
          {scanning ? 'Scanning…' : 'Rescan now'}
        </button>
      </div>

      {error && <div className="inline-error">Drive scan failed: {error}</div>}

      {delta && (delta.added.length > 0 || delta.removed.length > 0 || delta.changed.length > 0) && (
        <div className="card change-banner">
          <strong>{deltaText}</strong>
          {delta.added.length > 0 && (
            <span className="change-group">
              <span className="badge badge-ok">connected</span>
              {delta.added.map((drive) => (
                <span key={drive.id} className="change-name">{driveName(drive)}</span>
              ))}
            </span>
          )}
          {delta.removed.length > 0 && (
            <span className="change-group">
              <span className="badge badge-warn">disconnected</span>
              {delta.removed.map((drive) => (
                <span key={drive.id} className="change-name">{driveName(drive)}</span>
              ))}
            </span>
          )}
          {delta.changed.length > 0 && (
            <span className="change-group">
              <span className="badge">changed</span>
              {delta.changed.map((drive) => (
                <span key={drive.id} className="change-name">{driveName(drive)}</span>
              ))}
            </span>
          )}
        </div>
      )}

      <section className="drive-section-block">
        <h3 className="section-heading">
          External & removable devices <span className="muted-note">{external.length} found</span>
        </h3>
        {external.length === 0 ? (
          <div className="card empty-state-inline">
            <p>No external or removable devices were found.</p>
            <p className="muted-note">
              Plug in a USB drive, SD card or external disk — this view rescans every five seconds and will list it
              without a restart.
            </p>
          </div>
        ) : (
          <div className="drive-grid">
            {external.map((drive) => (
              <DriveCard key={drive.id} drive={drive} />
            ))}
          </div>
        )}
      </section>

      <section className="drive-section-block">
        <button
          type="button"
          className="disclosure"
          aria-expanded={showInternal}
          onClick={() => setShowInternal((prev) => !prev)}
        >
          <span className={`disclosure-arrow ${showInternal ? 'is-open' : ''}`} aria-hidden="true">▸</span>
          Internal disks <span className="muted-note">{internal.length} — collapsed so external devices stay visible</span>
        </button>
        {showInternal && (
          internal.length === 0 ? (
            <p className="muted-note">No internal disks were reported.</p>
          ) : (
            <div className="drive-grid">
              {internal.map((drive) => (
                <DriveCard key={drive.id} drive={drive} />
              ))}
            </div>
          )
        )}
      </section>

      {scan && (
        <section className="card">
          <h3>Scan details</h3>
          <div className="tools-row">
            {scan.tools.length === 0 ? (
              <span className="muted-note">No scan tools were reported.</span>
            ) : (
              scan.tools.map((tool) => (
                <span key={tool.name} className={`badge ${tool.available ? 'badge-ok' : 'badge-warn'}`}>
                  {tool.name}: {tool.available ? 'available' : 'missing'}
                </span>
              ))
            )}
          </div>
          {scan.errors.length > 0 && (
            <ul className="drive-bullets muted">
              {scan.errors.map((scanError) => (
                <li key={scanError}>{scanError}</li>
              ))}
            </ul>
          )}
          {scan.errors.length === 0 && <p className="muted-note">No scan errors were reported.</p>}
          <p className="muted-note">
            A missing tool means the scan could not read that detail; it never means BootGuardian tried to change
            anything.
          </p>
        </section>
      )}
    </div>
  )
}
