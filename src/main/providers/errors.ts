import type { ProviderConnectionState } from '../../shared/types'

/**
 * A classified, renderer-safe description of a provider failure.
 * `message` is always scrubbed of anything that resembles an API key.
 */
export interface ClassifiedProviderError {
  state: Extract<ProviderConnectionState, 'invalid_key' | 'provider_unavailable' | 'connection_error'>
  message: string
  /** HTTP status when the provider supplied one. */
  status?: number
}

const KEY_SHAPES: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{6,}/g,
  /\bsk-ant-[A-Za-z0-9_-]{6,}/gi,
  /\bAIza[A-Za-z0-9_-]{6,}/g,
  /\bgsk_[A-Za-z0-9_-]{6,}/g,
  /\bxai-[A-Za-z0-9_-]{6,}/gi,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi,
  /\b(?:api[-_]?key|apikey|token)\s*[:=]\s*\S+/gi
]

/** Strips anything key-shaped out of a message before it crosses the IPC boundary. */
export function scrubSecrets(text: string): string {
  let out = text
  for (const pattern of KEY_SHAPES) out = out.replace(pattern, '<redacted>')
  // Collapse the result so a scrubbed message never reads as empty.
  return out.trim()
}

function statusOf(error: unknown): number | undefined {
  const direct = (error as { status?: unknown; statusCode?: unknown } | null)?.status
    ?? (error as { statusCode?: unknown } | null)?.statusCode
  if (typeof direct === 'number') return direct
  const response = (error as { response?: { status?: unknown } } | null)?.response?.status
  if (typeof response === 'number') return response
  return undefined
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message || error.name
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

function codeOf(error: unknown): string {
  const code = (error as { code?: unknown; cause?: { code?: unknown } } | null)?.code
    ?? (error as { cause?: { code?: unknown } } | null)?.cause?.code
  return typeof code === 'string' ? code : ''
}

const NETWORK_CODES = new Set([
  'ENOTFOUND',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
  'ABORT_ERR'
])

const NETWORK_PHRASES = [
  'fetch failed',
  'network error',
  'socket hang up',
  'connection error',
  'connection refused',
  'timed out',
  'timeout',
  'econnreset',
  'getaddrinfo',
  'certificate',
  'tls',
  'ssl',
  'dns'
]

const AUTH_PHRASES = [
  'invalid api key',
  'incorrect api key',
  'invalid_api_key',
  'invalid authentication',
  'invalid authentication credentials',
  'unauthorized',
  'authentication',
  'api key not valid',
  'permission denied',
  'forbidden',
  'invalid token',
  'expired token',
  'access denied',
  'no auth credentials found'
]

const UNAVAILABLE_PHRASES = [
  'overloaded',
  'rate limit',
  'rate_limit',
  'quota',
  'insufficient_quota',
  'too many requests',
  'service unavailable',
  'internal server error',
  'bad gateway',
  'gateway timeout',
  'model not found',
  'does not exist or you do not have access',
  'not available in your region',
  'capacity',
  'server had an error',
  'temporarily unavailable',
  'maintenance'
]

/**
 * Maps any provider failure onto one of the three failure states the UI can
 * show. Auth failures are checked first because a 403 on a wrong key is the
 * most common outcome and must never be reported as a generic outage.
 */
export function classifyProviderError(error: unknown): ClassifiedProviderError {
  const status = statusOf(error)
  const message = messageOf(error)
  const code = codeOf(error)
  const haystack = `${message} ${code}`.toLowerCase()

  if (status === 401 || status === 403) {
    return { state: 'invalid_key', status, message: scrubSecrets(message) }
  }

  if (AUTH_PHRASES.some((phrase) => haystack.includes(phrase))) {
    return { state: 'invalid_key', status, message: scrubSecrets(message) }
  }

  if (status === 404) {
    return {
      state: 'provider_unavailable',
      status,
      message: scrubSecrets(message || 'The endpoint or model was not found.')
    }
  }

  if (status === 429 || (status !== undefined && status >= 500)) {
    return { state: 'provider_unavailable', status, message: scrubSecrets(message) }
  }

  if (code && NETWORK_CODES.has(code)) {
    return { state: 'connection_error', status, message: scrubSecrets(message || code) }
  }

  if (NETWORK_PHRASES.some((phrase) => haystack.includes(phrase))) {
    return { state: 'connection_error', status, message: scrubSecrets(message) }
  }

  if (UNAVAILABLE_PHRASES.some((phrase) => haystack.includes(phrase))) {
    return { state: 'provider_unavailable', status, message: scrubSecrets(message) }
  }

  // A malformed-request error (HTTP 400) means the key was accepted but the
  // call was wrong, which is not an auth problem: report it as an outage so
  // the user retries rather than re-pasting a good key.
  if (status === 400) {
    return { state: 'provider_unavailable', status, message: scrubSecrets(message) }
  }

  return { state: 'connection_error', status, message: scrubSecrets(message) }
}