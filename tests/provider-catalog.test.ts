import { describe, expect, it } from 'vitest'
import { PROVIDER_SUGGESTIONS, detectProviderKey } from '../src/main/providers/catalog'

describe('provider suggestion catalog', () => {
  it('contains exactly the requested suggestions and no preconfigured connections', () => {
    expect(PROVIDER_SUGGESTIONS.map((s) => s.id)).toEqual([
      'openai',
      'anthropic',
      'gemini',
      'mistral',
      'groq',
      'deepseek',
      'xai',
      'ollama',
      'lmstudio',
      'custom'
    ])
    expect(new Set(PROVIDER_SUGGESTIONS.map((s) => s.id)).size).toBe(PROVIDER_SUGGESTIONS.length)
    for (const suggestion of PROVIDER_SUGGESTIONS) {
      expect(suggestion.configured).toBe(false)
      const permittedAssets: Record<string, string | undefined> = {
        openai: './assets/providers/openai.svg',
        deepseek: './assets/providers/deepseek.svg',
        lmstudio: './assets/providers/lmstudio.svg'
      }
      expect(suggestion.icon).toBe(permittedAssets[suggestion.id])
    }
  })
})

describe('detectProviderKey', () => {
  it('detects Anthropic keys by their unique prefix', () => {
    const result = detectProviderKey('sk-ant-api03-example0123456789')
    expect(result.candidates).toEqual(['anthropic'])
    expect(result.ambiguous).toBe(false)
  })

  it('detects Gemini keys by their unique prefix', () => {
    const result = detectProviderKey('AIzaSyExampleKey0123456789')
    expect(result.candidates).toEqual(['gemini'])
  })

  it('detects Groq and xAI keys by their unique prefixes', () => {
    expect(detectProviderKey('gsk_example0123456789').candidates).toEqual(['groq'])
    expect(detectProviderKey('xai-example0123456789').candidates).toEqual(['xai'])
  })

  it('treats generic sk- keys as ambiguous rather than guessing OpenAI', () => {
    const result = detectProviderKey('sk-example0123456789')
    expect(result.candidates).toContain('openai')
    expect(result.candidates).toContain('deepseek')
    expect(result.ambiguous).toBe(true)
  })

  it('returns no candidate for an unrecognized key and never echoes the key', () => {
    const key = 'totally-unknown-secret-value'
    const result = detectProviderKey(key)
    expect(result.candidates).toEqual([])
    expect(result.ambiguous).toBe(false)
    expect(JSON.stringify(result)).not.toContain(key)
  })
})