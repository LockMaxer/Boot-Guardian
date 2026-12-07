import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommandCapture } from '../src/shared/types'

/**
 * Endpoint-routing tests for the provider adapters.
 *
 * The invariant under test: the base URL the user configured is the endpoint the
 * SDK client actually talks to. `validate.ts` binds the validation token to
 * `config.baseUrl`, so if an adapter ignored it the token would certify an
 * endpoint that was never contacted while the key went to the vendor default —
 * which is exactly what the Anthropic and Gemini adapters did before this was
 * fixed.
 *
 * Both SDKs are mocked at the module boundary, so no network request is made
 * and no real key is used.
 */

const anthropicCtor = vi.fn<(options: Record<string, unknown>) => void>()
const geminiCtor = vi.fn<(options: Record<string, unknown>) => void>()
const openaiCtor = vi.fn<(options: Record<string, unknown>) => void>()

const modelsList = vi.fn<() => Promise<{ data: unknown[] }>>()
const messagesCreate = vi.fn<() => Promise<unknown>>()
const genaiModelsList = vi.fn<() => Promise<{ page: unknown[] }>>()

vi.mock('@anthropic-ai/sdk', () => ({
  default: class Anthropic {
    constructor(options: Record<string, unknown>) {
      anthropicCtor(options)
    }
    models = { list: modelsList }
    messages = { create: messagesCreate }
  }
}))

vi.mock('@google/genai', () => ({
  GoogleGenAI: class GoogleGenAI {
    constructor(options: Record<string, unknown>) {
      geminiCtor(options)
    }
    models = { list: genaiModelsList }
  }
}))

vi.mock('openai', () => ({
  default: class OpenAI {
    constructor(options: Record<string, unknown>) {
      openaiCtor(options)
    }
    models = { list: async () => ({ data: [] }) }
  }
}))

vi.mock('../src/main/exec', () => ({
  runCapture: (_command: string, _args: string[], _options?: unknown): Promise<CommandCapture> =>
    Promise.resolve({ command: 'curl', stdout: '{}', stderr: '', exitCode: 0, timedOut: false, durationMs: 1 })
}))

const { AnthropicAdapter } = await import('../src/main/providers/anthropic')
const { GeminiAdapter } = await import('../src/main/providers/gemini')
const { OpenAiCompatibleAdapter } = await import('../src/main/providers/openai')
const { validateConnection } = await import('../src/main/providers/validate')

const KEY = 'sk-ant-test-key-not-a-real-credential'
const GATEWAY = 'https://gateway.internal.example/v1'

function configWith(baseUrl: string | undefined) {
  return {
    id: 'test',
    name: 'Test',
    kind: 'anthropic' as const,
    baseUrl,
    model: 'claude-sonnet-4-5',
    state: 'validating' as const
  }
}

beforeEach(() => {
  anthropicCtor.mockReset()
  geminiCtor.mockReset()
  openaiCtor.mockReset()
  modelsList.mockReset()
  messagesCreate.mockReset()
  genaiModelsList.mockReset()
  modelsList.mockResolvedValue({ data: [] })
  genaiModelsList.mockResolvedValue({ page: [] })
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('AnthropicAdapter endpoint', () => {
  it('sends the key to the configured base URL, not the vendor default', async () => {
    const result = await new AnthropicAdapter().test(configWith(GATEWAY), KEY)
    expect(result.ok).toBe(true)
    expect(anthropicCtor).toHaveBeenCalledTimes(1)
    expect(anthropicCtor.mock.calls[0]?.[0]?.['baseURL']).toBe(GATEWAY)
  })

  it('uses the configured base URL on the model-list path too', async () => {
    await new AnthropicAdapter().listModels(configWith(GATEWAY), KEY)
    expect(anthropicCtor.mock.calls[0]?.[0]?.['baseURL']).toBe(GATEWAY)
  })

  it('uses the configured base URL when building a repair plan', async () => {
    messagesCreate.mockResolvedValue({
      content: [{
        type: 'text',
        text: JSON.stringify({
          schemaVersion: 1,
          summary: 'No action needed.',
          severity: 'info',
          disclaimer: 'Review before applying.',
          findings: [],
          rootCauses: [],
          actions: [],
          commands: [],
          questions: []
        })
      }]
    })
    await new AnthropicAdapter().createRepairPlan(configWith(GATEWAY), KEY, {
      schemaVersion: 1,
      generatedAt: 'now',
      platform: 'linux',
      hostname: 'h',
      sections: [],
      redacted: true
    } as never)
    expect(anthropicCtor.mock.calls[0]?.[0]?.['baseURL']).toBe(GATEWAY)
  })

  it('leaves the base URL unset when the connection has none, so the SDK default applies', async () => {
    await new AnthropicAdapter().test(configWith(undefined), KEY)
    expect(anthropicCtor.mock.calls[0]?.[0]?.['baseURL']).toBeUndefined()
  })
})

describe('GeminiAdapter endpoint', () => {
  it('sends the key to the configured base URL, not the vendor default', async () => {
    const result = await new GeminiAdapter().test({ ...configWith(GATEWAY), kind: 'gemini' }, KEY)
    expect(result.ok).toBe(true)
    expect(geminiCtor).toHaveBeenCalledTimes(1)
    // The Gemini SDK takes the override through httpOptions.baseUrl.
    expect(geminiCtor.mock.calls[0]?.[0]?.['httpOptions']).toEqual({ baseUrl: GATEWAY })
  })

  it('uses the configured base URL on the model-list path too', async () => {
    await new GeminiAdapter().listModels({ ...configWith(GATEWAY), kind: 'gemini' }, KEY)
    expect(geminiCtor.mock.calls[0]?.[0]?.['httpOptions']).toEqual({ baseUrl: GATEWAY })
  })

  it('leaves httpOptions unset when the connection has no base URL', async () => {
    await new GeminiAdapter().test({ ...configWith(undefined), kind: 'gemini' }, KEY)
    expect(geminiCtor.mock.calls[0]?.[0]?.['httpOptions']).toBeUndefined()
  })
})

describe('endpoint routing through validateConnection', () => {
  it('routes a validated Anthropic key to the base URL the user supplied', async () => {
    const result = await validateConnection({
      suggestionId: 'anthropic',
      apiKey: KEY,
      baseUrl: GATEWAY
    })
    expect(result.ok).toBe(true)
    // The token must certify the endpoint that was actually contacted.
    expect(anthropicCtor.mock.calls[0]?.[0]?.['baseURL']).toBe(GATEWAY)
    expect(result.ok && result.validationToken).toBeTruthy()
  })

  it('routes a validated Gemini key to the base URL the user supplied', async () => {
    const result = await validateConnection({
      suggestionId: 'gemini',
      apiKey: 'AIzaTestKeyNotReal',
      baseUrl: GATEWAY
    })
    expect(result.ok).toBe(true)
    expect(geminiCtor.mock.calls[0]?.[0]?.['httpOptions']).toEqual({ baseUrl: GATEWAY })
  })

  it('still honours the base URL for openai-compatible providers (control case)', async () => {
    const result = await validateConnection({
      suggestionId: 'openai',
      apiKey: KEY,
      baseUrl: GATEWAY
    })
    expect(result.ok).toBe(true)
    expect(openaiCtor.mock.calls[0]?.[0]?.['baseURL']).toBe(GATEWAY)
  })
})
/* ─────────────── F5: the result echoes what was validated ─────────────────── */

describe('F5 — validateConnection echoes the validated model and base URL', () => {
  it('echoes the model it validated when the form supplied one', async () => {
    const result = await validateConnection({
      suggestionId: 'anthropic',
      apiKey: KEY,
      model: 'claude-opus-5-5'
    })
    expect(result.ok).toBe(true)
    expect(result.ok && result.validatedModel).toBe('claude-opus-5-5')
  })

  it('echoes the suggestion default when the form left the model blank', async () => {
    // This is the case that made the wizard's Save button lie: main validated
    // the placeholder while the renderer remembered the empty string, so
    // `canSave` was true for a token main would reject.
    const result = await validateConnection({ suggestionId: 'anthropic', apiKey: KEY })
    expect(result.ok).toBe(true)
    expect(result.ok && result.validatedModel).toBeTruthy()
    expect(result.ok && result.validatedModel).not.toBe('')
  })

  it('echoes the base URL it validated', async () => {
    const result = await validateConnection({
      suggestionId: 'anthropic',
      apiKey: KEY,
      baseUrl: GATEWAY
    })
    expect(result.ok && result.validatedBaseUrl).toBe(GATEWAY)
  })

  it('echoes the suggestion endpoint when the form left the base URL blank', async () => {
    const result = await validateConnection({ suggestionId: 'openai', apiKey: KEY })
    expect(result.ok).toBe(true)
    // The suggestion default, not the empty string the renderer holds.
    expect(result.ok && result.validatedBaseUrl).toBeTruthy()
  })

  it('does not echo a model or base URL on failure', async () => {
    const result = await validateConnection({ suggestionId: 'anthropic', apiKey: '' })
    expect(result.ok).toBe(false)
    expect('validatedModel' in result ? result.validatedModel : undefined).toBeUndefined()
    expect('validatedBaseUrl' in result ? result.validatedBaseUrl : undefined).toBeUndefined()
  })
})
