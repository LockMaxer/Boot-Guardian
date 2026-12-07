import OpenAI from 'openai'
import type { ProviderConfig, AiRepairPlan, DiagnosticBundle, ProviderModelInfo } from '../../shared/types'
import { ProviderAdapter, ProviderTestResult, ProviderCallOptions } from './types'
import { classifyProviderError } from './errors'
import { buildSystemPrompt, buildUserPrompt, buildRepairRetryPrompt } from '../ai/prompt'
import { parseRepairPlan } from '../ai/parse'
import { LOCAL_KEY_PLACEHOLDER } from './anthropic'

function requestOptions(options?: ProviderCallOptions): { signal?: AbortSignal } {
  return options?.signal ? { signal: options.signal } : {}
}

/** Model families that use `max_completion_tokens` and a `developer` role. */
function isNewFamily(model: string): boolean {
  return /^(gpt-[56]|o[1-9]|chatgpt-)/.test(model)
}

export class OpenAiCompatibleAdapter implements ProviderAdapter {
  readonly kind = 'openai-compatible'

  private client(config: ProviderConfig, secret: string): OpenAI {
    // An empty key is rejected by the SDK, so local endpoints get a placeholder.
    return new OpenAI({
      apiKey: secret || LOCAL_KEY_PLACEHOLDER,
      baseURL: config.baseUrl,
      maxRetries: 1
    })
  }

  /**
   * Authentication probe. GET /models is the cheapest proof that the key (or the
   * local server) is accepted, and it does not depend on a model name. When the
   * endpoint does not implement /models at all, a one-token completion is used
   * instead so a working chat endpoint is not misreported as unavailable.
   */
  async test(config: ProviderConfig, secret: string, options?: ProviderCallOptions): Promise<ProviderTestResult> {
    const startedAt = Date.now()
    try {
      const page = await this.client(config, secret).models.list(requestOptions(options))
      const models = (page.data ?? []).map((model) => ({
        id: model.id,
        label: model.id,
        ownedBy: model.owned_by
      }))
      return { ok: true, state: 'connected', latencyMs: Date.now() - startedAt, models }
    } catch (error) {
      const classified = classifyProviderError(error)
      if (classified.state === 'provider_unavailable') {
        try {
          await this.client(config, secret).chat.completions.create({
            model: config.model,
            max_tokens: 1,
            messages: [{ role: 'user', content: 'ping' }]
          }, requestOptions(options))
          return { ok: true, state: 'connected', latencyMs: Date.now() - startedAt, models: [] }
        } catch {
          // Fall through: the original error is the more informative one.
        }
      }
      return { ok: false, state: classified.state, latencyMs: Date.now() - startedAt, error: classified.message }
    }
  }

  /** Best-effort model list. Never throws. */
  async listModels(config: ProviderConfig, secret: string, options?: ProviderCallOptions): Promise<ProviderModelInfo[]> {
    try {
      const page = await this.client(config, secret).models.list(requestOptions(options))
      return (page.data ?? []).map((model) => ({ id: model.id, label: model.id, ownedBy: model.owned_by }))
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
    const client = this.client(config, secret)
    const newFamily = isNewFamily(config.model)
    const tokenParams = newFamily
      ? { max_completion_tokens: config.maxTokens ?? 32_000 }
      : { max_tokens: config.maxTokens ?? 32_000 }
    const tempParams = newFamily ? {} : { temperature: config.temperature ?? 0.1 }
    const systemRole = newFamily ? ('developer' as const) : ('system' as const)
    const requestOptionsWithSignal = requestOptions(options)

    const response = await client.chat.completions.create(
      {
        model: config.model,
        ...tokenParams,
        ...tempParams,
        messages: [
          { role: systemRole, content: buildSystemPrompt() },
          { role: 'user', content: buildUserPrompt(bundle) }
        ],
        response_format: { type: 'json_object' }
      },
      requestOptionsWithSignal
    )

    const content = response.choices[0]?.message?.content
    if (!content) throw new Error('OpenAI-compatible response contained no content.')
    try {
      return parseRepairPlan(content)
    } catch {
      const retry = await client.chat.completions.create(
        {
          model: config.model,
          ...tokenParams,
          ...tempParams,
          messages: [
            { role: systemRole, content: buildSystemPrompt() },
            { role: 'user', content: buildUserPrompt(bundle) },
            { role: 'assistant', content },
            { role: 'user', content: buildRepairRetryPrompt(content) }
          ],
          response_format: { type: 'json_object' }
        },
        requestOptionsWithSignal
      )
      const retryContent = retry.choices[0]?.message?.content
      if (!retryContent) throw new Error('Retry response was empty.')
      return parseRepairPlan(retryContent)
    }
  }
}