import { createHmac, randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import type { ProviderKind } from '../../shared/types'

/**
 * A connection may only be saved after the main process has validated the exact
 * (kind, baseUrl, model, key) tuple against the live service. `validateConnection`
 * issues this token; `ProviderStore.save` refuses any input without a valid one.
 *
 * The token carries a hash of the key, never the key itself, and expires, so a
 * token scraped out of memory or a log cannot be replayed later.
 */

const TOKEN_TTL_MS = 10 * 60 * 1000

interface TokenPayload {
  kind: ProviderKind
  baseUrl: string
  model: string
  /** sha256 of the API key, hex. */
  kh: string
  /** epoch ms expiry. */
  exp: number
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url')
}

function fromB64url(input: string): Buffer {
  return Buffer.from(input, 'base64url')
}

/** Per-process secret: tokens never survive a restart, by design. */
const PROCESS_SECRET = randomBytes(32)

export function keyFingerprint(apiKey: string): string {
  return createHash('sha256').update(apiKey).digest('hex')
}

function sign(payloadB64: string): string {
  return createHmac('sha256', PROCESS_SECRET).update(payloadB64).digest('base64url')
}

export function issueValidationToken(
  fields: { kind: ProviderKind; baseUrl?: string; model: string },
  apiKey: string,
  now: number
): string {
  const payload: TokenPayload = {
    kind: fields.kind,
    baseUrl: fields.baseUrl ?? '',
    model: fields.model,
    kh: keyFingerprint(apiKey),
    exp: now + TOKEN_TTL_MS
  }
  const payloadB64 = b64url(JSON.stringify(payload))
  return `${payloadB64}.${sign(payloadB64)}`
}

export interface TokenCheck {
  valid: boolean
  reason?: string
}

export function verifyValidationToken(
  token: string | undefined,
  fields: { kind: ProviderKind; baseUrl?: string; model: string },
  apiKey: string,
  now: number
): TokenCheck {
  if (!token) return { valid: false, reason: 'This connection has not been validated yet.' }
  const parts = token.split('.')
  if (parts.length !== 2) return { valid: false, reason: 'Malformed validation token.' }
  const [payloadB64, signature] = parts as [string, string]

  const expected = Buffer.from(sign(payloadB64))
  const provided = Buffer.from(signature)
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return { valid: false, reason: 'Validation token signature mismatch.' }
  }

  let payload: TokenPayload
  try {
    payload = JSON.parse(fromB64url(payloadB64).toString('utf8')) as TokenPayload
  } catch {
    return { valid: false, reason: 'Validation token could not be decoded.' }
  }

  if (payload.exp < now) {
    return { valid: false, reason: 'Validation expired. Test the connection again before saving.' }
  }
  if (payload.kind !== fields.kind) {
    return { valid: false, reason: 'Validation token belongs to a different provider kind.' }
  }
  if (payload.baseUrl !== (fields.baseUrl ?? '')) {
    return { valid: false, reason: 'Validation token belongs to a different endpoint.' }
  }
  if (payload.model !== fields.model) {
    return { valid: false, reason: 'The model changed after validation. Test the connection again.' }
  }
  if (payload.kh !== keyFingerprint(apiKey)) {
    return { valid: false, reason: 'The API key changed after validation. Test the connection again.' }
  }
  return { valid: true }
}