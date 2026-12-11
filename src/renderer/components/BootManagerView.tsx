import { useCallback, useEffect, useState } from 'react'
import type { BootSecurityStatus, GrubConfigResult, GrubDistro } from '../../shared/boot'

const SECURE_LABEL: Record<BootSecurityStatus['secureBoot'], string> = {
  enabled: 'Enabled',
  disabled: 'Disabled',
  unsupported: 'Not supported here',
  unknown: 'Unknown'
}
const FIRMWARE_LABEL: Record<BootSecurityStatus['firmwareMode'], string> = {
  uefi: 'UEFI',
  'legacy-bios': 'Legacy BIOS',
  unknown: 'Unknown'
}

function StatusCard({ label, value, tone = '' }: { label: string; value: string; tone?: string }) {
  return <div className="card boot-stat"><span className="boot-stat-label">{label}</span><strong className={tone}>{value}</strong></div>
}

export function BootManagerView() {
  const [status, setStatus] = useState<BootSecurityStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [distro, setDistro] = useState<GrubDistro>('mint')
  const [isoPath, setIsoPath] = useState('/ISO/linuxmint-22.3-cinnamon-64bit.iso')
  const [title, setTitle] = useState('Linux Mint 22.3 Cinnamon')
  const [secureBootEnabled, setSecureBootEnabled] = useState(false)
  const [generated, setGenerated] = useState<GrubConfigResult | null>(null)
  const [copied, setCopied] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await window.bootguardian.inspectBoot()
      setStatus(result)
      setSecureBootEnabled(result.secureBoot === 'enabled')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const generate = async () => {
    setError('')
    setGenerated(null)
    setCopied(false)
    try {
      const result = await window.bootguardian.buildGrubConfig({ distro, isoPath, title }, secureBootEnabled)
      setGenerated(result)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const copyConfig = async () => {
    if (!generated) return
    try {
      await navigator.clipboard.writeText(generated.config)
      setCopied(true)
    } catch {
      setError('Clipboard indisponível. Selecione e copie o texto da configuração manualmente.')
    }
  }

  const secureTone = status?.secureBoot === 'enabled' ? 'tone-good' : status?.secureBoot === 'disabled' ? 'tone-warn' : ''

  return (
    <div className="page boot-page">
      <header className="page-heading-row">
        <div>
          <p className="eyebrow">BOOT ENVIRONMENT</p>
          <h1>Boot Manager</h1>
          <p className="muted-note">Inspeção UEFI/Secure Boot e gerador de menu GRUB para ISOs.</p>
        </div>
        <button className="btn btn-ghost" onClick={() => void refresh()} disabled={loading}>
          {loading ? 'Checking…' : '↻ Refresh status'}
        </button>
      </header>

      {error && <div className="error-banner boot-error">{error}</div>}

      <section className="boot-status-grid" aria-label="Boot status">
        <StatusCard label="Firmware" value={loading ? 'Checking…' : FIRMWARE_LABEL[status?.firmwareMode ?? 'unknown']} />
        <StatusCard label="Secure Boot" value={loading ? 'Checking…' : SECURE_LABEL[status?.secureBoot ?? 'unknown']} tone={secureTone} />
        <StatusCard label="Bootloader" value={loading ? 'Checking…' : status?.bootloader ?? 'Unknown'} />
        <StatusCard label="GRUB" value={loading ? 'Checking…' : status?.grubAvailable ? 'Available' : 'Not detected'} tone={status?.grubAvailable ? 'tone-good' : ''} />
      </section>

      {status?.grubVersion && <p className="muted-note boot-version">{status.grubVersion}</p>}

      {status?.warnings.map((warning) => (
        <div className="card boot-warning" key={warning}><strong>Notice</strong><p>{warning}</p></div>
      ))}

      <section className="card boot-config-card">
        <div className="card-header">
          <div><h2>GRUB ISO menu builder</h2><p className="muted-note">Gera um trecho de configuração para revisão. Não instala GRUB nem grava no pendrive.</p></div>
          <span className="badge badge-strong">Preview only</span>
        </div>
        <div className="form-grid">
          <label>Distribution
            <select value={distro} onChange={(event) => {
              const next = event.target.value as GrubDistro
              setDistro(next)
              if (next === 'mint') { setIsoPath('/ISO/linuxmint-22.3-cinnamon-64bit.iso'); setTitle('Linux Mint 22.3 Cinnamon') }
              if (next === 'zorin') { setIsoPath('/ISO/Zorin-OS-18.2-Lite-64-bit.iso'); setTitle('Zorin OS 18.2 Lite') }
              if (next === 'ubuntu') { setIsoPath('/ISO/ubuntu.iso'); setTitle('Ubuntu') }
              if (next === 'debian') { setIsoPath('/ISO/debian.iso'); setTitle('Debian') }
              if (next === 'custom') { setIsoPath('/ISO/custom.iso'); setTitle('Custom Linux ISO') }
              setGenerated(null)
            }}>
              <option value="mint">Linux Mint (Casper)</option>
              <option value="zorin">Zorin OS (Casper)</option>
              <option value="ubuntu">Ubuntu (Casper)</option>
              <option value="debian">Debian Installer</option>
              <option value="custom">Custom Casper ISO</option>
            </select>
          </label>
          <label>Menu title
            <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={100} />
          </label>
          <label className="full-width">ISO path on the USB partition
            <input value={isoPath} onChange={(event) => setIsoPath(event.target.value)} placeholder="/ISO/linuxmint.iso" spellCheck={false} />
          </label>
          <div className="full-width secure-mode-row">
            <div><strong>Secure Boot mode</strong><p className="muted-note">Use the detected state as a starting point. This setting only changes the generated notes.</p></div>
            <label className="checkbox secure-toggle"><input type="checkbox" checked={secureBootEnabled} onChange={(event) => { setSecureBootEnabled(event.target.checked); setGenerated(null) }} /> Secure Boot enabled</label>
          </div>
          <div className="form-actions">
            <button className="btn btn-primary" onClick={() => void generate()}>Generate GRUB preview</button>
          </div>
        </div>
      </section>

      {generated && (
        <section className="card generated-config">
          <div className="card-header"><h2>Generated configuration</h2><button className="btn btn-ghost small" onClick={() => void copyConfig()}>{copied ? 'Copied' : 'Copy config'}</button></div>
          <div className={`boot-guidance ${generated.mode === 'secure-boot' ? 'boot-guidance-warn' : ''}`}>
            <strong>{generated.mode === 'secure-boot' ? 'Secure Boot compatibility' : 'Standard GRUB mode'}</strong>
            <p>{generated.secureBootNote}</p>
          </div>
          <textarea className="grub-output" value={generated.config} readOnly rows={10} aria-label="Generated GRUB configuration" />
        </section>
      )}

      <section className="card boot-boundary">
        <h2>Safety boundary</h2>
        <ul>
          <li>BootGuardian never disables Secure Boot or changes firmware settings.</li>
          <li>Signed shim and signed GRUB are required when Secure Boot is enabled; unsigned EFI binaries are not treated as compatible.</li>
          <li>ISO loopback can fail under Secure Boot lockdown, depending on signed modules and the distribution kernel.</li>
          <li>This page only inspects the current boot state and generates text. It does not write to EFI partitions, NVRAM, disks, or USB drives.</li>
        </ul>
      </section>

      {status?.efiEntries.length ? (
        <section className="card">
          <h2>Detected firmware entries</h2>
          <ul className="efi-entry-list">{status.efiEntries.map((entry) => <li key={entry}>{entry}</li>)}</ul>
        </section>
      ) : null}
      {status && <p className="muted-note boot-checked">Read-only inspection · checked {new Date(status.checkedAt).toLocaleString()}</p>}
    </div>
  )
}
