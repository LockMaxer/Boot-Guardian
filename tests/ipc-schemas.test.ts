import { describe, expect, it } from 'vitest'
import {
  analyzeSchema,
  auditLimitSchema,
  detectKeySchema,
  providerConfigInputSchema,
  providerIdSchema,
  providerValidationInputSchema,
  runCommandsSchema
} from '../src/main/validation/ipc-schemas'

/**
 * The renderer is untrusted input. Every IPC entry point parses its arguments
 * with one of these schemas, so these tests assert the boundary actually holds.
 */

describe('detectKeySchema', () => {
  it('accepts a key', () => {
    expect(detectKeySchema.parse({ apiKey: 'sk-ant-x' }).apiKey).toBe('sk-ant-x')
  })

  it('rejects a missing key', () => {
    expect(() => detectKeySchema.parse({})).toThrow()
  })

  it('rejects an absurdly long key', () => {
    expect(() => detectKeySchema.parse({ apiKey: 'x'.repeat(4001) })).toThrow()
  })

  it('strips unexpected properties rather than passing them through', () => {
    // Zod objects strip unknown keys by default, so a compromised renderer
    // cannot smuggle an extra field past the boundary.
    const parsed = detectKeySchema.parse({ apiKey: 'x', suggestionId: 'openai' })
    expect(parsed).toEqual({ apiKey: 'x' })
    expect('suggestionId' in parsed).toBe(false)
  })
})

describe('providerValidationInputSchema', () => {
  const base = { suggestionId: 'anthropic', apiKey: 'sk-ant-0123456789' }

  it('accepts a minimal valid payload', () => {
    expect(providerValidationInputSchema.parse(base).suggestionId).toBe('anthropic')
  })

  it('accepts an endpoint and model override', () => {
    const parsed = providerValidationInputSchema.parse({
      ...base,
      baseUrl: 'https://proxy.example',
      model: 'claude-opus-5-5',
      name: 'Work'
    })
    expect(parsed.model).toBe('claude-opus-5-5')
  })

  it('accepts an empty baseUrl as "use the suggestion default"', () => {
    expect(providerValidationInputSchema.parse({ ...base, baseUrl: '' }).baseUrl).toBe('')
  })

  it('rejects an unknown suggestion id', () => {
    expect(() => providerValidationInputSchema.parse({ ...base, suggestionId: 'not-a-provider' })).toThrow()
  })

  it('rejects a non-URL baseUrl', () => {
    expect(() => providerValidationInputSchema.parse({ ...base, baseUrl: 'not a url' })).toThrow()
  })

  it('rejects an over-long model name', () => {
    expect(() => providerValidationInputSchema.parse({ ...base, model: 'm'.repeat(201) })).toThrow()
  })
})

describe('providerConfigInputSchema', () => {
  const base = {
    name: 'Anthropic',
    kind: 'anthropic',
    model: 'claude-sonnet-5-5',
    apiKey: 'sk-ant-0123456789',
    validationToken: 'a.b'
  }

  it('accepts a validated connection', () => {
    expect(providerConfigInputSchema.parse(base).name).toBe('Anthropic')
  })

  it('accepts the optional tuning fields', () => {
    const parsed = providerConfigInputSchema.parse({ ...base, temperature: 0.2, maxTokens: 4096 })
    expect(parsed.temperature).toBe(0.2)
    expect(parsed.maxTokens).toBe(4096)
  })

  it('rejects an unknown kind', () => {
    expect(() => providerConfigInputSchema.parse({ ...base, kind: 'wat' })).toThrow()
  })

  it('rejects a missing name', () => {
    expect(() => providerConfigInputSchema.parse({ ...base, name: '' })).toThrow()
  })

  it('rejects a temperature outside the sane range', () => {
    expect(() => providerConfigInputSchema.parse({ ...base, temperature: -1 })).toThrow()
    expect(() => providerConfigInputSchema.parse({ ...base, temperature: 5 })).toThrow()
  })

  it('rejects a non-integer or absurd maxTokens', () => {
    expect(() => providerConfigInputSchema.parse({ ...base, maxTokens: 0 })).toThrow()
    expect(() => providerConfigInputSchema.parse({ ...base, maxTokens: 1.5 })).toThrow()
    expect(() => providerConfigInputSchema.parse({ ...base, maxTokens: 500_000 })).toThrow()
  })

  it('rejects an over-long name', () => {
    expect(() => providerConfigInputSchema.parse({ ...base, name: 'n'.repeat(121) })).toThrow()
  })
})

describe('providerIdSchema', () => {
  it('accepts an id', () => {
    expect(providerIdSchema.parse({ id: 'abc' }).id).toBe('abc')
  })

  it('rejects an empty id', () => {
    expect(() => providerIdSchema.parse({ id: '' })).toThrow()
  })
})

describe('runCommandsSchema', () => {
  it('accepts a well-formed request', () => {
    const parsed = runCommandsSchema.parse({
      plan: { schemaVersion: 1 },
      approvedCommandIds: ['c1', 'c2'],
      allowCritical: false
    })
    expect(parsed.approvedCommandIds).toEqual(['c1', 'c2'])
  })

  it('rejects more than 100 approved ids', () => {
    const ids = Array.from({ length: 101 }, (_, index) => `c${index}`)
    expect(() => runCommandsSchema.parse({ plan: {}, approvedCommandIds: ids, allowCritical: false })).toThrow()
  })

  it('rejects a non-boolean allowCritical', () => {
    expect(() => runCommandsSchema.parse({ plan: {}, approvedCommandIds: [], allowCritical: 'yes' })).toThrow()
  })

  it('rejects a missing plan', () => {
    expect(() => runCommandsSchema.parse({ approvedCommandIds: [], allowCritical: false })).toThrow()
  })
})

describe('analyzeSchema', () => {
  const validBundle = {
    schemaVersion: 1,
    collectedAt: '2026-12-07T00:00:00.000Z',
    platform: 'linux',
    arch: 'x64',
    osRelease: '6.8.0',
    hostname: 'host',
    username: 'user',
    homedir: '/home/user',
    redacted: true,
    sections: [],
    summary: { bootLoaderHint: 'grub' }
  }

  it('accepts a provider id and a complete bundle', () => {
    const parsed = analyzeSchema.parse({ providerId: 'anthropic', bundle: validBundle })
    expect(parsed.providerId).toBe('anthropic')
    expect(parsed.bundle.redacted).toBe(true)
  })

  it('accepts a bundle with populated sections', () => {
    const parsed = analyzeSchema.parse({
      providerId: 'anthropic',
      bundle: {
        ...validBundle,
        sections: [
          {
            name: 'lsblk',
            platform: 'linux',
            readOnly: true,
            captures: [{ command: 'lsblk', stdout: 'ok', stderr: '', exitCode: 0, timedOut: false, durationMs: 1 }],
            notes: ['a note']
          }
        ]
      }
    })
    expect(parsed.bundle.sections).toHaveLength(1)
  })

  it('rejects a bundle that is not the produced shape', () => {
    // The bundle crosses an untrusted boundary and is stringified into the
    // outbound prompt, so an arbitrary object must not pass.
    expect(() => analyzeSchema.parse({ providerId: 'anthropic', bundle: { platform: 'linux' } })).toThrow()
    expect(() => analyzeSchema.parse({ providerId: 'anthropic', bundle: {} })).toThrow()
  })

  it('rejects a non-object bundle', () => {
    expect(() => analyzeSchema.parse({ providerId: 'anthropic', bundle: 'nope' })).toThrow()
  })

  it('rejects a bundle claiming a schema version main never produced', () => {
    expect(() => analyzeSchema.parse({ providerId: 'anthropic', bundle: { ...validBundle, schemaVersion: 2 } })).toThrow()
  })

  it('rejects a section that does not declare itself read-only', () => {
    // `readOnly: true` is the collector contract; anything else means the
    // section was not produced by our own diagnostics path.
    expect(() =>
      analyzeSchema.parse({
        providerId: 'anthropic',
        bundle: { ...validBundle, sections: [{ name: 'x', platform: 'linux', readOnly: false, captures: [] }] }
      })
    ).toThrow()
  })

  it('rejects unknown top-level bundle fields', () => {
    expect(() =>
      analyzeSchema.parse({ providerId: 'anthropic', bundle: { ...validBundle, surprise: 'payload' } })
    ).toThrow()
  })

  it('rejects an unbounded bundle', () => {
    // A compromised renderer could otherwise attach a huge object and spend the
    // user's tokens on it.
    expect(() =>
      analyzeSchema.parse({
        providerId: 'anthropic',
        bundle: { ...validBundle, sections: Array.from({ length: 51 }, () => ({ name: 'x', platform: 'linux', readOnly: true, captures: [] })) }
      })
    ).toThrow()
    expect(() =>
      analyzeSchema.parse({
        providerId: 'anthropic',
        bundle: { ...validBundle, summary: { bootLoaderHint: 'x'.repeat(2001) } }
      })
    ).toThrow()
  })

  it('rejects a missing provider id', () => {
    expect(() => analyzeSchema.parse({ bundle: validBundle })).toThrow()
  })
})

describe('auditLimitSchema', () => {
  it('accepts an omitted limit', () => {
    expect(auditLimitSchema.parse(undefined).limit).toBeUndefined()
    expect(auditLimitSchema.parse({}).limit).toBeUndefined()
  })

  it('accepts a sane limit', () => {
    expect(auditLimitSchema.parse({ limit: 500 }).limit).toBe(500)
  })

  it('rejects zero, negatives and absurd limits', () => {
    expect(() => auditLimitSchema.parse({ limit: 0 })).toThrow()
    expect(() => auditLimitSchema.parse({ limit: -1 })).toThrow()
    expect(() => auditLimitSchema.parse({ limit: 10_000 })).toThrow()
  })
})
