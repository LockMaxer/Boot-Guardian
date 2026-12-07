import { useState } from 'react'
import type { AiRepairPlan, CommandRunResult, ProposedCommand } from '../../shared/types'

interface RepairPlanViewProps {
  plan: AiRepairPlan
  results: CommandRunResult[]
  onRun: (approvedIds: string[], allowCritical: boolean) => void
  busy: boolean
}

const RISK_CLASS: Record<string, string> = {
  low: 'risk-low',
  medium: 'risk-medium',
  high: 'risk-high',
  critical: 'risk-critical'
}

export function RepairPlanView({ plan, results, onRun, busy }: RepairPlanViewProps) {
  const [approved, setApproved] = useState<Set<string>>(new Set())
  const [allowCritical, setAllowCritical] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)

  const hasCriticalApproved = plan.commands.some((c) => approved.has(c.id) && c.risk === 'critical')
  const toggle = (id: string) => {
    setApproved((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const resultByCommand = new Map(results.map((r) => [r.commandId, r]))

  return (
    <div className="repair-plan">
      <div className={`card summary-card severity-${plan.severity}`}>
        <div className="summary-header">
          <span className={`severity-badge severity-${plan.severity}`}>{plan.severity.toUpperCase()}</span>
          <h2>{plan.summary.slice(0, 120)}</h2>
        </div>
        <p>{plan.summary}</p>
        <p className="disclaimer">⚠ {plan.disclaimer}</p>
      </div>

      {plan.rootCauses.length > 0 && (
        <div className="card">
          <h3>Likely Root Causes</h3>
          {plan.rootCauses.map((rc, i) => (
            <div key={i} className="root-cause">
              <strong>{rc.title}</strong>
              <span className="likelihood">likelihood {Math.round(rc.likelihood * 100)}%</span>
              <p>{rc.explanation}</p>
            </div>
          ))}
        </div>
      )}

      {plan.findings.length > 0 && (
        <div className="card">
          <h3>Findings</h3>
          {plan.findings.map((f, i) => (
            <div key={i} className="finding">
              <strong>{f.title}</strong>
              <span className="confidence">confidence {Math.round(f.confidence * 100)}%</span>
              <p>{f.explanation}</p>
              <details>
                <summary>Evidence</summary>
                <pre className="output evidence">{f.evidence.slice(0, 4000)}</pre>
              </details>
            </div>
          ))}
        </div>
      )}

      {plan.questions.length > 0 && (
        <div className="card">
          <h3>Questions for You</h3>
          <ul>{plan.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
        </div>
      )}

      <div className="card">
        <h3>Proposed Commands — nothing runs until you approve it</h3>
        {plan.commands.length === 0 && <p className="empty">No commands proposed. The plan may be informational only.</p>}
        {plan.commands.map((cmd: ProposedCommand) => {
          const result = resultByCommand.get(cmd.id)
          const isApproved = approved.has(cmd.id)
          return (
            <div key={cmd.id} className={`command-card ${isApproved ? 'approved' : ''} ${result ? 'executed' : ''}`}>
              <div className="command-header" onClick={() => setExpanded(expanded === cmd.id ? null : cmd.id)}>
                <input
                  type="checkbox"
                  checked={isApproved}
                  onChange={(e) => { e.stopPropagation(); toggle(cmd.id) }}
                  onClick={(e) => e.stopPropagation()}
                  disabled={busy || !!result}
                />
                <span className={`risk-badge ${RISK_CLASS[cmd.risk]}`}>{cmd.risk}</span>
                <span className="command-label">{cmd.label}</span>
                {cmd.requiresAdmin && <span className="admin-badge">admin</span>}
                {result && <span className={`result-badge ${result.approved ? 'ok' : 'no'}`}>{result.approved ? 'ran' : 'skipped'}</span>}
              </div>
              {expanded === cmd.id && (
                <div className="command-detail">
                  <p>{cmd.explanation}</p>
                  <div className="cmd-box">
                    <code>$ {cmd.command}</code>
                    <button
                      className="btn btn-ghost small"
                      onClick={() => navigator.clipboard.writeText(cmd.command)}
                    >copy</button>
                  </div>
                  {cmd.dryRunCommand && (
                    <div className="dry-run">
                      <strong>Dry-run variant:</strong>
                      <code>{cmd.dryRunCommand}</code>
                    </div>
                  )}
                  {cmd.rollback && <p className="rollback">Rollback: {cmd.rollback}</p>}
                  {result?.capture && (
                    <pre className={`output ${result.capture.exitCode === 0 ? '' : 'stderr'}`}>
                      {result.capture.stdout || result.capture.stderr || '(no output)'}
                    </pre>
                  )}
                  {result?.skippedReason && <p className="skipped">Skipped: {result.skippedReason}</p>}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {plan.actions.length > 0 && (
        <div className="card">
          <h3>Recommended Actions</h3>
          {plan.actions.map((a) => (
            <div key={a.id} className="action-item">
              <div className="action-title">
                <span className={`risk-badge ${RISK_CLASS[a.risk]}`}>{a.risk}</span>
                <strong>{a.title}</strong>
                {a.requiresAdmin && <span className="admin-badge">admin</span>}
              </div>
              <p>{a.description}</p>
              {a.rollback && <p className="rollback">Rollback: {a.rollback}</p>}
            </div>
          ))}
        </div>
      )}

      <div className="card run-controls">
        {hasCriticalApproved && (
          <label className="critical-confirm">
            <input
              type="checkbox"
              checked={allowCritical}
              onChange={(e) => setAllowCritical(e.target.checked)}
              disabled={busy}
            />
            I understand at least one selected command is CRITICAL risk and I explicitly authorize it.
          </label>
        )}
        <button
          className="btn btn-danger"
          disabled={approved.size === 0 || busy || (hasCriticalApproved && !allowCritical)}
          onClick={() => onRun([...approved], allowCritical)}
        >
          {busy ? 'Running…' : `Run ${approved.size} Approved Command${approved.size === 1 ? '' : 's'}`}
        </button>
        {approved.size > 0 && (
          <span className="approved-count">{approved.size} selected — review each before running</span>
        )}
      </div>
    </div>
  )
}