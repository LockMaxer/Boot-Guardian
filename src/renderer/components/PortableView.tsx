import { useCallback, useEffect, useState } from 'react'
import type { BootGuardianApi, PortableStatus } from '../../shared/types'

/**
 * Portable deployment panel.
 *
 * Two concerns are deliberately kept apart and labelled as such:
 *
 *  1. **Running** from removable media — the executable lives on a pendrive.
 *     This alone changes nothing about where data is stored.
 *  2. **Storing** data on removable media — strictly opt-in via an environment
 *     variable or a marker file next to the executable.
 *
 * `getDataDir` is part of the `BootGuardianApi` contract, so it is called
 * straight off the frozen preload allowlist. A local widening of that type here
 * would be the one call site that bypassed the single typed surface, and it
 * would keep compiling after the method was removed from the preload.
 */

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return String(error)
}

function readDataDir(): Promise<string> {
  return window.bootguardian.getDataDir()
}

export function PortableView() {
  const [status, setStatus] = useState<PortableStatus | null>(null)
  const [dataDir, setDataDir] = useState<string | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const [portable, dir] = await Promise.all([
        window.bootguardian.getPortableStatus(),
        readDataDir().catch(() => null)
      ])
      setStatus(portable)
      setDataDir(dir)
    } catch (caught) {
      setError(messageOf(caught))
    }
  }, [])

  useEffect(() => { void load() }, [load])

  return (
    <div className="portable-page">
      <div className="card notice notice-strong">
        <div>
          <div className="notice-title">Running from a pendrive is not the same as storing on it</div>
          <p>
            BootGuardian can be launched from removable media without moving any of its data there. Data storage on
            removable media is a separate, explicit choice — merely copying the app onto a pendrive never writes
            settings or logs onto it.
          </p>
        </div>
      </div>

      {error && <div className="inline-error">Could not read the portable status: {error}</div>}
      {!status && !error && <p className="empty">Reading portable status…</p>}

      {status && (
        <>
          <div className="card">
            <div className="card-header">
              <h2>This run</h2>
              <span className={`badge ${status.portable ? 'badge-ok' : ''}`}>
                {status.portable ? 'portable data mode' : 'standard installed run'}
              </span>
            </div>
            <dl className="kv">
              <dt>Portable data mode</dt>
              <dd>{status.portable ? 'Yes — data is stored next to the executable' : 'No — data uses the OS user-data location'}</dd>

              <dt>How it was detected</dt>
              <dd>
                {status.marker ? <code>{status.marker}</code> : <span className="muted-note">not detected — no marker file and no environment variable</span>}
              </dd>

              <dt>Executable directory</dt>
              <dd><code className="path">{status.executableDir}</code></dd>

              <dt>Data directory</dt>
              <dd>
                <code className="path">{status.dataDir}</code>
                <span className={`badge ${status.writable ? 'badge-ok' : 'badge-warn'}`}>
                  {status.writable ? 'writable' : 'not writable'}
                </span>
              </dd>

              <dt>Data directory (reported now)</dt>
              <dd>
                {dataDir ? <code className="path">{dataDir}</code> : <span className="muted-note">unavailable</span>}
              </dd>
            </dl>
          </div>

          <div className="card">
            <h2>Secrets policy</h2>
            <p className="policy-text">{status.secretsPolicy}</p>
            <p className="muted-note">
              BootGuardian never writes an API key to removable media. Keys are held by the operating system's
              encrypted secret storage; when that is unavailable on a portable run, keys stay in memory for the session
              only.
            </p>
          </div>

          <div className="card">
            <h2>Storing data on removable media — how to opt in</h2>
            <p>
              Do either of these, next to the BootGuardian executable, then restart the app:
            </p>
            <ol className="portable-steps">
              <li>
                <strong>Marker file.</strong> Create an empty file named <code>BootGuardian.portable</code> in the same
                directory as the executable.
              </li>
              <li>
                <strong>Environment variable.</strong> Launch with <code>BOOTGUARDIAN_PORTABLE=1</code> in the
                environment.
              </li>
            </ol>
            <p className="muted-note">
              Data is then written to a <code>BootGuardian-Data</code> folder beside the executable. Neither step
              changes any repair behaviour: every command still needs its own explicit approval.
            </p>
            <p className="inline-warn">
              Running BootGuardian from a pendrive without one of these two steps does <strong>not</strong> move your
              settings there. Your settings and logs stay in the operating system's normal user-data location.
            </p>
          </div>
        </>
      )}
    </div>
  )
}
