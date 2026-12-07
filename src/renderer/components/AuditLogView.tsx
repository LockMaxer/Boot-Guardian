import { useState, useEffect, useCallback } from 'react'

export function AuditLogView() {
  const [entries, setEntries] = useState<Record<string, unknown>[]>([])
  const [loading, setLoading] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const data = await window.bootguardian.getAuditLog(500)
      setEntries(data.reverse())
    } catch (e) {
      console.error('audit load failed', e)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { refresh() }, [refresh])

  return (
    <div className="card audit-log">
      <div className="card-header">
        <h2>Approval & Execution Audit</h2>
        <button className="btn btn-ghost" onClick={refresh} disabled={loading}>
          {loading ? 'Loading…' : '↻ Refresh'}
        </button>
      </div>
      {entries.length === 0 ? (
        <p className="empty">No audit entries yet. Every approved command execution is logged here.</p>
      ) : (
        <div className="audit-table">
          {entries.map((entry, i) => (
            <div key={i} className={`audit-row type-${String(entry.type)}`}>
              <span className="audit-time">{String(entry.timestamp ?? '')}</span>
              <span className="audit-type">{String(entry.type)}</span>
              {entry.commandId !== undefined && <code>{String(entry.commandId)}</code>}
              {entry.risk !== undefined && <span className="risk-badge">{String(entry.risk)}</span>}
              {entry.exitCode !== undefined && <span>exit={String(entry.exitCode)}</span>}
              {entry.requiresAdmin !== undefined && <span>{entry.requiresAdmin ? 'admin' : 'user'}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}