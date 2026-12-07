import Anthropic from '@anthropic-ai/sdk'
import type { ProviderConfig, AiRepairPlan, DiagnosticBundle, ProviderModelInfo } from '../../shared/types'
import { ProviderAdapter, ProviderTestResult, ProviderCallOptions } from './types'
import { classifyProviderError } from './errors'
import { buildSystemPrompt, buildUserPrompt, buildRepairRetryPrompt } from '../ai/prompt'
import { parseRepairPlan } from '../ai/parse'

/**
 * Placeholder credential for local endpoints that reject an empty string but do
 * not actually check the value. It is not a secret and grants nothing.
 */
export const LOCAL_KEY_PLACEHOLDER = 'bootguardian-local-no-key-required'

function requestOptions(options?: ProviderCallOptions): { signal?: AbortSignal } {
  return options?.signal ? { signal: options.signal } : {}
}

/**
 * SDK client options carrying the validated base URL.
 *
 * The base URL is not cosmetic: `validate.ts` binds the validation token to
 * `config.baseUrl`, so the endpoint the client actually talks to must be the
 * one the user chose. Leaving it unset silently sent the key to
 * `api.anthropic.com` even when the user had pointed the connection at their
 * own gateway, and made the token's endpoint binding inert for this kind.
 *
 * `undefined` is passed through so the SDK's own default (and its
 * `ANTHROPIC_BASE_URL` environment override) still applies when the connection
 * has no explicit base URL.
 */
function clientOptions(config: ProviderConfig, secret: string): { apiKey: string; baseURL?: string; maxRetries: number } {
  return {
    apiKey: secret || LOCAL_KEY_PLACEHOLDER,
    baseURL: config.baseUrl,
    maxRetries: 1
  }
}

export class AnthropicAdapter implements ProviderAdapter {
  readonly kind = 'anthropic'

  /**
   * Authentication probe. Listing models is the cheapest call that proves the key
   * is accepted without depending on any particular model name, so a user can
   * validate a key before choosing a model.
   */
  async test(config: ProviderConfig, secret: string, options?: ProviderCallOptions): Promise<ProviderTestResult> {
    const startedAt = Date.now()
    try {
      const client = new Anthropic(clientOptions(config, secret))
      const page = await client.models.list({}, requestOptions(options))
      const models = (page.data ?? []).map((model) => ({ id: model.id, label: model.display_name ?? model.id }))
      return { ok: true, state: 'connected', latencyMs: Date.now() - startedAt, models }
    } catch (error) {
      const classified = classifyProviderError(error)
      if (classified.state === 'provider_unavailable') {
        // Some gateways expose /messages but not /v1/models. Try a one-token
        // completion so a working endpoint is not reported as unavailable.
        try {
          const client = new Anthropic(clientOptions(config, secret))
          await client.messages.create(
            { model: config.model, max_tokens: 16, messages: [{ role: 'user', content: 'ping' }] },
            requestOptions(options)
          )
          return { ok: true, state: 'connected', latencyMs: Date.now() - startedAt, models: [] }
        } catch {
          // Fall through: the original error is the more informative one.
        }
      }
      return { ok: false, state: classified.state, latencyMs: Date.now() - startedAt, error: classified.message }
    }
  }

  /** Best-effort model list. Never throws: an unavailable list must not block a save. */
  async listModels(config: ProviderConfig, secret: string, options?: ProviderCallOptions): Promise<ProviderModelInfo[]> {
    try {
      const client = new Anthropic(clientOptions(config, secret))
      const page = await client.models.list({}, requestOptions(options))
      return (page.data ?? []).map((model) => ({ id: model.id, label: model.display_name ?? model.id }))
    } catch {
      return []
    }
  }

  async createRepairPlan(
    config: ProviderConfig,
    secret: string,
    bundle: DiagnosticBundle,
    options?: ProviderCallOptions
  ): Promise<AiRepairPlan> {
    const client = new Anthropic({ ...clientOptions(config, secret), maxRetries: 2 })
    const requestOptionsWithSignal = requestOptions(options)
    const response = await client.messages.create(
      {
        model: config.model,
        max_tokens: config.maxTokens ?? 32_000,
        system: buildSystemPrompt(),
        messages: [{ role: 'user', content: buildUserPrompt(bundle) }]
      },
      requestOptionsWithSignal
    )

    const textBlock = response.content.find((block) => block.type === 'text')
    if (!textBlock) throw new Error('Anthropic response contained no text block.')
    try {
      return parseRepairPlan(textBlock.text)
    } catch (parseError) {
      const retry = await client.messages.create(
        {
          model: config.model,
          max_tokens: config.maxTokens ?? 32_000,
          system: buildSystemPrompt(),
          messages: [
            { role: 'user', content: buildUserPrompt(bundle) },
            { role: 'assistant', content: textBlock.text },
            { role: 'user', content: buildRepairRetryPrompt(textBlock.text) }
          ]
        },
        requestOptionsWithSignal
      )
      const retryText = retry.content.find((block) => block.type === 'text')
      if (!retryText) throw parseError
      return parseRepairPlan(retryText.text)
    }
  }
}
