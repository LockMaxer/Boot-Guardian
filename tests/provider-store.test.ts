import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ProviderStore } from '../src/main/settings/store'
import { issueValidationToken } from '../src/main/providers/validation-token'

/** Mutable electron mock so both the secure and insecure storage paths are covered. */
const storage = vi.hoisted(() => ({ secure: false }))

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => storage.secure,
    encryptString: (value: string) => Buffer.from(`enc:${value}`, 'utf8'),
    decryptString: (buffer: Buffer) => buffer.toString('utf8').replace(/^enc:/, '')
  }
}))

const KEY = 'sk-ant-api03-store-test-key-0123456789'
const FIELDS = {
  kind: 'anthropic' as const,
  baseUrl: 'https://api.anthropic.com',
  model: 'claude-sonnet-5-5'
}

let dir: string
let filePath: string

function store(): ProviderStore {
  return new ProviderStore(filePath)
}

function tokenFor(model = FIELDS.model, key = KEY): string {
  return issueValidationToken({ kind: FIELDS.kind, baseUrl: FIELDS.baseUrl, model }, key, Date.now())
}

function input(overrides: Partial<Parameters<ProviderStore['save']>[0]> = {}): Parameters<ProviderStore['save']>[0] {
  return {
    id: 'anthropic',
    name: 'Anthropic Claude',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-5-5',
    apiKey: KEY,
    validationToken: tokenFor(),
    ...overrides
  }
}

function readSettings(): string {
  try {
    return readFileSync(filePath, 'utf8')
  } catch {
    return ''
  }
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'bg-store-'))
  filePath = path.join(dir, 'settings.json')
  storage.secure = false
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('ProviderStore — suggestions are not connections', () => {
  it('starts empty: no provider is pre-configured', async () => {
    expect(await store().list()).toEqual([])
  })

  it('creates no settings file until something is saved', () => {
    store()
    expect(readSettings()).toBe('')
  })

  it('recovers from a corrupt settings file instead of throwing', async () => {
    writeFileSync(filePath, '{ not json')
    expect(await store().list()).toEqual([])
  })

  it('drops malformed records but keeps valid ones', async () => {
    writeFileSync(
      filePath,
      JSON.stringify([
        { id: 'good', name: 'Good', kind: 'anthropic', model: 'm', state: 'connected' },
        { id: 'bad', name: 'Bad', kind: 'nonsense', model: 'm' },
        'garbage',
        null
      ])
    )
    const list = await store().list()
    expect(list).toHaveLength(1)
    expect(list[0]?.id).toBe('good')
  })
})

describe('ProviderStore.save — validation is mandatory', () => {
  it('refuses to save without a validation token', async () => {
    await expect(store().save(input({ validationToken: undefined }))).rejects.toThrow(/not been validated/i)
    expect(readSettings()).toBe('')
  })

  it('refuses to save when the model changed after validation', async () => {
    await expect(store().save(input({ model: 'claude-opus-5-5' }))).rejects.toThrow(/model changed/i)
  })

  it('refuses to save when the key changed after validation', async () => {
    const token = issueValidationToken(FIELDS, KEY, Date.now())
    await expect(
      store().save(input({ apiKey: 'sk-ant-a-different-key-9999', validationToken: token }))
    ).rejects.toThrow(/api key changed/i)
  })

  it('refuses to save when the endpoint changed after validation', async () => {
    const token = issueValidationToken(FIELDS, KEY, Date.now())
    await expect(
      store().save(input({ baseUrl: 'https://proxy.example', validationToken: token }))
    ).rejects.toThrow(/endpoint/i)
  })

  it('refuses an expired token', async () => {
    const stale = issueValidationToken(FIELDS, KEY, Date.now() - 11 * 60 * 1000)
    await expect(store().save(input({ validationToken: stale }))).rejects.toThrow(/expired/i)
  })

  it('saves a validated connection as connected', async () => {
    const saved = await store().save(input())
    expect(saved.state).toBe('connected')
    expect(saved.hasApiKey).toBe(true)
    expect(saved.validatedAt).toBeDefined()
    expect(saved.lastError).toBeUndefined()
    expect(saved.suggestionId).toBeUndefined()
  })

  it('keeps the suggestion id it was built from', async () => {
    const saved = await store().save(input({ suggestionId: 'anthropic' }))
    expect(saved.suggestionId).toBe('anthropic')
  })

  it('never returns the key to the renderer', async () => {
    const saved = await store().save(input())
    const list = await store().list()
    expect(JSON.stringify(saved)).not.toContain(KEY)
    expect(JSON.stringify(list)).not.toContain(KEY)
    expect(saved.hasApiKey).toBe(true)
  })

  it('allows a metadata-only edit without a new validation', async () => {
    // A metadata edit is one that supplies no key field at all — which is what
    // the wizard does when the user renames a connection without pasting a key
    // (`...(trimmedKey ? { apiKey } : {})`). Supplying a key, even the same one,
    // is a credential change and must carry a fresh token.
    const instance = store()
    await instance.save(input())
    const { apiKey: _omit, validationToken: _alsoOmit, ...metadata } = input()
    const renamed = await instance.save({ ...metadata, name: 'Claude (work)' })
    expect(renamed.name).toBe('Claude (work)')
    expect(renamed.state).toBe('connected')
  })

  it('refuses a save that re-supplies the same key without a token', async () => {
    // Byte-identical is still a credential change: the token is the only proof
    // the key was validated, so re-supplying it must be re-proven. (An earlier
    // version allowed this by comparing plaintexts, which also silently
    // degraded whenever OS secure storage could not decrypt the stored key.)
    const instance = store()
    await instance.save(input())
    await expect(
      instance.save({ ...input(), name: 'Claude (work)', validationToken: undefined })
    ).rejects.toThrow(/validated/i)
  })

  it('still refuses a model change without a new validation', async () => {
    const instance = store()
    await instance.save(input())
    // A token for the OLD model is not good enough for a NEW one.
    await expect(
      instance.save({ ...input(), model: 'claude-opus-5-5', validationToken: tokenFor() })
    ).rejects.toThrow(/model changed/i)
  })

  it('refuses a metadata edit that swaps in a different key', async () => {
    const instance = store()
    await instance.save(input())
    await expect(
      instance.save({ ...input(), apiKey: 'sk-ant-a-different-key-9999', validationToken: undefined })
    ).rejects.toThrow(/not been validated/i)
  })
})

describe('ProviderStore — secret handling', () => {
  it('writes no plaintext key when OS secure storage is unavailable', async () => {
    await store().save(input())
    const raw = readSettings()
    expect(raw).not.toContain(KEY)
    expect(raw).not.toContain('apiKeyEncrypted')
    expect(raw).toMatch(/kept in memory only/i)
  })

  it('keeps an unavailable-storage key usable for the session', async () => {
    const instance = store()
    await instance.save(input())
    expect(await instance.getSecret('anthropic')).toBe(KEY)
  })

  it('encrypts the key at rest when OS secure storage is available', async () => {
    storage.secure = true
    const instance = store()
    await instance.save(input())
    const raw = readSettings()
    expect(raw).not.toContain(KEY)
    expect(raw).toContain('apiKeyEncrypted')
    expect(await instance.getSecret('anthropic')).toBe(KEY)
  })

  it('survives a restart with OS secure storage available', async () => {
    storage.secure = true
    await store().save(input())
    const reloaded = new ProviderStore(filePath)
    expect(await reloaded.getSecret('anthropic')).toBe(KEY)
    expect((await reloaded.list())[0]?.state).toBe('connected')
  })

  it('falls back to the environment variable when no key is stored', async () => {
    // A connection validated with an empty key stores nothing, so the documented
    // ANTHROPIC_API_KEY fallback still supplies the credential.
    const emptyKeyToken = issueValidationToken(FIELDS, '', Date.now())
    process.env.ANTHROPIC_API_KEY = 'sk-ant-from-env-0123456789'
    try {
      storage.secure = true
      const instance = store()
      await instance.save(input({ apiKey: '', validationToken: emptyKeyToken }))
      expect(await instance.getSecret('anthropic')).toBe('sk-ant-from-env-0123456789')
    } finally {
      delete process.env.ANTHROPIC_API_KEY
    }
  })

  it('finds the environment variable through the suggestion id, not the connection id', async () => {
    // A user-created connection gets a generated UUID as its id; the env
    // fallback must still work because it is keyed by the suggestion.
    const emptyKeyToken = issueValidationToken(FIELDS, '', Date.now())
    process.env.ANTHROPIC_API_KEY = 'sk-ant-from-env-0123456789'
    try {
      const instance = store()
      const saved = await instance.save(
        input({ id: '9f1c-generated-uuid', suggestionId: 'anthropic', apiKey: '', validationToken: emptyKeyToken })
      )
      expect(saved.id).toBe('9f1c-generated-uuid')
      expect(await instance.getSecret('9f1c-generated-uuid')).toBe('sk-ant-from-env-0123456789')
    } finally {
      delete process.env.ANTHROPIC_API_KEY
    }
  })

  it('returns an empty secret for an unknown id', async () => {
    expect(await store().getSecret('nope')).toBe('')
  })
})

describe('ProviderStore — test results', () => {
  it('records a successful probe as connected with a timestamp', async () => {
    const instance = store()
    await instance.save(input())
    await instance.recordTestResult('anthropic', { ok: true, state: 'connected', models: [{ id: 'm1' }] })
    const config = await instance.list()
    expect(config[0]?.state).toBe('connected')
    expect(config[0]?.validatedAt).toBeDefined()
    expect(config[0]?.models.map((model) => model.id)).toContain('m1')
  })

  it('records an auth failure as invalid_key and keeps the reason', async () => {
    const instance = store()
    await instance.save(input())
    await instance.recordTestResult('anthropic', {
      ok: false,
      state: 'invalid_key',
      error: 'Incorrect API key provided'
    })
    const config = await instance.list()
    expect(config[0]?.state).toBe('invalid_key')
    expect(config[0]?.lastError).toBe('Incorrect API key provided')
  })

  it('records a network failure as connection_error', async () => {
    const instance = store()
    await instance.save(input())
    await instance.recordTestResult('anthropic', { ok: false, state: 'connection_error', error: 'ECONNREFUSED' })
    expect((await instance.list())[0]?.state).toBe('connection_error')
  })

  it('persists the state across instances', async () => {
    await store().save(input())
    await new ProviderStore(filePath).recordTestResult('anthropic', {
      ok: false,
      state: 'provider_unavailable',
      error: 'overloaded'
    })
    expect((await store().list())[0]?.state).toBe('provider_unavailable')
  })
})

describe('ProviderStore — deletion', () => {
  it('deletes a stored connection', async () => {
    const instance = store()
    await instance.save(input())
    expect(await instance.delete('anthropic')).toBe(true)
    expect(await instance.list()).toEqual([])
  })

  it('reports false for an unknown id', async () => {
    expect(await store().delete('missing')).toBe(false)
  })

  it('forgets the secret of a deleted connection', async () => {
    const instance = store()
    await instance.save(input())
    await instance.delete('anthropic')
    expect(await instance.getSecret('anthropic')).toBe('')
  })
})

describe('ProviderStore — local providers', () => {
  it('accepts a local connection validated with an empty key', async () => {
    const localToken = issueValidationToken(
      { kind: 'openai-compatible', baseUrl: 'http://localhost:11434/v1', model: 'qwen3:8b' },
      '',
      Date.now()
    )
    const saved = await store().save({
      name: 'Ollama',
      kind: 'openai-compatible',
      baseUrl: 'http://localhost:11434/v1',
      model: 'qwen3:8b',
      apiKey: '',
      isLocal: true,
      validationToken: localToken
    })
    expect(saved.state).toBe('connected')
    expect(saved.hasApiKey).toBe(false)
    expect(saved.isLocal).toBe(true)
  })

  it('reports no secret for a local connection', async () => {
    const localToken = issueValidationToken(
      { kind: 'openai-compatible', baseUrl: 'http://localhost:1234/v1', model: 'local-model' },
      '',
      Date.now()
    )
    const instance = store()
    await instance.save({
      id: 'lmstudio',
      name: 'LM Studio',
      kind: 'openai-compatible',
      baseUrl: 'http://localhost:1234/v1',
      model: 'local-model',
      apiKey: '',
      isLocal: true,
      validationToken: localToken
    })
    expect(await instance.getSecret('lmstudio')).toBe('')
    expect(await instance.has('lmstudio')).toBe(true)
  })
})
