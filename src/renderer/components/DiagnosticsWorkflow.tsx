import type { DiagnosticBundle, PublicProviderConfig } from '../../shared/types'
import { ProviderSettings } from './ProviderSettings'

/**
 * The diagnostics → repair-plan workflow.
 *
 * This component is the single gate for the whole flow. Until a connection has
 * actually been validated against the live service it shows nothing but the API
 * setup: there is no point collecting diagnostics, and no point sending them to
 * an AI that cannot run.
 *
 * Once a validated connection exists it shows the two steps — collect, then
 * generate a plan. The raw collector output is deliberately never rendered: it
 * is redacted and handed to the chosen provider, and showing it here would put
 * unredacted machine detail on screen for no benefit.
 *
 * It takes everything as props so it can be rendered and asserted directly,
 * without an Electron runtime or a display.
 */

export interface DiagnosticsWorkflowProps {
  providers: PublicProviderConfig[]
  /** The connection the main process validated as usable. */
  selected: PublicProviderConfig | undefined
  selectedUsable: boolean
  selectedProvider: string
  bundle: DiagnosticBundle | null
  phase: string
  busy: boolean
  onCollect: () => void
  onAnalyze: () => void
  onSelectProvider: (id: string) => void
  onRefreshProviders: () => Promise<void> | void
}

export function DiagnosticsWorkflow({
  providers,
  selected,
  selectedUsable,
  selectedProvider,
  bundle,
  phase,
  busy,
  onCollect,
  onAnalyze,
  onSelectProvider,
  onRefreshProviders
}: DiagnosticsWorkflowProps) {
  if (!selectedUsable) {
    return (
      <div className="page">
        <h1>Diagnostics & Repair Plan</h1>
        <div className="card notice">
          <div>
            <div className="notice-title">A working AI connection is required first</div>
            <p>
              Diagnostics are collected so an AI provider can read them and produce a repair plan. Nothing is
              collected and nothing leaves this machine until a connection has been validated against the live
              service — paste a key below and validate it.
            </p>
          </div>
        </div>
        <ProviderSettings providers={providers} onRefresh={onRefreshProviders} />
      </div>
    )
  }

  const connected = providers.filter((p) => p.state === 'connected')

  return (
    <div className="page">
      <h1>Diagnostics & Repair Plan</h1>
      <div className="stack">
        <div className="card action-card">
          <h2>1 · Collect diagnostics</h2>
          <p className="muted-note">Read-only. Redacted before it is shown or sent anywhere.</p>
          <div className="action-buttons">
            <button className="btn btn-primary" onClick={onCollect} disabled={busy}>
              {phase === 'collecting' ? 'Collecting…' : bundle ? 'Collect again' : 'Collect Diagnostics'}
            </button>
          </div>
          {bundle && (
            <>
              <div className="card bundle-meta">
                <span>
                  Platform: <strong>{bundle.platform}</strong>
                </span>
                <span>
                  Arch: <strong>{bundle.arch}</strong>
                </span>
                <span>
                  OS: <strong>{bundle.osRelease}</strong>
                </span>
                <span>
                  Sections: <strong>{bundle.sections.length}</strong>
                </span>
                <span>
                  Redacted: <strong>{bundle.redacted ? '✓ yes' : '✗ no'}</strong>
                </span>
              </div>
              <p className="muted-note">
                The raw collector output is not displayed — it is redacted and sent to the provider you chose, never
                shown here.
              </p>
            </>
          )}
        </div>

        {bundle && (
          <div className="card action-card">
            <h2>2 · Generate the repair plan</h2>
            {connected.length === 0 ? (
              <p className="inline-warn">No validated connection is available. Validate one to generate a plan.</p>
            ) : (
              <>
                <div className="field provider-field">
                  <label htmlFor="diag-provider">AI provider</label>
                  <select
                    id="diag-provider"
                    className="select"
                    value={selectedProvider}
                    onChange={(e) => onSelectProvider(e.target.value)}
                  >
                    {connected.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.model}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="action-buttons">
                  <button
                    className="btn btn-secondary"
                    onClick={onAnalyze}
                    disabled={busy || !selectedProvider || !selectedUsable}
                  >
                    {phase === 'analyzing' ? 'Analyzing…' : 'Generate Repair Plan'}
                  </button>
                </div>
              </>
            )}
            {selected && <p className="muted-note">Sending to {selected.name} · {selected.model}</p>}
          </div>
        )}
      </div>
    </div>
  )
}