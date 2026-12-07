import { describe, expect, it } from 'vitest'
import {
  issueValidationToken,
  verifyValidationToken,
  keyFingerprint
} from '../src/main/providers/validation-token'

const NOW = 1_700_000_000_000
const KEY = 'sk-ant-api03-0123456789abcdefghij'
const FIELDS = {
  kind: 'anthropic' as const,
  baseUrl: 'https://api.anthropic.com',
  model: 'claude-sonnet-5-5'
}

describe('keyFingerprint', () => {
  it('is a stable sha256 hex digest', () => {
    const fingerprint = keyFingerprint(KEY)
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(keyFingerprint(KEY)).toBe(fingerprint)
  })

  it('does not contain the key', () => {
    expect(keyFingerprint(KEY)).not.toContain(KEY)
  })
})

describe('validation tokens', () => {
  it('accepts a token issued for the same tuple', () => {
    const token = issueValidationToken(FIELDS, KEY, NOW)
    expect(verifyValidationToken(token, FIELDS, KEY, NOW + 1_000).valid).toBe(true)
  })

  it('rejects a missing token', () => {
    const check = verifyValidationToken(undefined, FIELDS, KEY, NOW)
    expect(check.valid).toBe(false)
    expect(check.reason).toMatch(/not been validated/i)
  })

  it('rejects a malformed token', () => {
    const check = verifyValidationToken('not-a-token', FIELDS, KEY, NOW)
    expect(check.valid).toBe(false)
    expect(check.reason).toMatch(/malformed/i)
  })

  it('rejects a tampered payload', () => {
    const token = issueValidationToken(FIELDS, KEY, NOW)
    const [payload, signature] = token.split('.')
    const tampered = Buffer.from(payload as string, 'base64url').toString('utf8').replace('claude', 'gpt-5')
    const forged = `${Buffer.from(tampered, 'utf8').toString('base64url')}.${signature}`
    const check = verifyValidationToken(forged, FIELDS, KEY, NOW)
    expect(check.valid).toBe(false)
    expect(check.reason).toMatch(/signature/i)
  })

  it('rejects a forged signature of the same length', () => {
    const token = issueValidationToken(FIELDS, KEY, NOW)
    const [payload, signature] = token.split('.')
    const flipped = (signature as string)
      .split('')
      .map((character, index) => (index === 0 ? (character === 'a' ? 'b' : 'a') : character))
      .join('')
    expect(verifyValidationToken(`${payload}.${flipped}`, FIELDS, KEY, NOW).valid).toBe(false)
  })

  it('expires after the TTL', () => {
    const token = issueValidationToken(FIELDS, KEY, NOW)
    expect(verifyValidationToken(token, FIELDS, KEY, NOW + 9 * 60 * 1000).valid).toBe(true)
    const expired = verifyValidationToken(token, FIELDS, KEY, NOW + 11 * 60 * 1000)
    expect(expired.valid).toBe(false)
    expect(expired.reason).toMatch(/expired/i)
  })

  it('rejects when the key changed after validation', () => {
    const token = issueValidationToken(FIELDS, KEY, NOW)
    const check = verifyValidationToken(token, FIELDS, 'sk-ant-some-other-key', NOW + 10)
    expect(check.valid).toBe(false)
    expect(check.reason).toMatch(/api key changed/i)
  })

  it('rejects when the model changed after validation', () => {
    const token = issueValidationToken(FIELDS, KEY, NOW)
    const check = verifyValidationToken(token, { ...FIELDS, model: 'claude-opus-5-5' }, KEY, NOW + 10)
    expect(check.valid).toBe(false)
    expect(check.reason).toMatch(/model changed/i)
  })

  it('rejects when the provider kind changed', () => {
    const token = issueValidationToken(FIELDS, KEY, NOW)
    const check = verifyValidationToken(
      token,
      { kind: 'openai-compatible' as const, baseUrl: FIELDS.baseUrl, model: FIELDS.model },
      KEY,
      NOW + 10
    )
    expect(check.valid).toBe(false)
    expect(check.reason).toMatch(/provider kind/i)
  })

  it('rejects when the endpoint changed', () => {
    const token = issueValidationToken(FIELDS, KEY, NOW)
    const check = verifyValidationToken(token, { ...FIELDS, baseUrl: 'https://evil.example' }, KEY, NOW + 10)
    expect(check.valid).toBe(false)
    expect(check.reason).toMatch(/endpoint/i)
  })

  it('treats an absent baseUrl and an empty one as the same endpoint', () => {
    const token = issueValidationToken({ kind: 'openai-compatible', model: 'gpt-5.2' }, KEY, NOW)
    expect(verifyValidationToken(token, { kind: 'openai-compatible', baseUrl: '', model: 'gpt-5.2' }, KEY, NOW).valid).toBe(true)
    expect(verifyValidationToken(token, { kind: 'openai-compatible', model: 'gpt-5.2' }, KEY, NOW).valid).toBe(true)
  })

  it('never embeds the key in the token', () => {
    const token = issueValidationToken(FIELDS, KEY, NOW)
    expect(token).not.toContain(KEY)
    expect(Buffer.from(token.split('.')[0] as string, 'base64url').toString('utf8')).not.toContain(KEY)
  })
})