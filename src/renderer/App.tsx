import { useState, useEffect, useCallback } from 'react'
import type {
  DiagnosticBundle, AiRepairPlan, PublicProviderConfig,
  CommandRunResult, PlatformId
} from '../shared/types'
import { APP_LOGO } from './assets/providerIcons'
import { ProviderSettings } from './components/ProviderSettings'
import { RepairPlanView } from './components/RepairPlanView'
import { AuditLogView } from './components/AuditLogView'
import { DrivesView } from './components/DrivesView'
import { PortableView } from './components/PortableView'
import { providerStateMeta } from './components/ProviderStateChip'

type Tab = 'dashboard' | 'diagnostics' | 'repair' | 'providers' | 'drives' | 'portable' | 'audit'
type Phase = 'idle' | 'collecting' | 'collected' | 'analyzing' | 'analyzed' | 'running' | 'done'

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: '⬡' },
  { id: 'diagnostics', label: 'Diagnostics', icon: '⚙' },
  { id: 'repair', label: 'Repair Plan', icon: '🛠' },
  { id: 'providers', label: 'AI Providers', icon: '◈' },
  { id: 'drives', label: 'USB & Drives', icon: '▤' },
  { id: 'portable', label: 'Portable Mode', icon: '⏏' },
  { id: 'audit', label: 'Audit Log', icon: '☰' },
]

export default function App() {
  const [tab, setTab] = useState<Tab>('dashboard')
  const [platform, setPlatform] = useState<PlatformId>('linux')
  const [phase, setPhase] = useState<Phase>('idle')
  const [bundle, setBundle] = useState<DiagnosticBundle | null>(null)
  const [plan, setPlan] = useState<AiRepairPlan | null>(null)
  const [providers, setProviders] = useState<PublicProviderConfig[]>([])
  const [selectedProvider, setSelectedProvider] = useState('')
  const [runResults, setRunResults] = useState<CommandRunResult[]>([])
  const [statusMsg, setStatusMsg] = useState('')
  const [error, setError] = useState('')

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
  }, [])

  const selected = providers.find((p) => p.id === selectedProvider)
  const selectedUsable = selected?.state === 'connected'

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
              <h2>Workflow</h2>
              <ol className="workflow-steps">
                <li className={bundle ? 'done' : ''}>Collect read-only diagnostics (all data is redacted before display)</li>
                <li className={plan ? 'done' : ''}>Select an AI provider and generate a repair plan</li>
                <li className={runResults.length > 0 ? 'done' : ''}>Review each command, approve individually, then execute</li>
              </ol>
              <div className="action-buttons">
                <button className="btn btn-primary" onClick={collect} disabled={busy}>
                  {phase === 'collecting' ? 'Collecting…' : '① Collect Diagnostics'}
                </button>
                <div className="field provider-field">
                  <label htmlFor="provider-select">AI provider (stored, validated connections only)</label>
                  <select
                    id="provider-select"
                    className="select"
                    value={selectedProvider}
                    onChange={(e) => setSelectedProvider(e.target.value)}
                    disabled={providers.length === 0}
                  >
                    {providers.length === 0 && <option value="">No stored connections</option>}
                    {providers.map((p) => {
                      const meta = providerStateMeta(p.state)
                      return (
                        <option key={p.id} value={p.id} disabled={p.state !== 'connected'}>
                          {p.name} · {p.model} · {meta.label}
                          {p.state === 'connected' ? '' : ' — unusable until validated'}
                        </option>
                      )
                    })}
                  </select>
                </div>
                <button className="btn btn-secondary" onClick={analyze} disabled={!bundle || busy || !selectedProvider || !selectedUsable}>
                  {phase === 'analyzing' ? 'Analyzing…' : '② Generate Repair Plan'}
                </button>
              </div>
              {providers.length > 0 && !selectedUsable && (
                <p className="inline-warn">
                  The selected connection is <strong>{selected ? providerStateMeta(selected.state).label : 'not configured'}</strong>.
                  Only a connection validated as Connected can be used. Open the AI Providers tab to validate or add one.
                </p>
              )}
              {providers.length === 0 && (
                <p className="muted-note">
                  No stored connections yet. Add one in the AI Providers tab — a suggestion only becomes usable after
                  you paste a key and it validates against the live service.
                </p>
              )}
            </div>
          </div>
        )}

        {tab === 'diagnostics' && (
          <div className="page">
            <h1>Diagnostic Bundle</h1>
            {!bundle ? (
              <div className="empty-state">
                <p>No diagnostics collected yet.</p>
                <button className="btn btn-primary" onClick={collect} disabled={busy}>Collect Now</button>
              </div>
            ) : (
              <div className="bundle-view">
                <div className="card bundle-meta">
                  <span>Platform: <strong>{bundle.platform}</strong></span>
                  <span>Arch: <strong>{bundle.arch}</strong></span>
                  <span>OS: <strong>{bundle.osRelease}</strong></span>
                  <span>Redacted: <strong>{bundle.redacted ? '✓ yes' : '✗ no'}</strong></span>
                  <span>Sections: <strong>{bundle.sections.length}</strong></span>
                </div>
                {bundle.sections.map((section) => (
                  <details key={section.name} className="card section-card">
                    <summary>{section.name} <span className="badge">{section.platform}</span></summary>
                    {section.captures.map((cap) => (
                      <div key={cap.command} className="capture">
                        <div className="capture-cmd">$ {cap.command}</div>
                        <div className="capture-meta">
                          exit={cap.exitCode} · {cap.durationMs}ms {cap.timedOut ? '· TIMED OUT' : ''}
                        </div>
                        {cap.stdout && <pre className="output">{cap.stdout.slice(0, 2000)}{cap.stdout.length > 2000 ? '\n…[truncated in view]' : ''}</pre>}
                        {cap.stderr && <pre className="output stderr">{cap.stderr.slice(0, 500)}</pre>}
                      </div>
                    ))}
                  </details>
                ))}
              </div>
            )}
          </div>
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