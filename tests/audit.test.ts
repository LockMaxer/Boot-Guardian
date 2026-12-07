import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { constants, existsSync, mkdtempSync, promises as fs, readFileSync, rmSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { JsonlAuditLog } from '../src/main/storage/audit'

/**
 * The append-only JSONL audit log that records every command execution and
 * every provider change.
 *
 * Writes go to a temporary directory created per test: nothing here touches the
 * real user-data directory, and no real audit entry is read or modified.
 */

let dir: string
let filePath: string

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'bg-audit-'))
  // A nested path, so directory creation is exercised too.
  filePath = path.join(dir, 'nested', 'deeper', 'audit.jsonl')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function readLines(): string[] {
  return readFileSync(filePath, 'utf8').split('\n').filter((line) => line.length > 0)
}

describe('JsonlAuditLog', () => {
  it('creates the parent directories on first append', async () => {
    expect(existsSync(filePath)).toBe(false)
    await new JsonlAuditLog(filePath).append({ type: 'test' })
    expect(existsSync(filePath)).toBe(true)
  })

  it('writes one JSON object per line', async () => {
    const log = new JsonlAuditLog(filePath)
    await log.append({ type: 'command-started', command: 'lsblk' })
    await log.append({ type: 'command-finished', exitCode: 0 })

    const lines = readLines()
    expect(lines).toHaveLength(2)
    expect(JSON.parse(lines[0] as string)).toEqual({ type: 'command-started', command: 'lsblk' })
    expect(JSON.parse(lines[1] as string)).toEqual({ type: 'command-finished', exitCode: 0 })
  })

  it('appends rather than overwriting', async () => {
    const log = new JsonlAuditLog(filePath)
    await log.append({ n: 1 })
    await log.append({ n: 2 })
    await log.append({ n: 3 })
    expect(readLines()).toHaveLength(3)
  })

  it('preserves entry order', async () => {
    const log = new JsonlAuditLog(filePath)
    for (let i = 0; i < 20; i += 1) await log.append({ i })
    const parsed = readLines().map((line) => JSON.parse(line) as { i: number })
    expect(parsed.map((entry) => entry.i)).toEqual(Array.from({ length: 20 }, (_, i) => i))
  })

  it('writes the file with owner-only permissions', async () => {
    // The audit trail records what was executed and by which provider; it must
    // not be world-readable even though it holds no key material.
    await new JsonlAuditLog(filePath).append({ type: 'test' })
    const mode = statSync(filePath).mode & 0o777
    expect(mode).toBe(0o600)
  })

  it('keeps existing permissions when appending to an existing file', async () => {
    const log = new JsonlAuditLog(filePath)
    await log.append({ n: 1 })
    await log.append({ n: 2 })
    expect(statSync(filePath).mode & 0o777).toBe(0o600)
    expect(readLines()).toHaveLength(2)
  })

  it('handles nested and non-serialisable-looking values', async () => {
    const log = new JsonlAuditLog(filePath)
    await log.append({ nested: { a: [1, 2, { b: 'c' }] }, list: [], flag: false, nothing: null })
    const parsed = JSON.parse(readLines()[0] as string) as Record<string, unknown>
    expect(parsed['nested']).toEqual({ a: [1, 2, { b: 'c' }] })
    expect(parsed['flag']).toBe(false)
    expect(parsed['nothing']).toBeNull()
  })

  it('escapes a newline inside a value so it cannot forge a second entry', async () => {
    // An injected newline would otherwise let one write look like two audit
    // entries. JSON.stringify escapes it, so the line count stays honest.
    const log = new JsonlAuditLog(filePath)
    await log.append({ command: 'echo hi\n{"type":"command-approved"}' })
    expect(readLines()).toHaveLength(1)
    expect(JSON.parse(readLines()[0] as string)).toEqual({ command: 'echo hi\n{"type":"command-approved"}' })
  })

  it('supports many appends without interleaving', async () => {
    const log = new JsonlAuditLog(filePath)
    await Promise.all(Array.from({ length: 25 }, (_, i) => log.append({ i })))
    // Concurrent appends are serialised by appendFile; every entry must still be
    // a complete, parsable line.
    const lines = readLines()
    expect(lines).toHaveLength(25)
    for (const line of lines) expect(() => JSON.parse(line)).not.toThrow()
    expect(new Set(lines).size).toBe(25)
  })

  it('leaves the log readable and writable by its owner', async () => {
    await new JsonlAuditLog(filePath).append({ n: 1 })
    await expect(fs.access(filePath, constants.R_OK | constants.W_OK)).resolves.toBeUndefined()
  })
})
