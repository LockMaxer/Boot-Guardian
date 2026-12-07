import Anthropic from '@anthropic-ai/sdk'
import type { ProviderConfig, AiRepairPlan, DiagnosticBundle } from '../../shared/types'
import { ProviderAdapter, ProviderTestResult } from './types'
import { buildSystemPrompt, buildUserPrompt, buildRepairRetryPrompt } from '../ai/prompt'
import { parseRepairPlan } from '../ai/parse'

export class AnthropicAdapter implements ProviderAdapter {
  readonly kind = 'anthropic'

  async test(config: ProviderConfig, secret: string): Promise<ProviderTestResult> {
    const start = Date.now()
    try {
      const client = new Anthropic({ apiKey: secret })
      const response = await client.messages.create({
        model: config.model,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'ping' }]
      })
      return { ok: true, latencyMs: Date.now() - start, modelEcho: response.content[0]?.type === 'text' ? response.content[0].text.slice(0, 50) : undefined }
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
    const client = new Anthropic({ apiKey: secret })
    const response = await client.messages.create({
      model: config.model,
      max_tokens: config.maxTokens ?? 32_000,
      system: buildSystemPrompt(),
      messages: [{ role: 'user', content: buildUserPrompt(bundle) }]
    }, { signal: options?.signal })

    const textBlock = response.content.find((b) => b.type === 'text')
    if (!textBlock) throw new Error('Anthropic response contained no text block.')
    try {
      return parseRepairPlan(textBlock.text)
    } catch (e) {
      const retry = await client.messages.create({
        model: config.model,
        max_tokens: config.maxTokens ?? 32_000,
        system: buildSystemPrompt(),
        messages: [
          { role: 'user', content: buildUserPrompt(bundle) },
          { role: 'assistant', content: textBlock.text },
          { role: 'user', content: buildRepairRetryPrompt(textBlock.text) }
        ]
      }, { signal: options?.signal })
      const retryText = retry.content.find((b) => b.type === 'text')
      if (!retryText) throw e
      return parseRepairPlan(retryText.text)
    }
  }
}