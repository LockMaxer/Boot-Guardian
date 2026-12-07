import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { safeStorage } from 'electron'
import type {
  ProviderConfig,
  ProviderConfigInput,
  ProviderConnectionState,
  ProviderModelInfo,
  PublicProviderConfig
} from '../../shared/types'
import { verifyValidationToken } from '../providers/validation-token'

/**
 * Provider settings store.
 *
 * Two rules define this module:
 *
 *  1. **Nothing is pre-configured.** The old version seeded a list of providers
 *     that looked available without any key. They were suggestions, not
 *     connections, and presenting them as connections was the bug. The store now
 *     starts empty; a provider appears only after the user pastes a key and the
 *     main process validates it against the live service.
 *
 *  2. **A connection cannot be saved without a successful validation.**
 *     `save()` requires the validation token that `validateConnection` issues
 *     only after the real service accepts the key, and that token is bound to
 *     the exact (kind, baseUrl, model, key) tuple.
 *
 * Keys are encrypted with Electron `safeStorage` (OS keychain / DPAPI /
 * libsecret). Where OS secure storage is unavailable the key is held in memory
 * for this session only and is never written to disk — see `portable.ts` for why
 * that matters on a pendrive.
 */

/** Environment variables consulted as a fallback secret for a stored connection. */
export const ENV_BY_PROVIDER: Record<string, string[]> = {
  anthropic: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'],
  openai: ['OPENAI_API_KEY'],
  gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  mistral: ['MISTRAL_API_KEY'],
  groq: ['GROQ_API_KEY'],
  deepseek: ['DEEPSEEK_API_KEY'],
  xai: ['XAI_API_KEY']
}

function encryptionAvailable(): boolean {
  try {
    return typeof safeStorage?.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()
  } catch {
    return false
  }
}

function encrypt(value: string): string | undefined {
  if (!encryptionAvailable()) return undefined
  try {
    return safeStorage.encryptString(value).toString('base64')
  } catch {
    return undefined
  }
}

function decrypt(encoded: string): string {
  if (!encryptionAvailable()) return ''
  try {
    return safeStorage.decryptString(Buffer.from(encoded, 'base64'))
  } catch {
    return ''
  }
}

const INSECURE_STORAGE_NOTE =
  'OS secure storage is unavailable; the key is kept in memory only and must be re-entered after restart.'

function toPublic(config: ProviderConfig, hasApiKey: boolean): PublicProviderConfig {
  return {
    id: config.id,
    name: config.name,
    kind: config.kind,
    baseUrl: config.baseUrl,
    model: config.model,
    isLocal: config.isLocal,
    notes: config.notes,
    hasApiKey,
    state: config.state,
    validatedAt: config.validatedAt,
    lastError: config.lastError,
    models: config.models ?? [],
    suggestionId: config.suggestionId
  }
}

/** Coerces a persisted record into a valid config, dropping anything malformed. */
/**
 * The persisted connection states, as a runtime set.
 *
 * `settings.json` is user-writable data, so a value read from it is untrusted
 * input even though it is typed. Membership is checked before the value is
 * trusted as a `ProviderConnectionState`.
 */
const CONNECTION_STATES: ReadonlySet<string> = new Set<ProviderConnectionState>([
  'not_configured',
  'awaiting_validation',
  'validating',
  'connected',
  'invalid_key',
  'provider_unavailable',
  'connection_error'
])

function isConnectionState(value: unknown): value is ProviderConnectionState {
  return typeof value === 'string' && CONNECTION_STATES.has(value)
}

function normalize(raw: unknown): ProviderConfig | null {
  if (typeof raw !== 'object' || raw === null) return null
  const record = raw as Record<string, unknown>
  const { id, name, kind, model } = record
  if (typeof id !== 'string' || typeof name !== 'string' || typeof model !== 'string') return null
  if (kind !== 'anthropic' && kind !== 'openai-compatible' && kind !== 'gemini' && kind !== 'custom-openai-compatible') {
    return null
  }
  // A bare cast here would let anything that can write this file (another
  // process running as the user, a restored backup, an older build) assert
  // `"state": "connected"` for a connection this process never validated. The
  // state is what gates analysis, so it is checked against the union on load
  // and anything unrecognised degrades to `not_configured`.
  const state: ProviderConnectionState = isConnectionState(record.state) ? record.state : 'not_configured'
  return {
    id,
    name,
    kind,
    baseUrl: typeof record.baseUrl === 'string' ? record.baseUrl : undefined,
    model,
    apiKeyEncrypted: typeof record.apiKeyEncrypted === 'string' ? record.apiKeyEncrypted : undefined,
    isLocal: record.isLocal === true,
    notes: typeof record.notes === 'string' ? record.notes : undefined,
    temperature: typeof record.temperature === 'number' ? record.temperature : undefined,
    maxTokens: typeof record.maxTokens === 'number' ? record.maxTokens : undefined,
    suggestionId: typeof record.suggestionId === 'string' ? record.suggestionId : undefined,
    state,
    validatedAt: typeof record.validatedAt === 'string' ? record.validatedAt : undefined,
    lastError: typeof record.lastError === 'string' ? record.lastError : undefined,
    models: Array.isArray(record.models) ? (record.models as ProviderModelInfo[]) : undefined
  }
}

export interface ProviderTestOutcome {
  ok: boolean
  state: ProviderConnectionState
  error?: string
  models?: ProviderModelInfo[]
}

export class ProviderStore {
  private configs = new Map<string, ProviderConfig>()
  private volatileSecrets = new Map<string, string>()
  private loaded = false

  constructor(private readonly filePath: string) {}

  private async load(): Promise<void> {
    if (this.loaded) return
    this.loaded = true
    try {
      const raw = await fs.readFile(this.filePath, 'utf8')
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          const config = normalize(entry)
          if (config) this.configs.set(config.id, config)
        }
      }
    } catch {
      // A missing or corrupt settings file starts empty. It is never overwritten
      // wholesale and unrelated files are left alone.
    }
  }

  private async persist(): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true })
    await fs.writeFile(this.filePath, JSON.stringify([...this.configs.values()], null, 2), { mode: 0o600 })
  }

  async list(): Promise<PublicProviderConfig[]> {
    await this.load()
    const out: PublicProviderConfig[] = []
    for (const config of this.configs.values()) {
      out.push(toPublic(config, (await this.getSecret(config.id)).length > 0))
    }
    return out
  }

  async get(id: string): Promise<ProviderConfig> {
    await this.load()
    const config = this.configs.get(id)
    if (!config) throw new Error(`Unknown provider: ${id}`)
    return config
  }

  /**
   * Persists a connection. Refuses to save unless the exact (kind, baseUrl,
   * model, key) tuple was validated against the live service in this process.
   *
   * The one exception is a metadata-only edit (name or notes) of a connection
   * that is already `connected`, where the key, kind, endpoint and model are all
   * unchanged. Nothing security-relevant changes in that case.
   */
  async save(input: ProviderConfigInput): Promise<PublicProviderConfig> {
    await this.load()
    const id = input.id ?? randomUUID()
    const previous = this.configs.get(id)

    // Whether this save leaves the stored credential exactly as it was.
    //
    // This is deliberately a question about what the *caller supplied*, never a
    // comparison of plaintexts. An earlier version required the supplied key to
    // be byte-identical to the resolved secret, which is both redundant (the
    // validation token is what proves a key was checked) and fragile: when OS
    // secure storage is unavailable the stored ciphertext cannot be decrypted in
    // this process, `getSecret` returns `''`, and an empty supplied key then
    // matched it — reopening the hole this check exists to close.
    //
    // So: `undefined` means "no key field was supplied", which is a genuine
    // metadata edit. Anything else — including `''`, which *clears* the stored
    // secret — is a change that must carry a fresh validation token.
    const keyUnchanged = input.apiKey === undefined
    const metadataOnlyEdit =
      previous !== undefined &&
      previous.state === 'connected' &&
      keyUnchanged &&
      previous.kind === input.kind &&
      (previous.baseUrl ?? '') === (input.baseUrl ?? '') &&
      previous.model === input.model

    if (!metadataOnlyEdit) {
      const check = verifyValidationToken(
        input.validationToken,
        { kind: input.kind, baseUrl: input.baseUrl, model: input.model },
        input.apiKey ?? '',
        Date.now()
      )
      if (!check.valid) {
        throw new Error(check.reason ?? 'This connection has not been validated against the provider yet.')
      }
    }

    const config: ProviderConfig = {
      id,
      name: input.name,
      kind: input.kind,
      baseUrl: input.baseUrl && input.baseUrl.length > 0 ? input.baseUrl : undefined,
      model: input.model,
      isLocal: input.isLocal,
      notes: input.notes,
      temperature: input.temperature,
      maxTokens: input.maxTokens,
      suggestionId: input.suggestionId,
      // A saved connection has, by definition, passed a real validation.
      state: 'connected',
      validatedAt: new Date().toISOString(),
      lastError: undefined,
      models: previous?.models,
      apiKeyEncrypted: previous?.apiKeyEncrypted
    }

    if (input.apiKey !== undefined && input.apiKey.length > 0) {
      const encrypted = encrypt(input.apiKey)
      if (encrypted) {
        config.apiKeyEncrypted = encrypted
        this.volatileSecrets.delete(id)
      } else {
        // No OS secure storage: keep the key in memory for this session only and
        // never write it to disk (including a portable data directory).
        delete config.apiKeyEncrypted
        this.volatileSecrets.set(id, input.apiKey)
        config.notes = [input.notes, INSECURE_STORAGE_NOTE].filter(Boolean).join(' ')
      }
    } else if (input.apiKey === '' && !previous?.isLocal) {
      // An explicit empty key clears a stored one.
      delete config.apiKeyEncrypted
      this.volatileSecrets.delete(id)
    }

    this.configs.set(id, config)
    await this.persist()
    return toPublic(config, (await this.getSecret(id)).length > 0)
  }

  async delete(id: string): Promise<boolean> {
    await this.load()
    this.volatileSecrets.delete(id)
    const deleted = this.configs.delete(id)
    if (deleted) await this.persist()
    return deleted
  }

  /**
   * Resolves the secret for a stored connection. Order: OS-encrypted value,
   * in-memory value, environment variable, then nothing. Local endpoints return
   * an empty string; the adapters substitute a placeholder credential.
   */
  async getSecret(id: string): Promise<string> {
    await this.load()
    const config = this.configs.get(id)
    if (!config) return ''
    const volatile = this.volatileSecrets.get(id)
    if (volatile) return volatile
    if (config.apiKeyEncrypted) return decrypt(config.apiKeyEncrypted)
    // Environment fallback is keyed by the suggestion the connection was built
    // from, not by the connection id (which is a generated UUID), so a
    // user-created connection still picks up ANTHROPIC_API_KEY and friends.
    const envNames = [
      ...(ENV_BY_PROVIDER[id] ?? []),
      ...(config.suggestionId ? ENV_BY_PROVIDER[config.suggestionId] ?? [] : [])
    ]
    for (const envName of envNames) {
      const value = process.env[envName]
      if (value) return value
    }
    return ''
  }

  /** Records the outcome of a live probe and persists the resulting state. */
  async recordTestResult(id: string, result: ProviderTestOutcome): Promise<void> {
    await this.load()
    const config = this.configs.get(id)
    if (!config) return
    config.state = result.ok ? 'connected' : result.state
    config.lastError = result.ok ? undefined : result.error
    if (result.ok) config.validatedAt = new Date().toISOString()
    if (result.models && result.models.length > 0) config.models = result.models
    await this.persist()
  }

  /** True when this id has a stored connection at all. */
  async has(id: string): Promise<boolean> {
    await this.load()
    return this.configs.has(id)
  }
}
