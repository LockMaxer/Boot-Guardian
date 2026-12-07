import type {
  ProviderConfig,
  ProviderConnectionState,
  ProviderModelInfo,
  ProviderSuggestion,
  ProviderValidationInput,
  ProviderValidationResult
} from '../../shared/types'
import { getProviderSuggestion, detectProviderKey } from './catalog'
import { getAdapter, listProviderModels } from './registry'
import { classifyProviderError } from './errors'
import { issueValidationToken } from './validation-token'
import type { ProviderCallOptions } from './types'

/**
 * Connection validation.
 *
 * This is the only place a pasted API key is used, and it obeys three rules:
 *
 *  1. The key is sent to exactly one endpoint — the provider the user chose.
 *     It is never fanned out across services to "see which one accepts it".
 *  2. Prefix detection is reported for information only; it never changes where
 *     the key is sent.
 *  3. Nothing returned here, and no error message, ever contains the key.
 *
 * A validation token is issued only after the live service accepts the key, and
 * it is bound to the exact (kind, baseUrl, model, key) tuple, so a connection
 * cannot be saved without a successful real validation.
 */

function transientConfig(input: ProviderValidationInput, suggestion: ProviderSuggestion): {
  config: ProviderConfig
  explicitModel: boolean
} {
  const baseUrl = input.baseUrl && input.baseUrl.length > 0 ? input.baseUrl : suggestion.baseUrl
  const explicitModel = typeof input.model === 'string' && input.model.trim().length > 0
  const model = explicitModel ? (input.model as string).trim() : suggestion.modelPlaceholder
  const config: ProviderConfig = {
    id: `pending-${suggestion.id}`,
    name: input.name && input.name.trim().length > 0 ? input.name.trim() : suggestion.name,
    kind: suggestion.kind,
    baseUrl,
    model,
    isLocal: suggestion.isLocal,
    suggestionId: suggestion.id,
    state: 'validating'
  }
  return { config, explicitModel }
}

function failure(
  state: ProviderConnectionState,
  message: string,
  extra: Partial<ProviderValidationResult> = {}
): ProviderValidationResult {
  return { ok: false, state, latencyMs: 0, models: [], ...extra, error: message }
}

/**
 * Validates a not-yet-saved connection against the live service.
 * Never throws: every outcome is returned as a classified result.
 */
export async function validateConnection(input: ProviderValidationInput): Promise<ProviderValidationResult> {
  const startedAt = Date.now()
  const apiKey = input.apiKey ?? ''

  let suggestion: ProviderSuggestion
  try {
    suggestion = getProviderSuggestion(input.suggestionId)
  } catch {
    return failure('provider_unavailable', 'That provider is not in the catalogue.')
  }

  // Reported for information only. No request is made here.
  const detection = detectProviderKey(apiKey)
  const detectedSuggestionId =
    detection.candidates.length === 1 && !detection.ambiguous ? detection.candidates[0] : undefined
  const reporting = {
    detectedSuggestionId,
    detectionReason: detection.reason,
    providerName: suggestion.name
  }

  if (suggestion.requiresApiKey && apiKey.trim().length === 0) {
    return failure(
      'not_configured',
      `${suggestion.name} needs an API key. Paste one to continue. ${suggestion.keyHint}`,
      { ...reporting, latencyMs: Date.now() - startedAt }
    )
  }

  const { config, explicitModel } = transientConfig(input, suggestion)

  let adapter
  try {
    adapter = getAdapter(suggestion.kind)
  } catch (error) {
    return failure('provider_unavailable', error instanceof Error ? error.message : String(error), {
      ...reporting,
      latencyMs: Date.now() - startedAt
    })
  }

  try {
    const probe = await adapter.test(config, apiKey)
    if (!probe.ok || probe.state !== 'connected') {
      return failure(probe.state, probe.error ?? 'The provider did not accept this connection.', {
        ...reporting,
        latencyMs: probe.latencyMs ?? Date.now() - startedAt,
        models: probe.models ?? []
      })
    }

    // Prefer the models the probe already returned; only ask again if it did not.
    const models =
      probe.models && probe.models.length > 0
        ? probe.models
        : await listProviderModels(config, apiKey).catch(() => [] as ProviderModelInfo[])

    if (explicitModel && models.length > 0 && !models.some((model) => model.id === config.model)) {
      return failure(
        'provider_unavailable',
        `Authentication succeeded, but "${config.model}" is not in the list of models this key can access. Choose one of the models listed below.`,
        { ...reporting, latencyMs: Date.now() - startedAt, models, reason: 'model-not-available' }
      )
    }

    const validationToken = issueValidationToken(
      { kind: suggestion.kind, baseUrl: config.baseUrl, model: config.model },
      apiKey,
      Date.now()
    )

    return {
      ok: true,
      state: 'connected',
      latencyMs: probe.latencyMs ?? Date.now() - startedAt,
      models,
      validationToken,
      // Echo what was really checked, so the renderer can gate its Save button
      // on the validated tuple instead of on whatever the user last typed.
      validatedModel: config.model,
      validatedBaseUrl: config.baseUrl,
      ...reporting
    }
  } catch (error) {
    const classified = classifyProviderError(error)
    return failure(classified.state, classified.message, {
      ...reporting,
      latencyMs: Date.now() - startedAt
    })
  }
}

/** Lists the models a validated-or-local endpoint exposes. Never throws. */
export async function listModelsForConnection(input: ProviderValidationInput): Promise<ProviderModelInfo[]> {
  try {
    const suggestion = getProviderSuggestion(input.suggestionId)
    const { config } = transientConfig(input, suggestion)
    return await listProviderModels(config, input.apiKey ?? '')
  } catch {
    return []
  }
}

/** Re-runs a validation for an already-stored connection (the "test again" button). */
export async function revalidateConnection(
  config: ProviderConfig,
  secret: string,
  options?: ProviderCallOptions
): Promise<ProviderValidationResult> {
  const startedAt = Date.now()
  try {
    const adapter = getAdapter(config.kind)
    const probe = await adapter.test(config, secret, options)
    if (!probe.ok || probe.state !== 'connected') {
      return failure(probe.state, probe.error ?? 'The provider did not accept this connection.', {
        providerName: config.name,
        latencyMs: probe.latencyMs ?? Date.now() - startedAt,
        models: probe.models ?? []
      })
    }
    return {
      ok: true,
      state: 'connected',
      latencyMs: probe.latencyMs ?? Date.now() - startedAt,
      models: probe.models ?? [],
      providerName: config.name
    }
  } catch (error) {
    const classified = classifyProviderError(error)
    return failure(classified.state, classified.message, {
      providerName: config.name,
      latencyMs: Date.now() - startedAt
    })
  }
}
