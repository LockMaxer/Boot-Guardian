import { lazy, Suspense, useState, useEffect, useCallback } from 'react'
import type { ReactNode } from 'react'
import type {
  DiagnosticBundle, AiRepairPlan, PublicProviderConfig,
  CommandRunResult, PlatformId
} from '../shared/types'
import { APP_LOGO } from './assets/providerIcons'
import { providerStateMeta } from './components/ProviderStateChip'

const ProviderSettings = lazy(() => import('./components/ProviderSettings').then((m) => ({ default: m.ProviderSettings })))
const DiagnosticsWorkflow = lazy(() => import('./components/DiagnosticsWorkflow').then((m) => ({ default: m.DiagnosticsWorkflow })))
const RepairPlanView = lazy(() => import('./components/RepairPlanView').then((m) => ({ default: m.RepairPlanView })))
const AuditLogView = lazy(() => import('./components/AuditLogView').then((m) => ({ default: m.AuditLogView })))
const DrivesView = lazy(() => import('./components/DrivesView').then((m) => ({ default: m.DrivesView })))
const PortableView = lazy(() => import('./components/PortableView').then((m) => ({ default: m.PortableView })))
const BootManagerView = lazy(() => import('./components/BootManagerView').then((m) => ({ default: m.BootManagerView })))

type Tab = 'overview' | 'boot' | 'diagnostics' | 'tools' | 'settings'
type ToolSection = 'drives' | 'portable' | 'audit'
type DiagnosticSection = 'collect' | 'repair'
type Phase = 'idle' | 'collecting' | 'collected' | 'analyzing' | 'analyzed' | 'running' | 'done'

const NAV: { id: Tab; label: string; icon: string; description: string }[] = [
  { id: 'overview', label: 'Visão geral', icon: 'grid', description: 'Resumo do sistema e acesso rápido' },
  { id: 'boot', label: 'Boot Manager', icon: 'boot', description: 'Carregadores, UEFI e opções de boot' },
  { id: 'diagnostics', label: 'Diagnóstico', icon: 'pulse', description: 'Identificação de problemas e correções' },
  { id: 'tools', label: 'Ferramentas', icon: 'tools', description: 'Unidades USB, modo portátil e histórico' },
  { id: 'settings', label: 'Configurações', icon: 'settings', description: 'Conexões usadas nas análises' },
]

function Glyph({ name }: { name: string }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  const paths: Record<string, ReactNode> = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></>,
    boot: <><path d="M12 3v8"/><path d="m8.5 7.5 3.5 3.5 3.5-3.5"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/><path d="M7 15h10"/></>,
    pulse: <><path d="M3 12h4l2.2-6 4.1 12 2.2-6H21"/></>,
    tools: <><path d="m14.7 6.3 3 3"/><path d="M5 20l8.8-8.8"/><path d="M14 4a5 5 0 0 0 6 6l-4 4-6-6 4-4Z"/><path d="m4 15 5 5"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.1 1.9-1.7 2.9-2.2-.4a7.8 7.8 0 0 1-1.7 1l-.8 2h-3.4l-.8-2a7.8 7.8 0 0 1-1.7-1l-2.2.4-1.7-2.9 1.1-1.9a7.5 7.5 0 0 1 0-2l-1.1-1.9 1.7-2.9 2.2.4a7.8 7.8 0 0 1 1.7-1l.8-2h3.4l.8 2a7.8 7.8 0 0 1 1.7 1l2.2-.4 1.7 2.9-1.1 1.9a7.5 7.5 0 0 1 0 2Z" transform="translate(0 -1) scale(1 .95)"/></>,
    chevron: <path d="m9 18 6-6-6-6"/>,
    menu: <><path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/></>,
  }
  return <svg className="nav-glyph" viewBox="0 0 24 24" aria-hidden="true" {...common}>{paths[name] ?? paths.grid}</svg>
}

function PageLoader() {
  return <div className="page-loader"><span className="loader-ring" />Preparando esta tela…</div>
}

function SectionTabs<T extends string>({ value, items, onChange }: { value: T; items: { id: T; label: string; hint?: string }[]; onChange: (id: T) => void }) {
  return <div className="section-tabs" role="tablist">{items.map((item) => <button key={item.id} role="tab" aria-selected={value === item.id} className={`section-tab ${value === item.id ? 'active' : ''}`} onClick={() => onChange(item.id)}><span>{item.label}</span>{item.hint && <small>{item.hint}</small>}</button>)}</div>
}

export default function App() {
  const [tab, setTab] = useState<Tab>('overview')
  const [collapsed, setCollapsed] = useState(false)
  const [toolSection, setToolSection] = useState<ToolSection>('drives')
  const [diagnosticSection, setDiagnosticSection] = useState<DiagnosticSection>('collect')
  const [platform, setPlatform] = useState<PlatformId>('linux')
  const [phase, setPhase] = useState<Phase>('idle')
  const [bundle, setBundle] = useState<DiagnosticBundle | null>(null)
  const [plan, setPlan] = useState<AiRepairPlan | null>(null)
  const [providers, setProviders] = useState<PublicProviderConfig[]>([])
  const [selectedProvider, setSelectedProvider] = useState('')
  const [runResults, setRunResults] = useState<CommandRunResult[]>([])
  const [statusMsg, setStatusMsg] = useState('')
  const [error, setError] = useState('')

  const selected = providers.find((p) => p.id === selectedProvider)
  const selectedUsable = selected?.state === 'connected'

  const refreshProviders = useCallback(async () => {
    const list = await window.bootguardian.listProviders()
    setProviders(list)
    setSelectedProvider((current) => {
      if (list.length === 0) return ''
      if (current && list.some((p) => p.id === current)) return current
      return (list.find((p) => p.state === 'connected') ?? list[0])?.id ?? ''
    })
  }, [])

  useEffect(() => {
    window.bootguardian.getPlatform().then(setPlatform).catch((e) => setError(String(e)))
    refreshProviders().catch((e) => setError(String(e)))
  }, [refreshProviders])

  const collect = useCallback(async () => {
    if (!selectedUsable) {
      setError('Configure e valide uma conexão de IA antes de coletar o diagnóstico.')
      setTab('settings')
      return
    }
    setError('')
    setPhase('collecting')
    setStatusMsg('Coletando informações somente para leitura…')
    try {
      const result = await window.bootguardian.collectDiagnostics()
      setBundle(result)
      setPhase('collected')
      setStatusMsg(`${result.sections.length} seções coletadas · ${result.platform} · dados redigidos`)
    } catch (e) {
      setError(String(e))
      setPhase('idle')
    }
  }, [selectedUsable])

  const analyze = useCallback(async () => {
    if (!bundle || !selectedProvider || !selectedUsable) return
    setError('')
    setPhase('analyzing')
    setStatusMsg(`Analisando com ${selectedProvider}…`)
    try {
      const result = await window.bootguardian.analyze(selectedProvider, bundle)
      setPlan(result)
      setPhase('analyzed')
      setStatusMsg(`Plano gerado · ${result.severity.toUpperCase()} · ${result.actions.length} ações`)
      setDiagnosticSection('repair')
    } catch (e) {
      setError(String(e))
      setPhase('collected')
    }
  }, [bundle, selectedProvider, selectedUsable])

  const handleRun = useCallback(async (approvedIds: string[], allowCritical: boolean) => {
    if (!plan) return
    setError('')
    setPhase('running')
    setStatusMsg(`Executando ${approvedIds.length} comandos aprovados…`)
    try {
      const results = await window.bootguardian.runCommands(plan, approvedIds, allowCritical)
      setRunResults(results)
      setPhase('done')
      setStatusMsg('Execução concluída. Consulte os resultados no plano de reparo.')
    } catch (e) {
      setError(String(e))
      setPhase('analyzed')
    }
  }, [plan])

  const busy = ['collecting', 'analyzing', 'running'].includes(phase)
  const current = NAV.find((item) => item.id === tab) ?? { label: 'Visão geral' }

  return (
    <div className={`app-shell ${collapsed ? 'sidebar-collapsed' : ''}`}>
      <aside className="sidebar">
        <div className="brand-row">
          <div className="brand-mark">{APP_LOGO ? <img className="logo-image" src={APP_LOGO} alt="" /> : <span>BG</span>}</div>
          {!collapsed && <div className="brand-copy"><strong>BootGuardian</strong><span>CENTRAL DE INICIALIZAÇÃO</span></div>}
          <button className="sidebar-toggle" onClick={() => setCollapsed((v) => !v)} aria-label={collapsed ? 'Expandir menu' : 'Recolher menu'} title={collapsed ? 'Expandir menu' : 'Recolher menu'}><Glyph name="menu" /></button>
        </div>

        {!collapsed && <div className="nav-caption">ESPAÇO DE TRABALHO</div>}
        <nav className="primary-nav" aria-label="Navegação principal">
          {NAV.map((item) => <button key={item.id} className={`nav-item ${tab === item.id ? 'active' : ''}`} onClick={() => setTab(item.id)} title={collapsed ? item.label : undefined} aria-current={tab === item.id ? 'page' : undefined}>
            <Glyph name={item.icon} /><span className="nav-label">{item.label}</span>{tab === item.id && <span className="nav-active-mark" />}
          </button>)}
        </nav>

        <div className="sidebar-bottom">
          <div className={`connection-indicator ${selectedUsable ? 'connected' : ''}`}><span className="connection-dot" />{!collapsed && <span>{selectedUsable ? 'IA conectada' : 'IA não configurada'}</span>}</div>
          {!collapsed && <div className="sidebar-platform"><span>{platform}</span><span>·</span><span>v0.1.0</span></div>}
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb"><span>BootGuardian</span><Glyph name="chevron" /><strong>{current.label}</strong></div>
          <div className="topbar-actions"><span className="topbar-platform">{platform}</span><span className={`phase-pill ${busy ? 'is-busy' : phase === 'done' ? 'is-done' : ''}`}><i />{busy ? 'Em andamento' : phase === 'done' ? 'Concluído' : 'Pronto'}</span></div>
        </header>

        {error && <button className="error-banner global-banner" onClick={() => setError('')} aria-label="Fechar erro">{error}<span>×</span></button>}
        {statusMsg && !error && <div className="status-banner global-banner">{statusMsg}</div>}

        <div className="content-area">
          <Suspense fallback={<PageLoader />}>
            {tab === 'overview' && <div className="page overview-page">
              <section className="overview-hero">
                <div className="hero-content"><span className="hero-kicker">CENTRAL DE CONTROLE</span><h1>Seu sistema.<br /><em>Sua inicialização.</em></h1><p>Veja como o computador inicia, organize suas opções de boot e encontre ferramentas para resolver problemas de inicialização.</p><div className="hero-actions"><button className="btn btn-primary" onClick={() => setTab('boot')}>Abrir Boot Manager <Glyph name="chevron" /></button><button className="btn btn-quiet" onClick={() => setTab('diagnostics')}>Executar diagnóstico</button></div></div>
                <div className="hero-orbit" aria-hidden="true"><div className="orbit-ring orbit-one" /><div className="orbit-ring orbit-two" /><div className="orbit-core"><Glyph name="boot" /></div><span className="orbit-node node-a" /><span className="orbit-node node-b" /><span className="orbit-node node-c" /></div>
              </section>

              <div className="section-title-row"><div><span className="eyebrow">RESUMO DO AMBIENTE</span><h2>Visão do sistema</h2></div><span className="live-label"><i /> Atualizado nesta sessão</span></div>
              <div className="overview-grid">
                <button className="overview-card overview-card-boot" onClick={() => setTab('boot')}><div className="overview-card-top"><span className="overview-icon"><Glyph name="boot" /></span><span className="card-arrow"><Glyph name="chevron" /></span></div><span className="overview-value">Boot Manager</span><span className="overview-label">UEFI · Secure Boot · Multiboot</span><span className="overview-foot">Inspecionar inicialização</span></button>
                <button className="overview-card" onClick={() => setTab('diagnostics')}><div className="overview-card-top"><span className="overview-icon"><Glyph name="pulse" /></span><span className="card-arrow"><Glyph name="chevron" /></span></div><span className="overview-value">{bundle ? `${bundle.sections.length} seções` : 'Diagnóstico'}</span><span className="overview-label">{bundle ? 'Última coleta disponível' : 'Análise do sistema'}</span><span className="overview-foot">{bundle ? 'Abrir resultado' : 'Verificar integridade'}</span></button>
                <button className="overview-card" onClick={() => { setTab('tools'); setToolSection('drives') }}><div className="overview-card-top"><span className="overview-icon"><Glyph name="tools" /></span><span className="card-arrow"><Glyph name="chevron" /></span></div><span className="overview-value">Ferramentas</span><span className="overview-label">USB · Portabilidade · Histórico</span><span className="overview-foot">Abrir utilitários</span></button>
                <button className="overview-card" onClick={() => setTab('settings')}><div className="overview-card-top"><span className="overview-icon"><Glyph name="settings" /></span><span className="card-arrow"><Glyph name="chevron" /></span></div><span className="overview-value">{providers.length} conexões</span><span className="overview-label">{providers.filter((p) => p.state === 'connected').length} validadas</span><span className="overview-foot">Configurar provedores de IA</span></button>
              </div>

              <div className="overview-bottom-grid"><section className="card recent-card"><div className="card-heading"><div><span className="eyebrow">ATIVIDADE</span><h2>Estado da sessão</h2></div><span className="session-chip">{busy ? 'Processando' : 'Ocioso'}</span></div><div className="session-row"><span className="session-symbol"><Glyph name="pulse" /></span><div><strong>{statusMsg || 'Nenhuma operação em andamento'}</strong><small>{phase === 'idle' ? 'O aplicativo está pronto para uma nova tarefa.' : `Etapa atual: ${phase}`}</small></div></div>{plan && <div className="session-row"><span className="session-symbol"><Glyph name="tools" /></span><div><strong>Plano de reparo disponível</strong><small>{plan.actions.length} ações · severidade {plan.severity}</small></div><button className="text-action" onClick={() => { setTab('diagnostics'); setDiagnosticSection('repair') }}>Abrir</button></div>}</section><section className="card quick-card"><span className="eyebrow">ATALHOS</span><h2>O que deseja fazer?</h2><button onClick={() => setTab('boot')}><span><Glyph name="boot" /> Gerenciar inicialização</span><Glyph name="chevron" /></button><button onClick={() => setTab('diagnostics')}><span><Glyph name="pulse" /> Analisar o sistema</span><Glyph name="chevron" /></button><button onClick={() => setTab('settings')}><span><Glyph name="settings" /> Conectar uma IA</span><Glyph name="chevron" /></button></section></div>
            </div>}

            {tab === 'boot' && <BootManagerView />}

            {tab === 'diagnostics' && <div className="page grouped-page"><div className="group-page-heading"><div><span className="eyebrow">SAÚDE DO SISTEMA</span><h1>Diagnóstico e reparo</h1><p>Investigue problemas e revise as ações propostas antes de executá-las.</p></div></div><SectionTabs value={diagnosticSection} onChange={setDiagnosticSection} items={[{ id: 'collect', label: 'Diagnóstico', hint: 'Coleta e análise' }, { id: 'repair', label: 'Plano de reparo', hint: plan ? `${plan.actions.length} ações` : 'Aguardando análise' }]} />{diagnosticSection === 'collect' ? <DiagnosticsWorkflow providers={providers} selected={selected} selectedUsable={selectedUsable} selectedProvider={selectedProvider} bundle={bundle} phase={phase} busy={busy} onCollect={collect} onAnalyze={analyze} onSelectProvider={setSelectedProvider} onRefreshProviders={refreshProviders} /> : <div className="nested-page">{!plan ? <div className="empty-state card"><span className="empty-icon"><Glyph name="tools" /></span><h2>Nenhum plano gerado</h2><p>Faça uma coleta e gere uma análise para visualizar as ações propostas.</p><button className="btn btn-primary" onClick={() => setDiagnosticSection('collect')}>Ir para diagnóstico</button></div> : <RepairPlanView plan={plan} results={runResults} onRun={handleRun} busy={busy} />}</div>}</div>}

            {tab === 'tools' && <div className="page grouped-page"><div className="group-page-heading"><div><span className="eyebrow">UTILITÁRIOS</span><h1>Ferramentas do sistema</h1><p>Recursos complementares organizados em um único espaço.</p></div></div><SectionTabs value={toolSection} onChange={setToolSection} items={[{ id: 'drives', label: 'USB e discos' }, { id: 'portable', label: 'Modo portátil' }, { id: 'audit', label: 'Registro de atividade' }]} />{toolSection === 'drives' && <div className="nested-page"><h2 className="nested-title">Unidades externas</h2><DrivesView /></div>}{toolSection === 'portable' && <div className="nested-page"><h2 className="nested-title">Modo portátil</h2><PortableView /></div>}{toolSection === 'audit' && <div className="nested-page"><h2 className="nested-title">Registro de auditoria</h2><AuditLogView /></div>}</div>}

            {tab === 'settings' && <div className="page grouped-page"><div className="group-page-heading"><div><span className="eyebrow">PREFERÊNCIAS</span><h1>Configurações</h1><p>Gerencie os provedores de IA usados na análise e no planejamento de reparos.</p></div></div><section className="settings-intro card"><div className="settings-intro-icon"><Glyph name="settings" /></div><div><strong>Conexões de IA</strong><p>As chaves são gerenciadas pelo aplicativo. Uma conexão precisa ser validada antes de ser usada.</p></div><span className={`phase-pill ${selectedUsable ? 'is-done' : ''}`}><i />{selectedUsable ? 'Conectado' : 'Configuração pendente'}</span></section><ProviderSettings providers={providers} onRefresh={refreshProviders} /></div>}
          </Suspense>
        </div>
      </main>
    </div>
  )
}
