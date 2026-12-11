import { useCallback, useEffect, useState } from 'react'
import type { BootSecurityStatus } from '../../shared/boot'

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

  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setStatus(await window.bootguardian.inspectBoot())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])
  const secureTone = status?.secureBoot === 'enabled' ? 'tone-good' : status?.secureBoot === 'disabled' ? 'tone-warn' : ''

  return (
    <div className="page boot-page">
      <header className="page-heading-row">
        <div>
          <p className="eyebrow">GERENCIADOR PRÓPRIO DE INICIALIZAÇÃO</p>
          <h1>Boot Manager</h1>
          <p className="muted-note">O Boot Guardian está desenvolvendo seu próprio aplicativo UEFI, independente do GRUB, para apresentar e iniciar sistemas já registrados no firmware.</p>
        </div>
        <button className="btn btn-ghost" onClick={() => void refresh()} disabled={loading}>
          {loading ? 'Verificando…' : '↻ Atualizar informações'}
        </button>
      </header>

      {error && <div className="error-banner boot-error" role="alert">{error}</div>}

      <section aria-labelledby="boot-status-title">
        <div className="section-title-row">
          <div><span className="eyebrow">LEITURA DO FIRMWARE</span><h2 id="boot-status-title">Estado da inicialização</h2></div>
          <span className="muted-note">Consulta somente leitura</span>
        </div>
        <div className="boot-status-grid" aria-label="Resumo da inicialização">
          <StatusCard label="Modo de firmware" value={loading ? 'Verificando…' : FIRMWARE_LABEL[status?.firmwareMode ?? 'unknown']} />
          <StatusCard label="Secure Boot" value={loading ? 'Verificando…' : SECURE_LABEL[status?.secureBoot ?? 'unknown']} tone={secureTone} />
          <StatusCard label="Gerenciador atual" value={loading ? 'Verificando…' : status?.bootloader ?? 'Não identificado'} />
          <StatusCard label="Entradas UEFI" value={loading ? 'Verificando…' : String(status?.efiEntries.length ?? 0)} />
        </div>
      </section>

      <section className="card boot-config-card">
        <div className="card-header">
          <div>
            <span className="eyebrow">CARREGADOR NATIVO</span>
            <h2>Boot Guardian UEFI</h2>
            <p className="muted-note">Aplicativo independente compilado como imagem EFI x86_64 (BOOTX64.EFI).</p>
          </div>
          <span className="badge badge-strong">Em desenvolvimento</span>
        </div>
        <div className="boot-status-grid">
          <StatusCard label="Formato" value="UEFI PE/COFF" />
          <StatusCard label="Arquitetura inicial" value="x86_64" />
          <StatusCard label="Dependência do GRUB" value="Nenhuma" />
          <StatusCard label="Alterações no firmware" value="Desativadas" />
        </div>
        <div className="boot-guidance">
          <strong>Como funciona</strong>
          <p>O executável lê BootOrder, BootCurrent e as opções Boot#### diretamente pelas variáveis padronizadas UEFI. Você escolhe uma entrada e o Boot Guardian solicita ao firmware que carregue esse executável EFI. Ele não reescreve as entradas nem altera a ordem de inicialização.</p>
        </div>
        <div className="boot-guidance boot-guidance-warn">
          <strong>Secure Boot</strong>
          <p>Com Secure Boot ativado, o firmware só inicia imagens aceitas pela política de assinatura da máquina. O Boot Guardian não contorna essa verificação nem desativa a proteção; uma versão assinada e confiável será necessária para inicialização nesse modo.</p>
        </div>
      </section>

      {status?.warnings.map((warning) => (
        <div className="card boot-warning" key={warning}><strong>Informação do sistema</strong><p>{warning}</p></div>
      ))}

      {status?.efiEntries.length ? (
        <section className="card">
          <div className="card-header"><div><h2>Entradas existentes no firmware</h2><p className="muted-note">Opções encontradas no ambiente atual.</p></div><span className="badge badge-strong">Somente leitura</span></div>
          <ul className="efi-entry-list">{status.efiEntries.map((entry) => <li key={entry}>{entry}</li>)}</ul>
        </section>
      ) : status && status.firmwareMode === 'uefi' ? (
        <section className="card"><h2>Entradas existentes no firmware</h2><p className="muted-note">Nenhuma entrada foi retornada. Isso não confirma que não existam outros carregadores instalados.</p></section>
      ) : null}

      {status?.bootOrder.length ? (
        <section className="card">
          <div className="card-header"><div><h2>Ordem de inicialização atual</h2><p className="muted-note">Sequência informada pelo firmware. Esta tela não altera essa ordem.</p></div><span className="badge badge-strong">Somente leitura</span></div>
          {status.currentBootEntry && <p className="muted-note">Entrada usada nesta sessão: <strong>{status.efiEntries.find((entry) => entry.startsWith(status.currentBootEntry!)) ?? status.currentBootEntry}</strong></p>}
          <ol className="efi-boot-order">{status.bootOrder.map((id, index) => {
            const entry = status.efiEntries.find((item) => item.startsWith(id)) ?? `Entrada UEFI ${id}`
            return <li key={id}><span className="efi-order-number">{index + 1}</span><span>{entry}</span>{id === status.currentBootEntry && <span className="badge badge-strong">Inicialização atual</span>}</li>
          })}</ol>
        </section>
      ) : status?.firmwareMode === 'uefi' ? (
        <section className="card"><h2>Ordem de inicialização</h2><p className="muted-note">O firmware não informou a ordem nesta consulta.</p></section>
      ) : null}

      <section className="card boot-boundary">
        <h2>Limites desta versão</h2>
        <ul>
          <li>O núcleo UEFI próprio consulta as entradas de boot e encaminha a seleção para um executável existente.</li>
          <li>Esta entrega não instala o Boot Guardian na partição EFI nem o registra na NVRAM.</li>
          <li>Não cria entradas para ISOs diretamente; a descoberta de sistemas e mídias será uma camada posterior.</li>
          <li>Não altera Secure Boot, chaves de confiança, discos ou partições.</li>
        </ul>
        <p className="muted-note">A prioridade é validar o carregador UEFI e o retorno seguro ao menu antes de desenvolver instalação, backup e gerenciamento persistente.</p>
      </section>

      {status && <p className="muted-note boot-checked">Última verificação: {new Date(status.checkedAt).toLocaleString('pt-BR')} · nenhuma alteração foi feita no sistema.</p>}
    </div>
  )
}
