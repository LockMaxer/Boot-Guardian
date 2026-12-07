import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ProviderConfigInput,
  ProviderConnectionState,
  ProviderKeyDetection,
  ProviderModelInfo,
  ProviderSuggestion,
  ProviderValidationInput,
  ProviderValidationResult,
  PublicProviderConfig
} from '../../shared/types'
import { formatDuration } from '../../shared/format'
import { ProviderIcon } from './ProviderIcon'
import { ProviderStateChip, providerStateMeta } from './ProviderStateChip'

/**
 * AI provider setup as a validation wizard.
 *
 * Suggestions are recipes, never connections. The catalogue below only pre-fills
 * a form; a provider becomes usable only after the user pastes a key and
 * `validateProvider` succeeds against the live service. Every card therefore
 * reports "recipe, not a connection", and the panel's rendering is driven
 * entirely by `ProviderConnectionState`.
 *
 * Secrets: the pasted key lives in component state and is only ever forwarded to
 * `detectKey` / `validateProvider` / `listModels` / `saveProvider`. It is never
 * rendered, logged, placed in a URL, or put in a title attribute.
 */

interface ProviderSettingsProps {
  /** Stored connections, owned by the parent so the dashboard picker stays in sync. */
  providers: PublicProviderConfig[]
  /** Re-reads `listProviders()` after any save / delete / test. */
  onRefresh: () => Promise<void> | void
}

interface RowTestOutcome {
  ok: boolean
  state: ProviderConnectionState
  latencyMs?: number
  error?: string
  modelEcho?: string
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return String(error)
}

function modelSummary(model: ProviderModelInfo): string {
  const parts: string[] = []
  if (model.ownedBy) parts.push(model.ownedBy)
  if (typeof model.contextLength === 'number') parts.push(`${model.contextLength.toLocaleString('en-US')} ctx`)
  return parts.join(' · ')
}

export function ProviderSettings({ providers, onRefresh }: ProviderSettingsProps) {
  /* ── catalogue ── */
  const [suggestions, setSuggestions] = useState<ProviderSuggestion[]>([])
  const [catalogueError, setCatalogueError] = useState('')

  /* ── wizard ── */
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [apiKey, setApiKey] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [model, setModel] = useState('')
  const [state, setState] = useState<ProviderConnectionState>('not_configured')
  const [result, setResult] = useState<ProviderValidationResult | null>(null)
  const [models, setModels] = useState<ProviderModelInfo[]>([])
  const [token, setToken] = useState<string | null>(null)
  const [tokenModel, setTokenModel] = useState<string | null>(null)
  const [tokenBaseUrl, setTokenBaseUrl] = useState<string | null>(null)
  const [lastValidatedModel, setLastValidatedModel] = useState<string | null>(null)
  const [validating, setValidating] = useState(false)
  const [validationError, setValidationError] = useState('')
  const [refreshingModels, setRefreshingModels] = useState(false)
  const [modelsNote, setModelsNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [savedNote, setSavedNote] = useState('')
  const [tokenNotice, setTokenNotice] = useState('')

  /* ── key detection ── */
  const [detection, setDetection] = useState<ProviderKeyDetection | null>(null)
  const [detecting, setDetecting] = useState(false)
  const [detectError, setDetectError] = useState('')
  const detectSeq = useRef(0)

  /* ── stored connections ── */
  const [rowBusy, setRowBusy] = useState<string | null>(null)
  const [rowOutcome, setRowOutcome] = useState<Record<string, RowTestOutcome>>({})
  const [rowError, setRowError] = useState<Record<string, string>>({})
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    window.bootguardian
      .listSuggestions()
      .then((list) => { if (alive) setSuggestions(list) })
      .catch((error) => { if (alive) setCatalogueError(messageOf(error)) })
    return () => { alive = false }
  }, [])

  const selected = useMemo(
    () => suggestions.find((suggestion) => suggestion.id === selectedId) ?? null,
    [suggestions, selectedId]
  )
  const isCustom = selected?.kind === 'custom-openai-compatible'
  const trimmedKey = apiKey.trim()
  const trimmedBaseUrl = baseUrl.trim()
  const trimmedModel = model.trim()

  const needsKey = selected?.requiresApiKey === true
  const needsBaseUrl = isCustom && trimmedBaseUrl.length === 0
  const canValidate = selected !== null && !validating && !needsBaseUrl && (!needsKey || trimmedKey.length > 0)

  /* ── debounced prefix detection (informational, no request is sent) ── */
  useEffect(() => {
    const key = apiKey.trim()
    if (!key) {
      setDetection(null)
      setDetecting(false)
      setDetectError('')
      return
    }
    setDetecting(true)
    setDetectError('')
    const seq = ++detectSeq.current
    const timer = setTimeout(() => {
      window.bootguardian
        .detectKey(key)
        .then((found) => {
          if (seq !== detectSeq.current) return
          setDetection(found)
          setDetecting(false)
        })
        .catch((error) => {
          if (seq !== detectSeq.current) return
          setDetectError(messageOf(error))
          setDetecting(false)
        })
    }, 400)
    return () => clearTimeout(timer)
  }, [apiKey])

  const invalidateToken = useCallback((reason: string) => {
    setToken(null)
    setTokenModel(null)
    setTokenBaseUrl(null)
    setResult(null)
    setState('awaiting_validation')
    setValidationError('')
    setSaveError('')
    setSavedNote('')
    setTokenNotice(reason)
  }, [])

  const chooseSuggestion = useCallback((suggestion: ProviderSuggestion, keepKey = false) => {
    setSelectedId(suggestion.id)
    if (!keepKey) setApiKey('')
    setBaseUrl(suggestion.baseUrl ?? '')
    setDisplayName(suggestion.name)
    setModel(suggestion.modelPlaceholder)
    setDetection(null)
    setDetecting(false)
    setDetectError('')
    setResult(null)
    setModels([])
    setModelsNote('')
    setToken(null)
    setTokenModel(null)
    setTokenBaseUrl(null)
    setLastValidatedModel(null)
    setValidationError('')
    setSaveError('')
    setSavedNote('')
    setTokenNotice('')
    setState('awaiting_validation')
  }, [])

  const closePanel = useCallback(() => {
    setSelectedId(null)
    setApiKey('')
    setDetection(null)
    setResult(null)
    setModels([])
    setToken(null)
    setTokenModel(null)
    setTokenBaseUrl(null)
    setLastValidatedModel(null)
    setValidationError('')
    setSaveError('')
    setTokenNotice('')
    setModelsNote('')
    setState('not_configured')
  }, [])

  const changeModel = useCallback((next: string) => {
    if (next === model) return
    setModel(next)
    setModelsNote('')
    if (token || state === 'connected') {
      invalidateToken(
        'The validation token is bound to the exact model that was checked. You changed the model, so the previous proof no longer applies — validate again before saving.'
      )
    }
  }, [model, token, state, invalidateToken])

  const changeBaseUrl = useCallback((next: string) => {
    if (next === baseUrl) return
    setBaseUrl(next)
    if (token || state === 'connected') {
      invalidateToken(
        'The validation token is bound to the endpoint that was checked. You changed the base URL, so validate again before saving.'
      )
    }
  }, [baseUrl, token, state, invalidateToken])

  const changeApiKey = useCallback((next: string) => {
    if (next === apiKey) return
    setApiKey(next)
    if (token || state === 'connected') {
      invalidateToken('You changed the API key, so the previous validation no longer applies. Validate again before saving.')
    }
  }, [apiKey, token, state, invalidateToken])

  const runValidation = useCallback(async () => {
    if (!selected) return
    setValidating(true)
    setState('validating')
    setResult(null)
    setValidationError('')
    setSaveError('')
    setSavedNote('')
    setTokenNotice('')
    const input: ProviderValidationInput = {
      suggestionId: selected.id,
      apiKey,
      ...(trimmedBaseUrl ? { baseUrl: trimmedBaseUrl } : {}),
      ...(trimmedModel ? { model: trimmedModel } : {}),
      ...(displayName.trim() ? { name: displayName.trim() } : {})
    }
    try {
      const res = await window.bootguardian.validateProvider(input)
      setResult(res)
      setModels(res.models)
      setState(res.state)
      if (res.ok && res.validationToken) {
        // The token covers exactly the model that was just checked. If the
        // endpoint's model list does not contain it, fall back to the first
        // offered model and require a fresh validation rather than keeping a
        // token that does not match the selection.
        if (res.models.length > 0 && !res.models.some((entry) => entry.id === trimmedModel)) {
          const first = res.models[0]
          if (first) {
            setModel(first.id)
            setToken(null)
            setTokenModel(null)
            setTokenBaseUrl(null)
            setLastValidatedModel(trimmedModel || null)
            setTokenNotice(
              `The endpoint did not list "${trimmedModel || 'the default model'}". Selection defaulted to "${first.id}" — validate again to save this connection.`
            )
            return
          }
        }
        setToken(res.validationToken)
        // Record the values main says it checked, not the values in the form:
        // a blank model is validated against the suggestion's default, and a
        // blank base URL against the suggestion's endpoint, so the typed value
        // and the validated value legitimately differ.
        setTokenModel(res.validatedModel ?? trimmedModel)
        setTokenBaseUrl(res.validatedBaseUrl ?? trimmedBaseUrl)
        setLastValidatedModel(res.validatedModel ?? trimmedModel)
        setModelsNote(
          res.models.length === 0
            ? 'The endpoint did not expose a model list, so the default model name is used as entered.'
            : ''
        )
      } else {
        setToken(null)
        setTokenModel(null)
        setTokenBaseUrl(null)
      }
    } catch (error) {
      // validateProvider is documented never to throw; a throw here means the
      // IPC boundary itself failed.
      setResult(null)
      setState('connection_error')
      setValidationError(messageOf(error))
      setToken(null)
      setTokenModel(null)
      setTokenBaseUrl(null)
    } finally {
      setValidating(false)
    }
  }, [selected, apiKey, trimmedBaseUrl, trimmedModel, displayName])

  const refreshModels = useCallback(async () => {
    if (!selected) return
    setRefreshingModels(true)
    setModelsNote('')
    try {
      const list = await window.bootguardian.listModels({
        suggestionId: selected.id,
        apiKey,
        ...(trimmedBaseUrl ? { baseUrl: trimmedBaseUrl } : {}),
        ...(trimmedModel ? { model: trimmedModel } : {})
      })
      setModels(list)
      if (list.length === 0) {
        setModelsNote('The endpoint did not expose a model list.')
      } else if (trimmedModel && !list.some((entry) => entry.id === trimmedModel)) {
        setModelsNote(`"${trimmedModel}" is not in the list this endpoint exposes. Pick one and validate again.`)
      }
    } catch (error) {
      setModelsNote(messageOf(error))
    } finally {
      setRefreshingModels(false)
    }
  }, [selected, apiKey, trimmedBaseUrl, trimmedModel])

  const save = useCallback(async () => {
    if (!selected || !token) return
    setSaving(true)
    setSaveError('')
    setSavedNote('')
    const input: ProviderConfigInput = {
      name: displayName.trim() || selected.name,
      kind: selected.kind,
      model: trimmedModel,
      ...(trimmedBaseUrl ? { baseUrl: trimmedBaseUrl } : {}),
      ...(trimmedKey ? { apiKey } : {}),
      isLocal: selected.isLocal,
      suggestionId: selected.id,
      validationToken: token
    }
    try {
      await window.bootguardian.saveProvider(input)
      await onRefresh()
      setSavedNote(`Saved "${input.name}". It is now listed under configured connections.`)
      closePanel()
    } catch (error) {
      // A save without a valid token throws in the main process.
      setSaveError(messageOf(error))
    } finally {
      setSaving(false)
    }
  }, [selected, token, displayName, trimmedModel, trimmedBaseUrl, trimmedKey, apiKey, onRefresh, closePanel])

  const testStored = useCallback(async (id: string) => {
    setRowBusy(id)
    setRowError((prev) => ({ ...prev, [id]: '' }))
    setRowOutcome((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    try {
      const outcome = await window.bootguardian.testProvider(id)
      setRowOutcome((prev) => ({ ...prev, [id]: outcome }))
      await onRefresh()
    } catch (error) {
      setRowError((prev) => ({ ...prev, [id]: messageOf(error) }))
    } finally {
      setRowBusy(null)
    }
  }, [onRefresh])

  const removeStored = useCallback(async (id: string) => {
    setRowBusy(id)
    setRowError((prev) => ({ ...prev, [id]: '' }))
    try {
      await window.bootguardian.deleteProvider(id)
      await onRefresh()
      setConfirmDeleteId(null)
      setRowOutcome((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
    } catch (error) {
      setRowError((prev) => ({ ...prev, [id]: messageOf(error) }))
    } finally {
      setRowBusy(null)
    }
  }, [onRefresh])

  const detectionCandidates = useMemo(
    () => (detection?.candidates ?? []).map((id) => suggestions.find((entry) => entry.id === id)).filter((entry): entry is ProviderSuggestion => !!entry),
    [detection, suggestions]
  )

  // The token is bound to the exact (kind, baseUrl, model) tuple main checked,
  // so Save is enabled only while the form still holds those values. Comparing
  // against the echoed `validatedModel`/`validatedBaseUrl` rather than against
  // the raw form fields is what keeps the button honest when the user left a
  // field blank and main validated the suggestion's default.
  const tokenMatchesModel = token !== null && tokenModel === trimmedModel
  const tokenMatchesBaseUrl = token !== null && tokenBaseUrl === trimmedBaseUrl
  const canSave = tokenMatchesModel && tokenMatchesBaseUrl && !saving && state === 'connected'

  return (
    <div className="providers-page">
      <div className="card notice">
        <div>
          <div className="notice-title">Suggestions are recipes, not connections</div>
          <p>
            Nothing below is connected, available or usable yet. Each card is a pre-filled form: it only supplies an
            endpoint, a default model name and a key-format hint. A provider becomes usable after you paste an API key
            and BootGuardian validates it against the live service. Keys are never displayed here and never leave this
            machine except in that single validation request to the provider you chose.
          </p>
        </div>
      </div>

      {catalogueError && <div className="inline-error">Could not load the provider catalogue: {catalogueError}</div>}

      <div className="card">
        <div className="card-header">
          <h2>1 · Choose a provider</h2>
          <span className="muted-note">{suggestions.length} suggestions</span>
        </div>
        {suggestions.length === 0 && !catalogueError && <p className="empty">Loading the suggestion catalogue…</p>}
        <div className="suggestion-grid">
          {suggestions.map((suggestion) => {
            const active = suggestion.id === selectedId
            return (
              <button
                key={suggestion.id}
                type="button"
                className={`suggestion-card ${active ? 'is-active' : ''}`}
                aria-pressed={active}
                onClick={() => (active ? closePanel() : chooseSuggestion(suggestion))}
              >
                <span className="suggestion-head">
                  <ProviderIcon suggestion={suggestion} />
                  <span className="suggestion-name">{suggestion.name}</span>
                  {suggestion.isLocal && <span className="badge badge-ok">Local</span>}
                </span>
                <span className="suggestion-desc">{suggestion.description}</span>
                <span className="suggestion-key-hint">Key: {suggestion.keyHint}</span>
                <span className="suggestion-foot">
                  <span className="kind-badge">{suggestion.kind}</span>
                  <span className="suggestion-state">recipe · not connected</span>
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {selected && (
        <div className="card wizard">
          <div className="card-header">
            <h2>
              2 · Configure {selected.name}
            </h2>
            <button type="button" className="btn btn-ghost small" onClick={closePanel}>Close</button>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="pv-api-key">API key</label>
              <input
                id="pv-api-key"
                type="password"
                value={apiKey}
                onChange={(event) => changeApiKey(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder={selected.requiresApiKey ? 'Paste a key for this provider' : 'Optional — this server usually needs no key'}
              />
              <span className="field-hint">
                {selected.requiresApiKey
                  ? `Required. ${selected.keyHint}.`
                  : `Optional. ${selected.keyHint}.`}{' '}
                Stored through the operating system's encrypted secret storage, never in plain text.
              </span>
            </div>

            <div className="field">
              <label htmlFor="pv-base-url">Base URL override</label>
              <input
                id="pv-base-url"
                type="url"
                value={baseUrl}
                onChange={(event) => changeBaseUrl(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder={selected.baseUrl ?? 'https://host:port/v1'}
                required={needsBaseUrl}
              />
              <span className="field-hint">
                {isCustom
                  ? 'Required for a custom endpoint. The full base URL, including any /v1 suffix.'
                  : `Leave as-is to use the default (${selected.baseUrl ?? 'no default'}).`}
              </span>
            </div>

            <div className="field">
              <label htmlFor="pv-name">Display name</label>
              <input
                id="pv-name"
                type="text"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder={selected.name}
              />
              <span className="field-hint">Optional. Shown in the provider picker and the audit log.</span>
            </div>

            <div className="field">
              <label htmlFor="pv-model">Model</label>
              <input
                id="pv-model"
                type="text"
                value={model}
                onChange={(event) => changeModel(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder={selected.modelPlaceholder}
              />
              <span className="field-hint">
                Validated against this exact model name. After a successful check you can pick from the models the
                endpoint reports.
              </span>
            </div>
          </div>

          {/* ── 3 · auto-detect ── */}
          <section className="wizard-section">
            <h3>3 · Key detection</h3>
            {!trimmedKey ? (
              <p className="muted-note">Paste a key above and BootGuardian will look at its prefix.</p>
            ) : detecting ? (
              <p className="muted-note">Checking the key prefix…</p>
            ) : (
              <div className="detect-box">
                <p className="detect-reason">{detection?.reason ?? 'No detection result.'}</p>
                <p className="detect-scope">
                  Informational only: this is a local prefix comparison. No request has been sent to any provider, and
                  detection never decides where the key is sent — you do.
                </p>
                {detection?.ambiguous && detectionCandidates.length > 0 && (
                  <div className="candidate-row">
                    <span className="muted-note">This key format is shared. Which provider is it for?</span>
                    <div className="candidate-buttons">
                      {detectionCandidates.map((candidate) => (
                        <button
                          key={candidate.id}
                          type="button"
                          className="btn btn-ghost small"
                          onClick={() => chooseSuggestion(candidate, true)}
                        >
                          {candidate.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {detection && detection.candidates.length === 0 && (
                  <p className="detect-scope">
                    The key has no distinctive prefix, so BootGuardian will not guess. Pick the provider from the
                    catalogue above and the key is validated against that one provider only.
                  </p>
                )}
              </div>
            )}
            {detectError && <div className="inline-error">Detection failed: {detectError}</div>}
          </section>

          {/* ── 4 · validate ── */}
          <section className="wizard-section">
            <div className="wizard-actions">
              <button type="button" className="btn btn-primary" onClick={runValidation} disabled={!canValidate}>
                {validating ? 'Validating…' : '④ Validate connection'}
              </button>
              <ProviderStateChip state={state} />
              {result && typeof result.latencyMs === 'number' && (
                <span className="muted-note">{formatDuration(result.latencyMs)}</span>
              )}
            </div>
            {needsBaseUrl && <p className="inline-warn">A custom endpoint needs a base URL before it can be validated.</p>}
            {needsKey && !trimmedKey && <p className="inline-warn">{selected.name} needs an API key before it can be validated.</p>}
            {validationError && <div className="inline-error">Validation could not be completed: {validationError}</div>}
          </section>

          {/* ── 5 · result states ── */}
          {(result !== null || state === 'validating') && (
            <section className="wizard-section">
              <div className={`result-panel state-${providerStateMeta(state).tone}`}>
                <div className="result-head">
                  <ProviderStateChip state={state} />
                  <span className="result-blurb">{providerStateMeta(state).blurb}</span>
                </div>
                {state === 'validating' && (
                  <p className="muted-note">
                    Contacting {selected.name} with the endpoint, model and key you entered. Nothing is stored until you
                    save.
                  </p>
                )}
                {state === 'connected' && (
                  <p className="result-ok">
                    {result?.providerName ?? selected.name} accepted the key
                    {result?.detectedSuggestionId ? ` (key format detected as ${result.detectedSuggestionId})` : ''}.
                    Pick a model below, then save.
                  </p>
                )}
                {(state === 'invalid_key' || state === 'provider_unavailable' || state === 'connection_error' || state === 'not_configured') && (
                  <>
                    <p className="result-error">
                      {result?.error ?? 'The provider did not accept this connection.'}
                      {result?.reason ? ` (${result.reason})` : ''}
                    </p>
                    <button type="button" className="btn btn-ghost" onClick={runValidation} disabled={!canValidate}>
                      Test again
                    </button>
                  </>
                )}
              </div>
            </section>
          )}

          {tokenNotice && (
            <section className="wizard-section">
              <div className="inline-warn">{tokenNotice}</div>
            </section>
          )}

          {/* ── 6 · models ── */}
          {(state === 'connected' || models.length > 0) && (
            <section className="wizard-section">
              <div className="section-head">
                <h3>Model</h3>
                <button type="button" className="btn btn-ghost small" onClick={refreshModels} disabled={refreshingModels}>
                  {refreshingModels ? 'Refreshing…' : 'Refresh models'}
                </button>
              </div>
              {models.length === 0 ? (
                <p className="muted-note">
                  The endpoint did not expose a model list. Using the model name entered above
                  {trimmedModel ? ` ("${trimmedModel}")` : ''}.
                </p>
              ) : (
                <div className="model-list" role="radiogroup" aria-label="Model">
                  {models.map((entry) => {
                    const checked = entry.id === trimmedModel
                    return (
                      <label key={entry.id} className={`model-option ${checked ? 'is-selected' : ''}`}>
                        <input
                          type="radio"
                          name="pv-model-choice"
                          value={entry.id}
                          checked={checked}
                          onChange={() => changeModel(entry.id)}
                        />
                        <span className="model-body">
                          <span className="model-id">{entry.id}</span>
                          {entry.label && <span className="model-label">{entry.label}</span>}
                          {modelSummary(entry) && <span className="model-meta">{modelSummary(entry)}</span>}
                        </span>
                      </label>
                    )
                  })}
                </div>
              )}
              {modelsNote && <p className="muted-note">{modelsNote}</p>}
              <p className="muted-note">
                Changing the model clears the validation token: the token is bound to the exact model that was checked,
                so a different model has to be validated again.
              </p>
            </section>
          )}

          {/* ── 7 · save ── */}
          <section className="wizard-section">
            <div className="wizard-actions">
              <button type="button" className="btn btn-primary" onClick={save} disabled={!canSave}>
                {saving ? 'Saving…' : 'Save connection'}
              </button>
              {!tokenMatchesModel && (
                <span className="muted-note">
                  {state === 'connected'
                    ? 'Validate the selected model to unlock saving.'
                    : 'Saving unlocks once the selected model validates.'}
                </span>
              )}
              {tokenMatchesModel && <span className="muted-note">Validation token matches the selected model.</span>}
            </div>
            {saveError && <div className="inline-error">Save failed: {saveError}</div>}
            {lastValidatedModel !== null && lastValidatedModel !== trimmedModel && (
              <p className="muted-note">
                Last validated model: <code>{lastValidatedModel}</code>. The selected model has not been validated.
              </p>
            )}
          </section>
        </div>
      )}

      {savedNote && <div className="inline-ok">{savedNote}</div>}

      {/* ── 8 · configured connections ── */}
      <div className="card">
        <div className="card-header">
          <h2>Configured connections</h2>
          <span className="muted-note">{providers.length} stored</span>
        </div>
        {providers.length === 0 ? (
          <p className="empty">
            No stored connections yet. A connection appears here only after a successful validation and a save.
          </p>
        ) : (
          <div className="stored-list">
            {providers.map((provider) => {
              const outcome = rowOutcome[provider.id]
              const rowErr = rowError[provider.id]
              const busy = rowBusy === provider.id
              return (
                <div key={provider.id} className={`stored-row state-${providerStateMeta(provider.state).tone}`}>
                  <div className="stored-main">
                    <div className="stored-title">
                      <strong>{provider.name}</strong>
                      <span className="kind-badge">{provider.kind}</span>
                      {provider.isLocal && <span className="badge badge-ok">Local</span>}
                      <ProviderStateChip state={provider.state} />
                    </div>
                    <div className="stored-meta">
                      <code>{provider.model}</code>
                      {provider.baseUrl && <span className="muted-note">{provider.baseUrl}</span>}
                      <span className={provider.hasApiKey ? 'has-key' : 'no-key'}>
                        {provider.hasApiKey ? '✓ key stored (never displayed)' : 'no key stored'}
                      </span>
                      {provider.validatedAt && (
                        <span className="muted-note">validated {new Date(provider.validatedAt).toLocaleString()}</span>
                      )}
                    </div>
                    <div className="stored-blurb">{providerStateMeta(provider.state).blurb}</div>
                    {provider.state !== 'connected' && provider.lastError && (
                      <div className="inline-error">{provider.lastError}</div>
                    )}
                    {outcome && (
                      <div className={`inline-${outcome.ok ? 'ok' : 'error'}`}>
                        {outcome.ok ? 'Test passed' : 'Test failed'}: {outcome.state}
                        {typeof outcome.latencyMs === 'number' ? ` · ${formatDuration(outcome.latencyMs)}` : ''}
                        {outcome.modelEcho ? ` · model ${outcome.modelEcho}` : ''}
                        {outcome.error ? ` — ${outcome.error}` : ''}
                      </div>
                    )}
                    {rowErr && <div className="inline-error">{rowErr}</div>}
                  </div>
                  <div className="stored-actions">
                    <button
                      type="button"
                      className="btn btn-ghost small"
                      onClick={() => testStored(provider.id)}
                      disabled={busy}
                    >
                      {busy ? 'Testing…' : 'Test again'}
                    </button>
                    {confirmDeleteId === provider.id ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-danger small"
                          onClick={() => removeStored(provider.id)}
                          disabled={busy}
                        >
                          Confirm delete
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost small"
                          onClick={() => setConfirmDeleteId(null)}
                          disabled={busy}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-ghost danger small"
                        onClick={() => setConfirmDeleteId(provider.id)}
                        disabled={busy}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
