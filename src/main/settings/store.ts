import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { safeStorage } from 'electron'
import type { ProviderConfig, ProviderConfigInput, PublicProviderConfig } from '../../shared/types'

const ENV_BY_PROVIDER: Record<string, string[]> = {
  anthropic: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'],
  openai: ['OPENAI_API_KEY'],
  gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  mistral: ['MISTRAL_API_KEY'],
  groq: ['GROQ_API_KEY'],
  deepseek: ['DEEPSEEK_API_KEY'],
  xai: ['XAI_API_KEY']
}

export const DEFAULT_PROVIDERS: ProviderConfig[] = [
  { id: 'anthropic', name: 'Anthropic Claude', kind: 'anthropic', model: 'claude-opus-5-5' },
  { id: 'openai', name: 'OpenAI', kind: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.2' },
  { id: 'gemini', name: 'Google Gemini', kind: 'gemini', model: 'gemini-3-pro-preview' },
  { id: 'mistral', name: 'Mistral', kind: 'openai-compatible', baseUrl: 'https://api.mistral.ai/v1', model: 'mistral-large-latest' },
  { id: 'groq', name: 'Groq', kind: 'openai-compatible', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b' },
  { id: 'deepseek', name: 'DeepSeek', kind: 'openai-compatible', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { id: 'xai', name: 'xAI Grok', kind: 'openai-compatible', baseUrl: 'https://api.x.ai/v1', model: 'grok-4' },
  { id: 'ollama', name: 'Ollama (local)', kind: 'openai-compatible', baseUrl: 'http://localhost:11434/v1', model: 'qwen3:8b', isLocal: true },
  { id: 'lmstudio', name: 'LM Studio (local)', kind: 'openai-compatible', baseUrl: 'http://localhost:1234/v1', model: 'local-model', isLocal: true }
]

function toPublic(config: ProviderConfig, hasApiKey: boolean): PublicProviderConfig {
  return {
    id: config.id,
    name: config.name,
    kind: config.kind,
    baseUrl: config.baseUrl,
    model: config.model,
    isLocal: config.isLocal,
    notes: config.notes,
    hasApiKey
  }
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
      const parsed = JSON.parse(raw) as ProviderConfig[]
      for (const config of parsed) this.configs.set(config.id, config)
    } catch {
      // Missing or invalid settings start from defaults; never overwrite unrelated files.
    }
    for (const preset of DEFAULT_PROVIDERS) {
      if (!this.configs.has(preset.id)) this.configs.set(preset.id, preset)
    }
  }

  private async persist(): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true })
    await fs.writeFile(this.filePath, JSON.stringify([...this.configs.values()], null, 2), { mode: 0o600 })
  }

  async list(): Promise<PublicProviderConfig[]> {
    await this.load()
    return Promise.all([...this.configs.values()].map(async (config) => toPublic(config, Boolean(await this.getSecret(config.id)))))
  }

  async get(id: string): Promise<ProviderConfig> {
    await this.load()
    const config = this.configs.get(id)
    if (!config) throw new Error(`Unknown provider: ${id}`)
    return config
  }

  async save(input: ProviderConfigInput): Promise<PublicProviderConfig> {
    await this.load()
    const id = input.id ?? randomUUID()
    const previous = this.configs.get(id)
    const config: ProviderConfig = {
      id,
      name: input.name,
      kind: input.kind,
      baseUrl: input.baseUrl || undefined,
      model: input.model,
      isLocal: input.isLocal,
      notes: input.notes,
      apiKeyEncrypted: previous?.apiKeyEncrypted
    }

    if (input.apiKey !== undefined) {
      if (!input.apiKey) {
        delete config.apiKeyEncrypted
        this.volatileSecrets.delete(id)
      } else if (safeStorage.isEncryptionAvailable()) {
        config.apiKeyEncrypted = safeStorage.encryptString(input.apiKey).toString('base64')
        this.volatileSecrets.delete(id)
      } else {
        delete config.apiKeyEncrypted
        this.volatileSecrets.set(id, input.apiKey)
        config.notes = [input.notes, 'OS secure storage is unavailable; the key is kept in memory only and must be re-entered after restart.']
          .filter(Boolean)
          .join(' ')
      }
    }

    this.configs.set(id, config)
    await this.persist()
    return toPublic(config, Boolean(await this.getSecret(id)))
  }

  async delete(id: string): Promise<boolean> {
    await this.load()
    this.volatileSecrets.delete(id)
    const deleted = this.configs.delete(id)
    await this.persist()
    return deleted
  }

  async getSecret(id: string): Promise<string> {
    await this.load()
    const config = this.configs.get(id)
    if (!config) return ''
    const volatile = this.volatileSecrets.get(id)
    if (volatile) return volatile
    if (config.apiKeyEncrypted) {
      if (!safeStorage.isEncryptionAvailable()) return ''
      try {
        return safeStorage.decryptString(Buffer.from(config.apiKeyEncrypted, 'base64'))
      } catch {
        return ''
      }
    }
    for (const envName of ENV_BY_PROVIDER[id] ?? []) {
      const value = process.env[envName]
      if (value) return value
    }
    if (config.isLocal) return 'local-no-key-required'
    return ''
  }
}