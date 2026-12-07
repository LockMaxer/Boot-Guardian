import React, { useState, useEffect } from 'react'
import type { PublicProviderConfig, ProviderConfigInput } from '../../shared/types'

interface ProviderSettingsProps {
  providers: PublicProviderConfig[]
  onSave: (input: ProviderConfigInput) => Promise<void>
  onDelete: (id: string) => Promise<void>
}

const KINDS = ['anthropic', 'openai-compatible', 'gemini', 'custom-openai-compatible'] as const

export function ProviderSettings({ providers, onSave, onDelete }: ProviderSettingsProps) {
  const [editing, setEditing] = useState<string | null>(null)
  const [form, setForm] = useState<ProviderConfigInput>({
    name: '',
    kind: 'openai-compatible',
    model: '',
    baseUrl: '',
    apiKey: '',
    isLocal: false,
    notes: ''
  })

  useEffect(() => {
    if (editing) {
      const p = providers.find((x) => x.id === editing)
      if (p) setForm({ name: p.name, kind: p.kind, model: p.model, baseUrl: p.baseUrl ?? '', apiKey: '', isLocal: p.isLocal, notes: p.notes ?? '' })
    } else {
      setForm({ name: '', kind: 'openai-compatible', model: '', baseUrl: '', apiKey: '', isLocal: false, notes: '' })
    }
  }, [editing, providers])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    await onSave({ ...form, id: editing ?? undefined })
    setEditing(null)
  }

  return (
    <div className="providers-page">
      <div className="card providers-list">
        <div className="card-header">
          <h2>Configured Providers</h2>
          <button className="btn btn-primary" onClick={() => { setForm({ name: '', kind: 'openai-compatible', model: '', baseUrl: '', apiKey: '', isLocal: false, notes: '' }); setEditing('new') }}>
            + Add Provider
          </button>
        </div>
        {providers.length === 0 && <p className="empty">No providers configured. Click + Add Provider.</p>}
        {providers.map((p) => (
          <div key={p.id} className="provider-row">
            <div className="provider-info">
              <strong>{p.name}</strong>
              <span className="kind-badge">{p.kind}</span>
              <code>{p.model}</code>
              {p.baseUrl && <span className="base-url">{p.baseUrl}</span>}
              {p.hasApiKey && <span className="has-key">✓ key stored</span>}
            </div>
            <div className="provider-actions">
              <button className="btn btn-ghost" onClick={() => setEditing(p.id)}>Edit</button>
              <button className="btn btn-ghost danger" onClick={() => onDelete(p.id)}>Delete</button>
            </div>
          </div>
        ))}
      </div>

      {editing && (
        <div className="card editor">
          <h2>{editing === 'new' ? 'Add Provider' : 'Edit Provider'}</h2>
          <form onSubmit={handleSubmit} className="form-grid">
            <div>
              <label>Name <input name="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
            </div>
            <div>
              <label>Kind
                <select name="kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as typeof form.kind })}>
                  {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                </select>
              </label>
            </div>
            <div>
              <label>Model <input name="model" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} required /></label>
            </div>
            <div>
              <label>Base URL (for openai-compatible / custom) <input type="url" name="baseUrl" value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} /></label>
            </div>
            <div>
              <label>API Key <input type="password" name="apiKey" value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} placeholder={editing === 'new' ? 'Required for new provider' : 'Leave blank to keep existing'} /></label>
            </div>
            <div>
              <label className="checkbox"><input type="checkbox" checked={form.isLocal} onChange={(e) => setForm({ ...form, isLocal: e.target.checked })} /> Local (no key needed)</label>
            </div>
            <div className="full-width">
              <label>Notes <textarea name="notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} /></label>
            </div>
            <div className="form-actions">
              <button type="submit" className="btn btn-primary">Save</button>
              <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}