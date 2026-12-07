import { describe, expect, it } from 'vitest'
import { detectProviderKey, PROVIDER_SUGGESTIONS, getProviderSuggestion } from '../src/main/providers/catalog'

describe('detectProviderKey — specificity', () => {
  it('prefers the most specific prefix over a shorter overlapping one', () => {
    // `^sk-ant-` (7 chars) must beat OpenAI's and DeepSeek's `^sk-` (3 chars).
    const result = detectProviderKey('sk-ant-api03-0123456789abcdef')
    expect(result.candidates).toEqual(['anthropic'])
    expect(result.ambiguous).toBe(false)
    expect(result.reason).toMatch(/Anthropic/)
  })

  it('still reports a bare sk- key as ambiguous', () => {
    const result = detectProviderKey('sk-0123456789abcdef')
    expect(result.candidates).toEqual(['openai', 'deepseek'])
    expect(result.ambiguous).toBe(true)
    expect(result.reason).toMatch(/no request has been sent/i)
  })

  it('detects each distinctive prefix on its own', () => {
    expect(detectProviderKey('AIzaSyExampleKey0123456789').candidates).toEqual(['gemini'])
    expect(detectProviderKey('gsk_example0123456789').candidates).toEqual(['groq'])
    expect(detectProviderKey('xai-example0123456789').candidates).toEqual(['xai'])
  })

  it('detects project and service-account OpenAI keys', () => {
    expect(detectProviderKey('sk-proj-0123456789abcdef').candidates).toEqual(['openai'])
    expect(detectProviderKey('sk-svcacct-0123456789abcdef').candidates).toEqual(['openai'])
  })

  it('returns no candidate for an unrecognised key', () => {
    const result = detectProviderKey('totally-unknown-secret-value')
    expect(result.candidates).toEqual([])
    expect(result.ambiguous).toBe(false)
    expect(result.reason).toMatch(/no distinctive prefix/i)
  })

  it('handles an empty key', () => {
    expect(detectProviderKey('').candidates).toEqual([])
    expect(detectProviderKey('   ').reason).toMatch(/No key supplied/i)
  })

  it('ignores leading and trailing whitespace', () => {
    expect(detectProviderKey('  sk-ant-0123456789abcdef  ').candidates).toEqual(['anthropic'])
  })

  it('never echoes any part of the key', () => {
    // The static `keyHint` ("starts with sk-ant-") is a description of the
    // format, not the key, so only the key's own characters are checked.
    const key = 'sk-ant-super-secret-value-987654321'
    const result = detectProviderKey(key)
    for (const fragment of ['super', 'secret', '987654321', key]) {
      expect(JSON.stringify(result)).not.toContain(fragment)
    }
  })
})

describe('provider suggestion catalogue', () => {
  it('contains the ten requested suggestions', () => {
    expect(PROVIDER_SUGGESTIONS.map((s) => s.id)).toEqual([
      'openai', 'anthropic', 'gemini', 'mistral', 'groq', 'deepseek', 'xai', 'ollama', 'lmstudio', 'custom'
    ])
  })

  it('marks every suggestion as not configured', () => {
    for (const suggestion of PROVIDER_SUGGESTIONS) {
      expect(suggestion.configured).toBe(false)
    }
  })

  it('bundles provider logos only when public brand terms permit their use', () => {
    const approvedAssets: Record<string, string | undefined> = {
      openai: './assets/providers/openai.svg',
      deepseek: './assets/providers/deepseek.svg',
      lmstudio: './assets/providers/lmstudio.svg'
    }
    for (const suggestion of PROVIDER_SUGGESTIONS) {
      expect(suggestion.icon).toBe(approvedAssets[suggestion.id])
    }
  })

  it('gives every suggestion an accent colour and a key hint', () => {
    for (const suggestion of PROVIDER_SUGGESTIONS) {
      expect(suggestion.accentColor).toMatch(/^#[0-9a-f]{6}$/i)
      expect(suggestion.keyHint.length).toBeGreaterThan(0)
    }
  })

  it('requires a key for the hosted providers and not for the local ones', () => {
    for (const id of ['openai', 'anthropic', 'gemini', 'mistral', 'groq', 'deepseek', 'xai']) {
      expect(getProviderSuggestion(id).requiresApiKey).toBe(true)
    }
    expect(getProviderSuggestion('ollama').requiresApiKey).toBe(false)
    expect(getProviderSuggestion('ollama').isLocal).toBe(true)
    expect(getProviderSuggestion('lmstudio').isLocal).toBe(true)
  })

  it('throws for an unknown suggestion id', () => {
    expect(() => getProviderSuggestion('nope')).toThrow(/Unknown provider suggestion/)
  })
})