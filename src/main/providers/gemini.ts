import { GoogleGenAI } from '@google/genai'
import type { ProviderConfig, AiRepairPlan, DiagnosticBundle } from '../../shared/types'
import { ProviderAdapter, ProviderTestResult } from './types'
import { buildSystemPrompt, buildUserPrompt, buildRepairRetryPrompt } from '../ai/prompt'
import { parseRepairPlan } from '../ai/parse'

export class GeminiAdapter implements ProviderAdapter {
  readonly kind = 'gemini'

  async test(config: ProviderConfig, secret: string): Promise<ProviderTestResult> {
    const start = Date.now()
    try {
      const ai = new GoogleGenAI({ apiKey: secret })
      const response = await ai.models.generateContent({
        model: config.model,
        contents: 'ping',
        config: { maxOutputTokens: 16 }
      })
      return { ok: true, latencyMs: Date.now() - start, modelEcho: response.text?.slice(0, 50) }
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
    const ai = new GoogleGenAI({ apiKey: secret })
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