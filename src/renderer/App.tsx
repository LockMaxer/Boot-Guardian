import { useState, useEffect, useCallback } from 'react'
import type {
  DiagnosticBundle, AiRepairPlan, PublicProviderConfig,
  CommandRunResult, PlatformId
} from '../shared/types'
import { APP_LOGO } from './assets/providerIcons'
import { ProviderSettings } from './components/ProviderSettings'
import { DiagnosticsWorkflow } from './components/DiagnosticsWorkflow'
import { RepairPlanView } from './components/RepairPlanView'
import { AuditLogView } from './components/AuditLogView'
import { DrivesView } from './components/DrivesView'
import { PortableView } from './components/PortableView'
import { BootManagerView } from './components/BootManagerView'
import { providerStateMeta } from './components/ProviderStateChip'

type Tab = 'dashboard' | 'diagnostics' | 'repair' | 'boot' | 'providers' | 'drives' | 'portable' | 'audit'
type Phase = 'idle' | 'collecting' | 'collected' | 'analyzing' | 'analyzed' | 'running' | 'done'

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: '⬡' },
  { id: 'diagnostics', label: 'Diagnostics', icon: '⚙' },
  { id: 'repair', label: 'Repair Plan', icon: '🛠' },
  { id: 'boot', label: 'Boot Manager', icon: '⌁' },
  { id: 'providers', label: 'AI Providers', icon: '◈' },
  { id: 'drives', label: 'USB & Drives', icon: '▤' },
  { id: 'portable', label: 'Portable Mode', icon: '⏏' },
  { id: 'audit', label: 'Audit Log', icon: '☰' },
]

export default function App() {
  const [tab, setTab] = useState<Tab>('boot')
  const [platform, setPlatform] = useState<PlatformId>('linux')
  const [phase, setPhase] = useState<Phase>('idle')
  const [bundle, setBundle] = useState<DiagnosticBundle | null>(null)
  const [plan, setPlan] = useState<AiRepairPlan | null>(null)
  const [providers, setProviders] = useState<PublicProviderConfig[]>([])
  const [selectedProvider, setSelectedProvider] = useState('')
  const [runResults, setRunResults] = useState<CommandRunResult[]>([])
  const [statusMsg, setStatusMsg] = useState('')
  const [error, setError] = useState('')

  /** The connection the main process has actually validated as usable. */
  const selected = providers.find((p) => p.id === selectedProvider)
  const selectedUsable = selected?.state === 'connected'

  const refreshProviders = useCallback(async () => {
    const list = await window.bootguardian.listProviders()
    setProviders(list)
    setSelectedProvider((current) => {
      if (list.length === 0) return ''
      if (current && list.some((p) => p.id === current)) return current
      // Prefer a connection the main process has actually validated.
      const usable = list.find((p) => p.state === 'connected')
      return (usable ?? list[0])?.id ?? ''
    })
  }, [])

  useEffect(() => {
    window.bootguardian.getPlatform()
      .then(setPlatform)
      .catch((e) => setError(String(e)))
    refreshProviders().catch((e) => setError(String(e)))
  }, [refreshProviders])

  const collect = useCallback(async () => {
    if (!selectedUsable) {
      setError('Add and validate an AI connection before collecting diagnostics.')
      setTab('diagnostics')
      return
    }
    setError('')
    setPhase('collecting')
    setStatusMsg('Running read-only collectors…')
    try {
      const b = await window.bootguardian.collectDiagnostics()
      setBundle(b)
      setPhase('collected')
      setStatusMsg(`Collected ${b.sections.length} sections · ${b.platform} · redacted`)
    } catch (e) {
      setError(String(e))
      setPhase('idle')
    }
  }, [selectedUsable])

  const analyze = useCallback(async () => {
    if (!bundle || !selectedProvider || !selectedUsable) return
    setError('')
    setPhase('analyzing')
    setStatusMsg(`Sending to ${selectedProvider}…`)
    try {
      const p = await window.bootguardian.analyze(selectedProvider, bundle)
      setPlan(p)
      setPhase('analyzed')
      setStatusMsg(`Plan: ${p.severity.toUpperCase()} · ${p.actions.length} actions`)
      setTab('repair')
    } catch (e) {
      setError(String(e))
      setPhase('collected')
    }
  }, [bundle, selectedProvider, selectedUsable])

  const handleRun = useCallback(async (approvedIds: string[], allowCritical: boolean) => {
    if (!plan) return
    setError('')
    setPhase('running')
    setStatusMsg(`Executing ${approvedIds.length} approved commands…`)
    try {
      const results = await window.bootguardian.runCommands(plan, approvedIds, allowCritical)
      setRunResults(results)
      setPhase('done')
      setStatusMsg('Execution complete. Check the Repair Plan tab for results.')
    } catch (e) {
      setError(String(e))
      setPhase('analyzed')
    }
  }, [plan])

  const busy = ['collecting', 'analyzing', 'running'].includes(phase)

  return (
    <div className="app-shell">
      <nav className="sidebar">
        <div className="logo">
          {APP_LOGO ? (
            <img className="logo-image" src={APP_LOGO} alt="" width={22} height={22} />
          ) : (
            <span className="logo-icon">⬡</span>
          )}
          <span className="logo-text">BootGuardian</span>
        </div>
        <div className="platform-badge">{platform}</div>
        {TABS.map((t) => (
          <button
            key={t.id}
            className={`nav-item ${tab === t.id ? 'active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            <span className="nav-icon">{t.icon}</span>
            {t.label}
          </button>
        ))}
        <div className="sidebar-footer">
          <span className={`phase-dot ${busy ? 'busy' : phase === 'done' ? 'done' : ''}`} />
          <span className="phase-label">{phase}</span>
        </div>
      </nav>

      <main className="main-area">
        <div className="titlebar" />

        {error && (
          <div className="error-banner" onClick={() => setError('')}>
            ✕ {error}
          </div>
        )}
        {statusMsg && !error && (
          <div className="status-banner">{statusMsg}</div>
        )}

        {tab === 'dashboard' && (
          <div className="page">
            <h1>System Overview</h1>
            <div className="card-grid">
              <div className="card stat-card">
                <div className="stat-value">{platform}</div>
                <div className="stat-label">Platform</div>
              </div>
              <div className="card stat-card">
                <div className="stat-value">{bundle?.sections.length ?? '—'}</div>
                <div className="stat-label">Diagnostic Sections</div>
              </div>
              <div className="card stat-card">
                <div className={`stat-value ${plan?.severity === 'critical' ? 'danger' : plan?.severity === 'warning' ? 'warn' : 'ok'}`}>
                  {plan?.severity ?? '—'}
                </div>
                <div className="stat-label">Severity</div>
              </div>
              <div className="card stat-card">
                <div className="stat-value">{plan?.actions.length ?? '—'}</div>
                <div className="stat-label">Repair Actions</div>
              </div>
            </div>

            <div className="card action-card">
              <h2>Where to go</h2>
              <p className="muted-note">
                Diagnostics and the repair plan both need a validated AI connection, so the whole flow lives in one
                place: the <strong>Diagnostics & Repair Plan</strong> tab. It asks for your API key, validates it,
                then collects and analyses.
              </p>
              <div className="action-buttons">
                <button className="btn btn-primary" onClick={() => setTab('diagnostics')}>
                  Open Diagnostics & Repair Plan
                </button>
                <button className="btn btn-ghost" onClick={() => setTab('boot')}>
                  Open Boot Manager
                </button>
              </div>
            </div>

            <div className="card action-card">
              <h2>Connection</h2>
              {selected ? (
                <>
                  <p>
                    <strong>{selected.name}</strong> · {selected.model} ·{' '}
                    <span className={`badge ${selectedUsable ? 'badge-strong' : ''}`}>
                      {providerStateMeta(selected.state).label}
                    </span>
                  </p>
                  {!selectedUsable && (
                    <p className="inline-warn">
                      This connection cannot be used yet. Open the Diagnostics tab to validate a key.
                    </p>
                  )}
                </>
              ) : (
                <p className="muted-note">
                  No AI connection configured. Open the Diagnostics tab — it will ask for a key and validate it before
                  anything is collected.
                </p>
              )}
            </div>
          </div>
        )}

        {tab === 'diagnostics' && (
          <DiagnosticsWorkflow
            providers={providers}
            selected={selected}
            selectedUsable={selectedUsable}
            selectedProvider={selectedProvider}
            bundle={bundle}
            phase={phase}
            busy={busy}
            onCollect={collect}
            onAnalyze={analyze}
            onSelectProvider={setSelectedProvider}
            onRefreshProviders={refreshProviders}
          />
        )}

        {tab === 'repair' && (
          <div className="page">
            <h1>Repair Plan</h1>
            {!plan ? (
              <div className="empty-state">
                <p>No plan generated yet. Collect diagnostics first, then generate a plan.</p>
              </div>
            ) : (
              <RepairPlanView
                plan={plan}
                results={runResults}
                onRun={handleRun}
                busy={busy}
              />
            )}
          </div>
        )}

        {tab === 'boot' && <BootManagerView />}

        {tab === 'providers' && (
          <div className="page">
            <h1>AI Providers</h1>
            <ProviderSettings
              providers={providers}
              onRefresh={refreshProviders}
            />
          </div>
        )}

        {tab === 'drives' && (
          <div className="page">
            <h1>USB & External Drives</h1>
            <DrivesView />
          </div>
        )}

        {tab === 'portable' && (
          <div className="page">
            <h1>Portable Mode</h1>
            <PortableView />
          </div>
        )}

        {tab === 'audit' && (
          <div className="page">
            <h1>Audit Log</h1>
            <AuditLogView />
          </div>
        )}
      </main>
    </div>
  )
}