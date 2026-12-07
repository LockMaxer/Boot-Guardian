import { GoogleGenAI } from '@google/genai'
import type { ProviderConfig, AiRepairPlan, DiagnosticBundle, ProviderModelInfo } from '../../shared/types'
import { ProviderAdapter, ProviderTestResult, ProviderCallOptions } from './types'
import { classifyProviderError } from './errors'
import { buildSystemPrompt, buildUserPrompt, buildRepairRetryPrompt } from '../ai/prompt'
import { parseRepairPlan } from '../ai/parse'
import { LOCAL_KEY_PLACEHOLDER } from './anthropic'

export class GeminiAdapter implements ProviderAdapter {
  readonly kind = 'gemini'

  /**
   * SDK client carrying the validated base URL.
   *
   * `validate.ts` binds the validation token to `config.baseUrl`, so the
   * endpoint contacted here must be the one the user chose. Without this the
   * key always went to `generativelanguage.googleapis.com`, and the token's
   * endpoint binding was inert for this kind.
   *
   * `undefined` is passed through so the SDK default (and its
   * `GEMINI_NEXT_GEN_API_BASE_URL` override) still applies when the connection
   * has no explicit base URL.
   */
  private client(config: ProviderConfig, secret: string): GoogleGenAI {
    return new GoogleGenAI({
      apiKey: secret || LOCAL_KEY_PLACEHOLDER,
      httpOptions: config.baseUrl ? { baseUrl: config.baseUrl } : undefined
    })
  }

  /** Authentication probe via the model list — no model name required. */
  async test(config: ProviderConfig, secret: string, options?: ProviderCallOptions): Promise<ProviderTestResult> {
    const startedAt = Date.now()
    try {
      const pager = await this.client(config, secret).models.list({ config: { abortSignal: options?.signal } })
      const models: ProviderModelInfo[] = (pager.page ?? []).map((model) => ({
        id: (model.name ?? '').replace(/^models\//, ''),
        label: model.displayName ?? model.name ?? undefined
      }))
      return { ok: true, state: 'connected', latencyMs: Date.now() - startedAt, models }
    } catch (error) {
      const classified = classifyProviderError(error)
      if (classified.state === 'provider_unavailable') {
        try {
          await this.client(config, secret).models.generateContent({
            model: config.model,
            contents: 'ping',
            config: { maxOutputTokens: 16, abortSignal: options?.signal }
          })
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
      const pager = await this.client(config, secret).models.list({ config: { abortSignal: options?.signal } })
      return (pager.page ?? []).map((model) => ({
        id: (model.name ?? '').replace(/^models\//, ''),
        label: model.displayName ?? model.name ?? undefined
      }))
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
    const ai = this.client(config, secret)
    const response = await ai.models.generateContent({
      model: config.model,
      contents: [{ role: 'user', parts: [{ text: buildUserPrompt(bundle) }] }],
      config: {
        maxOutputTokens: config.maxTokens ?? 32_000,
        temperature: config.temperature ?? 0.1,
        systemInstruction: { parts: [{ text: buildSystemPrompt() }] },
        responseMimeType: 'application/json',
        abortSignal: options?.signal
      }
    })

    const text = response.text
    if (!text) throw new Error('Gemini response contained no text.')
    try {
      return parseRepairPlan(text)
    } catch {
      const retry = await ai.models.generateContent({
        model: config.model,
        contents: [
          { role: 'user', parts: [{ text: buildUserPrompt(bundle) }] },
          { role: 'model', parts: [{ text }] },
          { role: 'user', parts: [{ text: buildRepairRetryPrompt(text) }] }
        ],
        config: {
          maxOutputTokens: config.maxTokens ?? 32_000,
          temperature: 0,
          systemInstruction: { parts: [{ text: buildSystemPrompt() }] },
          responseMimeType: 'application/json',
          abortSignal: options?.signal
        }
      })
      const retryText = retry.text
      if (!retryText) throw new Error('Retry response was empty.')
      return parseRepairPlan(retryText)
    }
  }
}
