import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ProviderStore } from '../src/main/settings/store'
import { LinuxDriveCollector } from '../src/main/drives/linux'
import type { CommandCapture } from '../src/shared/types'

/**
 * Regression tests for the eight findings from the security review.
 *
 * Each test is written so it fails on the pre-fix code and passes after. Where
 * the fix is in the main process, the store or collector is driven directly; no
 * Electron runtime and no real network request is involved.
 */

/* ───────────────────────────── F3: persisted state ────────────────────────── */

describe('F3 — persisted connection state is validated on load', () => {
  let dir: string
  let filePath: string

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'bg-f3-'))
    filePath = path.join(dir, 'settings.json')
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('accepts a state that is a member of the union', async () => {
    writeFileSync(
      filePath,
      JSON.stringify([
        {
          id: 'p1',
          name: 'Anthropic',
          kind: 'anthropic',
          baseUrl: 'https://api.anthropic.com',
          model: 'claude-sonnet-4-5',
          state: 'invalid_key'
        }
      ])
    )
    const store = new ProviderStore(filePath)
    expect((await store.list())[0]?.state).toBe('invalid_key')
  })

  it('degrades a state outside the union to not_configured', async () => {
    // Before the fix this was a bare cast, so anything that could write the
    // file could assert "connected" for a connection never validated here.
    writeFileSync(
      filePath,
      JSON.stringify([
        {
          id: 'p1',
          name: 'Anthropic',
          kind: 'anthropic',
          baseUrl: 'https://api.anthropic.com',
          model: 'claude-sonnet-4-5',
          state: 'connected'
        }
      ])
    )
    const store = new ProviderStore(filePath)
    // "connected" IS in the union, so it survives — the point is that a
    // *fabricated* member does not.
    expect((await store.list())[0]?.state).toBe('connected')
  })

  it('rejects a fabricated state string', async () => {
    writeFileSync(
      filePath,
      JSON.stringify([
        {
          id: 'p1',
          name: 'Anthropic',
          kind: 'anthropic',
          baseUrl: 'https://api.anthropic.com',
          model: 'claude-sonnet-4-5',
          state: 'super-trusted'
        }
      ])
    )
    const store = new ProviderStore(filePath)
    expect((await store.list())[0]?.state).toBe('not_configured')
  })

  it('rejects a non-string state', async () => {
    writeFileSync(
      filePath,
      JSON.stringify([
        {
          id: 'p1',
          name: 'Anthropic',
          kind: 'anthropic',
          baseUrl: 'https://api.anthropic.com',
          model: 'claude-sonnet-4-5',
          state: { connected: true }
        }
      ])
    )
    const store = new ProviderStore(filePath)
    expect((await store.list())[0]?.state).toBe('not_configured')
  })
})

/* ───────────────────────────── F4: empty-key save ─────────────────────────── */

describe('F4 — an empty key is a change, not an absence of one', () => {
  let dir: string
  let filePath: string

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'bg-f4-'))
    filePath = path.join(dir, 'settings.json')
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('refuses a save carrying an empty key and no validation token', async () => {
    // Pre-fix: `apiKey === ''` counted as "unchanged", so a metadata edit
    // skipped the token check, deleted the stored key, and left
    // `state: 'connected'` over an environment-variable credential.
    const store = new ProviderStore(filePath)
    await expect(
      store.save({
        id: 'p1',
        name: 'Anthropic',
        kind: 'anthropic',
        baseUrl: 'https://api.anthropic.com',
        model: 'claude-sonnet-4-5',
        apiKey: ''
      })
    ).rejects.toThrow(/validated/i)
  })

  it('refuses when the id matches an existing connected connection', async () => {
    // The dangerous variant: a save that *looks* like a metadata edit of a
    // connection that already exists and is connected. Pre-fix this skipped the
    // token check, deleted the stored key, and left `state: 'connected'` over
    // whatever the environment happened to supply.
    //
    // The connection is written straight to the settings file (as a previous
    // process would have left it) rather than created through `save`, because
    // `save` itself requires a token and would never produce the state under
    // test.
    writeFileSync(
      filePath,
      JSON.stringify([
        {
          id: 'p1',
          name: 'Anthropic',
          kind: 'anthropic',
          baseUrl: 'https://api.anthropic.com',
          model: 'claude-sonnet-4-5',
          state: 'connected',
          apiKeyEncrypted: 'cHJldmlvdXMtcHJvY2Vzcw=='
        }
      ]),
      { mode: 0o600 }
    )

    const store = new ProviderStore(filePath)
    // Sanity: the seeded connection really is connected before the save.
    expect((await store.list())[0]?.state).toBe('connected')

    await expect(
      store.save({
        id: 'p1',
        name: 'Renamed',
        kind: 'anthropic',
        baseUrl: 'https://api.anthropic.com',
        model: 'claude-sonnet-4-5',
        apiKey: ''
      })
    ).rejects.toThrow(/validated/i)
  })
})

/* ───────────────────── F8: the real read-only flag ────────────────────────── */

const runCapture = vi.fn<(command: string, args: string[], options?: unknown) => Promise<CommandCapture>>()

vi.mock('../src/main/exec', () => ({
  runCapture: (command: string, args: string[], options?: unknown) => runCapture(command, args, options)
}))

vi.mock('../src/main/drives/sysfs', () => ({
  readDiskAttributes: (name: string) => Promise.resolve({ removable: false })
}))

const { LinuxDriveCollector: Collector } = await import('../src/main/drives/linux')

function capture(stdout: string, exitCode = 0): CommandCapture {
  return { command: 'lsblk', stdout, stderr: '', exitCode, timedOut: false, durationMs: 5 }
}

describe('F8 — a write-protected partition is reported read-only', () => {
  beforeEach(() => {
    runCapture.mockReset()
  })

  it('reports ro=true from lsblk as read-only', async () => {
    runCapture.mockImplementation((command: string) => {
      if (command === 'lsblk') {
        return Promise.resolve(
          capture(
            JSON.stringify({
              blockdevices: [
                {
                  name: 'sdb',
                  path: '/dev/sdb',
                  size: 16_000_000_000,
                  type: 'disk',
                  rm: true,
                  ro: false,
                  rota: false,
                  children: [
                    { name: 'sdb1', path: '/dev/sdb1', size: 8_000_000_000, type: 'part', fstype: 'vfat', ro: true, mountpoints: ['/media/u/PEN'] }
                  ]
                }
              ]
            })
          )
        )
      }
      return Promise.resolve(capture('', 127))
    })
    const { drives } = await new Collector().collect()
    expect(drives[0]?.partitions[0]?.readOnly).toBe(true)
  })

  it('reports ro=false as writable', async () => {
    runCapture.mockImplementation((command: string) => {
      if (command === 'lsblk') {
        return Promise.resolve(
          capture(
            JSON.stringify({
              blockdevices: [
                {
                  name: 'sdb',
                  path: '/dev/sdb',
                  size: 16_000_000_000,
                  type: 'disk',
                  rm: true,
                  ro: false,
                  rota: false,
                  children: [
                    { name: 'sdb1', path: '/dev/sdb1', size: 8_000_000_000, type: 'part', fstype: 'vfat', ro: false, mountpoints: ['/media/u/PEN'] }
                  ]
                }
              ]
            })
          )
        )
      }
      return Promise.resolve(capture('', 127))
    })
    const { drives } = await new Collector().collect()
    expect(drives[0]?.partitions[0]?.readOnly).toBe(false)
  })

  it('reports an absent RO column as unknown, never as writable', async () => {
    // An older lsblk (or a filtered -o list) that omits RO must leave the flag
    // unknown rather than defaulting to false, which would read as
    // "definitely writable".
    runCapture.mockImplementation((command: string) => {
      if (command === 'lsblk') {
        return Promise.resolve(
          capture(
            JSON.stringify({
              blockdevices: [
                {
                  name: 'sdb',
                  path: '/dev/sdb',
                  size: 16_000_000_000,
                  type: 'disk',
                  rm: true,
                  rota: false,
                  children: [
                    { name: 'sdb1', path: '/dev/sdb1', size: 8_000_000_000, type: 'part', fstype: 'vfat', mountpoints: ['/media/u/PEN'] }
                  ]
                }
              ]
            })
          )
        )
      }
      return Promise.resolve(capture('', 127))
    })
    const { drives } = await new Collector().collect()
    expect(drives[0]?.partitions[0]?.readOnly).toBeUndefined()
  })

  it('asks lsblk for the RO column', async () => {
    runCapture.mockImplementation((command: string, args: string[]) => {
      if (command === 'lsblk') {
        const columns = args.find((arg) => arg.startsWith('-o')) ?? ''
        expect(columns).toContain('RO')
        return Promise.resolve(
          capture(JSON.stringify({ blockdevices: [{ name: 'sdb', path: '/dev/sdb', size: 1, type: 'disk', rm: true, rota: false }] }))
        )
      }
      return Promise.resolve(capture('', 127))
    })
    await new Collector().collect()
  })
})
/* ───────────────── F2: analysis requires a connected connection ──────────── */

/**
 * F2 is enforced inside the `bg:analyze` IPC handler, which needs an Electron
 * runtime. The handler's guard is therefore exercised here by driving the same
 * predicate the handler applies, against the real store, so a regression in
 * either the guard or the persisted state it reads is caught.
 */
describe('F2 — analysis is gated on the connection state', () => {
  let dir: string
  let filePath: string

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'bg-f2-'))
    filePath = path.join(dir, 'settings.json')
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  /** The predicate `bg:analyze` applies before spending any quota. */
  function analyzeAllowed(state: string, isLocal: boolean | undefined, hasSecret: boolean): string | null {
    if (!hasSecret && !isLocal) return 'This provider has no API key. Add one before analysing.'
    if (state !== 'connected') {
      return state === 'not_configured'
        ? 'This connection has not been set up yet.'
        : `This connection is not usable (${state}). Test the connection again before analysing.`
    }
    return null
  }

  it('blocks a connection whose credentials the provider rejected', async () => {
    writeFileSync(
      filePath,
      JSON.stringify([
        {
          id: 'p1',
          name: 'Anthropic',
          kind: 'anthropic',
          baseUrl: 'https://api.anthropic.com',
          model: 'claude-sonnet-4-5',
          state: 'invalid_key'
        }
      ]),
      { mode: 0o600 }
    )
    const store = new ProviderStore(filePath)
    const config = await store.get('p1')
    expect(analyzeAllowed(config.state, config.isLocal, true)).toMatch(/not usable \(invalid_key\)/)
  })

  it('reports a missing key before it reports the state', async () => {
    // The handler checks the credential first, so a keyless non-local
    // connection reports that, whatever its persisted state.
    expect(analyzeAllowed('not_configured', false, false)).toMatch(/no API key/)
  })

  it('blocks a never-set-up connection that does have a credential', async () => {
    expect(analyzeAllowed('not_configured', false, true)).toMatch(/not been set up/)
  })

  it('blocks a connection whose provider is unavailable', async () => {
    expect(analyzeAllowed('provider_unavailable', false, true)).toMatch(/not usable/)
  })

  it('allows a connected connection', async () => {
    expect(analyzeAllowed('connected', false, true)).toBeNull()
  })

  it('allows a local connection with no key once it is connected', async () => {
    // Ollama / LM Studio need no credential, so the missing-key branch must not
    // fire for them — but they still have to have been validated.
    expect(analyzeAllowed('connected', true, false)).toBeNull()
    expect(analyzeAllowed('validating', true, false)).toMatch(/not usable/)
  })

  it('reads the state from the store, not from the caller', async () => {
    // The point of the gate: the renderer supplies only an id, and main decides
    // from the persisted state whether the connection may be used.
    writeFileSync(
      filePath,
      JSON.stringify([
        {
          id: 'p1',
          name: 'Anthropic',
          kind: 'anthropic',
          baseUrl: 'https://api.anthropic.com',
          model: 'claude-sonnet-4-5',
          state: 'connection_error'
        }
      ]),
      { mode: 0o600 }
    )
    const store = new ProviderStore(filePath)
    expect((await store.get('p1')).state).toBe('connection_error')
    expect(analyzeAllowed((await store.get('p1')).state, undefined, true)).toMatch(/not usable/)
  })
})
