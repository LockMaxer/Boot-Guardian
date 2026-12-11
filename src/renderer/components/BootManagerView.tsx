import { useCallback, useEffect, useState } from 'react'
import type { BootSecurityStatus, GrubConfigResult, GrubDistro } from '../../shared/boot'

const SECURE_LABEL: Record<BootSecurityStatus['secureBoot'], string> = {
  enabled: 'Ativado',
  disabled: 'Desativado',
  unsupported: 'Não disponível',
  unknown: 'Não foi possível verificar'
}
const FIRMWARE_LABEL: Record<BootSecurityStatus['firmwareMode'], string> = {
  uefi: 'UEFI',
  'legacy-bios': 'BIOS legado',
  unknown: 'Não identificado'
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
      setError('Não foi possível copiar automaticamente. Você ainda pode selecionar e copiar o texto abaixo.')
    }
  }

  const secureTone = status?.secureBoot === 'enabled' ? 'tone-good' : status?.secureBoot === 'disabled' ? 'tone-warn' : ''

  return (
    <div className="page boot-page">
      <header className="page-heading-row">
        <div>
          <p className="eyebrow">INICIALIZAÇÃO DO COMPUTADOR</p>
          <h1>Boot Manager</h1>
          <p className="muted-note">Confira como o computador inicia, veja os carregadores encontrados e prepare opções para iniciar outros sistemas.</p>
        </div>
        <button className="btn btn-ghost" onClick={() => void refresh()} disabled={loading}>
          {loading ? 'Verificando…' : '↻ Atualizar informações'}
        </button>
      </header>

      {error && <div className="error-banner boot-error" role="alert">{error}</div>}

      <section aria-labelledby="boot-status-title">
        <div className="section-title-row">
          <div><span className="eyebrow">LEITURA DO SISTEMA</span><h2 id="boot-status-title">Como está a inicialização</h2></div>
          <span className="muted-note">Consulta somente leitura</span>
        </div>
        <div className="boot-status-grid" aria-label="Resumo da inicialização">
          <StatusCard label="Modo de firmware" value={loading ? 'Verificando…' : FIRMWARE_LABEL[status?.firmwareMode ?? 'unknown']} />
          <StatusCard label="Secure Boot" value={loading ? 'Verificando…' : SECURE_LABEL[status?.secureBoot ?? 'unknown']} tone={secureTone} />
          <StatusCard label="Carregador detectado" value={loading ? 'Verificando…' : status?.bootloader ?? 'Não identificado'} />
          <StatusCard label="GRUB" value={loading ? 'Verificando…' : status?.grubAvailable ? 'Encontrado' : 'Não encontrado'} tone={status?.grubAvailable ? 'tone-good' : ''} />
        </div>
      </section>

      {status?.grubVersion && <p className="muted-note boot-version">Versão identificada: {status.grubVersion}</p>}

      {status?.warnings.map((warning) => (
        <div className="card boot-warning" key={warning}><strong>Atenção</strong><p>{warning}</p></div>
      ))}

      {status?.efiEntries.length ? (
        <section className="card">
          <div className="card-header"><div><h2>Opções de inicialização do firmware</h2><p className="muted-note">Nomes das entradas UEFI encontradas neste computador.</p></div><span className="badge badge-strong">Somente leitura</span></div>
          <ul className="efi-entry-list">{status.efiEntries.map((entry) => <li key={entry}>{entry}</li>)}</ul>
        </section>
      ) : status && status.firmwareMode === 'uefi' ? (
        <section className="card"><h2>Opções de inicialização do firmware</h2><p className="muted-note">Nenhuma entrada UEFI foi retornada pelo sistema. Isso não significa, por si só, que não existam outros carregadores instalados.</p></section>
      ) : null}

      {status?.bootOrder.length ? (
        <section className="card">
          <div className="card-header"><div><h2>Ordem de inicialização</h2><p className="muted-note">Sequência informada pelo firmware UEFI. Esta tela não altera essa ordem.</p></div><span className="badge badge-strong">Somente leitura</span></div>
          {status.currentBootEntry && <p className="muted-note">Entrada usada nesta inicialização: <strong>{status.efiEntries.find((entry) => entry.startsWith(status.currentBootEntry!)) ?? status.currentBootEntry}</strong></p>}
          <ol className="efi-boot-order">{status.bootOrder.map((id, index) => {
            const entry = status.efiEntries.find((item) => item.startsWith(id)) ?? `Entrada UEFI ${id}`
            return <li key={id}><span className="efi-order-number">{index + 1}</span><span>{entry}</span>{id === status.currentBootEntry && <span className="badge badge-strong">Inicialização atual</span>}</li>
          })}</ol>
        </section>
      ) : status?.firmwareMode === 'uefi' ? (
        <section className="card"><h2>Ordem de inicialização</h2><p className="muted-note">O firmware não informou a ordem de boot nesta consulta.</p></section>
      ) : null}

      <section className="card boot-config-card">
        <div className="card-header">
          <div><span className="eyebrow">MULTIBOOT E MÍDIAS</span><h2>Preparar inicialização por ISO</h2><p className="muted-note">Monte uma prévia de entrada para uma imagem ISO compatível com GRUB. Nada é gravado no computador.</p></div>
          <span className="badge badge-strong">Prévia</span>
        </div>
        <div className="form-grid">
          <label>Qual sistema está na ISO?
            <select value={distro} onChange={(event) => {
              const next = event.target.value as GrubDistro
              setDistro(next)
              if (next === 'mint') { setIsoPath('/ISO/linuxmint-22.3-cinnamon-64bit.iso'); setTitle('Linux Mint 22.3 Cinnamon') }
              if (next === 'zorin') { setIsoPath('/ISO/Zorin-OS-18.2-Lite-64-bit.iso'); setTitle('Zorin OS 18.2 Lite') }
              if (next === 'ubuntu') { setIsoPath('/ISO/ubuntu.iso'); setTitle('Ubuntu') }
              if (next === 'debian') { setIsoPath('/ISO/debian.iso'); setTitle('Debian') }
              if (next === 'custom') { setIsoPath('/ISO/custom.iso'); setTitle('Minha distribuição Linux') }
              setGenerated(null)
            }}>
              <option value="mint">Linux Mint</option>
              <option value="zorin">Zorin OS</option>
              <option value="ubuntu">Ubuntu</option>
              <option value="debian">Debian Installer</option>
              <option value="custom">Outra ISO compatível com Casper</option>
            </select>
          </label>
          <label>Nome que aparecerá no menu
            <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={100} />
          </label>
          <label className="full-width">Onde está o arquivo ISO?
            <input value={isoPath} onChange={(event) => setIsoPath(event.target.value)} placeholder="/ISO/linuxmint.iso" spellCheck={false} />
            <small className="muted-note">Informe o caminho completo do arquivo neste computador.</small>
          </label>
          <div className="full-width secure-mode-row">
            <div><strong>Considerar o Secure Boot</strong><p className="muted-note">Use o estado detectado ou ajuste esta opção para consultar as orientações correspondentes. Isso não muda o firmware.</p></div>
            <label className="checkbox secure-toggle"><input type="checkbox" checked={secureBootEnabled} onChange={(event) => { setSecureBootEnabled(event.target.checked); setGenerated(null) }} /> Está ativado</label>
          </div>
          <div className="form-actions">
            <button className="btn btn-primary" onClick={() => void generate()}>Gerar prévia do menu</button>
          </div>
        </div>
      </section>

      {generated && (
        <section className="card generated-config">
          <div className="card-header"><div><h2>Prévia da configuração</h2><p className="muted-note">Revise o conteúdo antes de usar em qualquer ambiente.</p></div><button className="btn btn-ghost small" onClick={() => void copyConfig()}>{copied ? 'Copiado' : 'Copiar texto'}</button></div>
          <div className={`boot-guidance ${generated.mode === 'secure-boot' ? 'boot-guidance-warn' : ''}`}>
            <strong>{generated.mode === 'secure-boot' ? 'Atenção à compatibilidade' : 'Sobre esta configuração'}</strong>
            <p>{generated.secureBootNote}</p>
          </div>
          <textarea className="grub-output" value={generated.config} readOnly rows={10} aria-label="Prévia da configuração GRUB" />
        </section>
      )}

      <section className="card boot-boundary">
        <h2>O que o Boot Guardian faz nesta versão</h2>
        <ul>
          <li>Identifica o modo de firmware, o estado do Secure Boot e alguns carregadores de inicialização conhecidos.</li>
          <li>Mostra os nomes das entradas UEFI que o sistema consegue consultar.</li>
          <li>Prepara uma configuração GRUB para ISO, para você revisar antes de qualquer uso.</li>
          <li>Ainda não instala ou remove carregadores, não altera a ordem de boot e não grava em partições EFI, NVRAM, discos ou unidades USB.</li>
        </ul>
        <p className="muted-note">O gerenciamento direto de carregadores será adicionado com etapas de backup, validação e confirmação, para reduzir o risco de impedir a inicialização do computador.</p>
      </section>

      {status && <p className="muted-note boot-checked">Última verificação: {new Date(status.checkedAt).toLocaleString('pt-BR')} · nenhuma alteração foi feita no sistema.</p>}
    </div>
  )
}
