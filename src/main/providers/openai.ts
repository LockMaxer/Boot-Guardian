import OpenAI from 'openai'
import type { ProviderConfig, AiRepairPlan, DiagnosticBundle } from '../../shared/types'
import { ProviderAdapter, ProviderTestResult } from './types'
import { buildSystemPrompt, buildUserPrompt, buildRepairRetryPrompt } from '../ai/prompt'
import { parseRepairPlan } from '../ai/parse'

export class OpenAiCompatibleAdapter implements ProviderAdapter {
  readonly kind = 'openai-compatible'

  async test(config: ProviderConfig, secret: string): Promise<ProviderTestResult> {
    const start = Date.now()
    try {
      const client = new OpenAI({ apiKey: secret, baseURL: config.baseUrl })
      const isNewModel = /^(gpt-[56]|o[1-9]|chatgpt-)/.test(config.model)
      const response = await client.chat.completions.create({
        model: config.model,
        ...(isNewModel ? { max_completion_tokens: 16 } : { max_tokens: 16 }),
        messages: [{ role: 'user', content: 'ping' }]
      })
      return { ok: true, latencyMs: Date.now() - start, modelEcho: response.choices[0]?.message?.content?.slice(0, 50) }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  async createRepairPlan(
    config: ProviderConfig,
    secret: string,
    bundle: DiagnosticBundle,
    options?: { signal?: AbortSignal }
  ): Promise<AiRepairPlan> {
    const client = new OpenAI({ apiKey: secret, baseURL: config.baseUrl })
    const isNewModel = /^(gpt-[56]|o[1-9]|chatgpt-)/.test(config.model)
    const tokenParams = isNewModel ? { max_completion_tokens: config.maxTokens ?? 32_000 } : { max_tokens: config.maxTokens ?? 32_000 }
    const tempParams = isNewModel ? {} : { temperature: config.temperature ?? 0.1 }
    const systemRole = isNewModel ? 'developer' as const : 'system' as const
    const response = await client.chat.completions.create({
      model: config.model,
      ...tokenParams,
      ...tempParams,
      messages: [
        { role: systemRole, content: buildSystemPrompt() },
        { role: 'user', content: buildUserPrompt(bundle) }
      ],
      response_format: { type: 'json_object' }
    }, { signal: options?.signal })

    const content = response.choices[0]?.message?.content
    if (!content) throw new Error('OpenAI-compatible response contained no content.')
    try {
      return parseRepairPlan(content)
    } catch {
      const retry = await client.chat.completions.create({
        model: config.model,
        ...tokenParams,
        ...tempParams,
        messages: [
          { role: systemRole, content: buildSystemPrompt() },
          { role: 'user', content: buildUserPrompt(bundle) },
          { role: 'assistant', content: content },
          { role: 'user', content: buildRepairRetryPrompt(content) }
        ],
        response_format: { type: 'json_object' }
      }, { signal: options?.signal })
      const retryContent = retry.choices[0]?.message?.content
      if (!retryContent) throw new Error('Retry response was empty.')
      return parseRepairPlan(retryContent)
    }
  }
}