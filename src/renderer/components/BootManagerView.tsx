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
          <p className="eyebrow">AMBIENTE DE INICIALIZAÇÃO</p>
          <h1>Boot Manager</h1>
          <p className="muted-note">Visão do firmware, segurança de inicialização e ferramentas GRUB.</p>
        </div>
        <button className="btn btn-ghost" onClick={() => void refresh()} disabled={loading}>
          {loading ? 'Checking…' : '↻ Refresh status'}
        </button>
      </header>

      {error && <div className="error-banner boot-error">{error}</div>}

      <section className="boot-status-grid" aria-label="Boot status">
        <StatusCard label="Firmware" value={loading ? 'Verificando…' : FIRMWARE_LABEL[status?.firmwareMode ?? 'unknown']} />
        <StatusCard label="Secure Boot" value={loading ? 'Verificando…' : SECURE_LABEL[status?.secureBoot ?? 'unknown']} tone={secureTone} />
        <StatusCard label="Bootloader" value={loading ? 'Verificando…' : status?.bootloader ?? 'Unknown'} />
        <StatusCard label="GRUB" value={loading ? 'Verificando…' : status?.grubAvailable ? 'Available' : 'Not detected'} tone={status?.grubAvailable ? 'tone-good' : ''} />
      </section>

      {status?.grubVersion && <p className="muted-note boot-version">{status.grubVersion}</p>}

      {status?.warnings.map((warning) => (
        <div className="card boot-warning" key={warning}><strong>Aviso</strong><p>{warning}</p></div>
      ))}

      <section className="card boot-config-card">
        <div className="card-header">
          <div><h2>Gerador de menu GRUB para ISO</h2><p className="muted-note">Cria uma prévia revisável. Não instala o GRUB nem altera unidades.</p></div>
          <span className="badge badge-strong">Somente prévia</span>
        </div>
        <div className="form-grid">
          <label>Distribuição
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
              <option value="custom">ISO Casper personalizada</option>
            </select>
          </label>
          <label>Nome no menu
            <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={100} />
          </label>
          <label className="full-width">Caminho da ISO na unidade
            <input value={isoPath} onChange={(event) => setIsoPath(event.target.value)} placeholder="/ISO/linuxmint.iso" spellCheck={false} />
          </label>
          <div className="full-width secure-mode-row">
            <div><strong>Modo Secure Boot</strong><p className="muted-note">Usa o estado detectado como referência. Esta opção altera apenas as orientações da prévia.</p></div>
            <label className="checkbox secure-toggle"><input type="checkbox" checked={secureBootEnabled} onChange={(event) => { setSecureBootEnabled(event.target.checked); setGenerated(null) }} /> Secure Boot habilitado</label>
          </div>
          <div className="form-actions">
            <button className="btn btn-primary" onClick={() => void generate()}>Gerar prévia do GRUB</button>
          </div>
        </div>
      </section>

      {generated && (
        <section className="card generated-config">
          <div className="card-header"><h2>Configuração gerada</h2><button className="btn btn-ghost small" onClick={() => void copyConfig()}>{copied ? 'Copiado' : 'Copiar configuração'}</button></div>
          <div className={`boot-guidance ${generated.mode === 'secure-boot' ? 'boot-guidance-warn' : ''}`}>
            <strong>{generated.mode === 'secure-boot' ? 'Compatibilidade com Secure Boot' : 'Modo GRUB padrão'}</strong>
            <p>{generated.secureBootNote}</p>
          </div>
          <textarea className="grub-output" value={generated.config} readOnly rows={10} aria-label="Generated GRUB configuration" />
        </section>
      )}

      <section className="card boot-boundary">
        <h2>Limites de segurança</h2>
        <ul>
          <li>O BootGuardian não desativa o Secure Boot nem altera as configurações do firmware.</li>
          <li>Com Secure Boot habilitado, são necessários shim e GRUB assinados; binários EFI sem assinatura não são considerados compatíveis.</li>
          <li>A inicialização de ISO por loopback pode falhar com o bloqueio do Secure Boot, dependendo dos módulos assinados e do kernel da distribuição.</li>
          <li>Esta página apenas inspeciona o estado atual e gera texto. Não grava em partições EFI, NVRAM, discos ou unidades USB.</li>
        </ul>
      </section>

      {status?.efiEntries.length ? (
        <section className="card">
          <h2>Entradas de firmware detectadas</h2>
          <ul className="efi-entry-list">{status.efiEntries.map((entry) => <li key={entry}>{entry}</li>)}</ul>
        </section>
      ) : null}
      {status && <p className="muted-note boot-checked">Inspeção somente leitura · verificado em {new Date(status.checkedAt).toLocaleString()}</p>}
    </div>
  )
}
