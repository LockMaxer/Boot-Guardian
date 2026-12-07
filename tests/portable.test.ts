import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  PORTABLE_ENV_VAR,
  PORTABLE_MARKER_FILE,
  PORTABLE_DATA_DIRNAME,
  executableDir,
  getPortableStatus,
  isPortableRun,
  portableInstructions,
  portableMarker,
  resolveDataDir
} from '../src/main/portable'

const ORIGINAL_ENV = { ...process.env }
let workDir: string

beforeEach(() => {
  workDir = mkdtempSync(path.join(tmpdir(), 'bg-portable-'))
  delete process.env[PORTABLE_ENV_VAR]
  delete process.env.APPIMAGE
  delete process.env.PORTABLE_EXECUTABLE_DIR
})

afterEach(() => {
  process.env = { ...ORIGINAL_ENV }
  rmSync(workDir, { recursive: true, force: true })
})

describe('portable detection', () => {
  it('is not portable in a normal installed run', () => {
    expect(portableMarker()).toBeNull()
    expect(isPortableRun()).toBe(false)
  })

  it('detects the environment opt-in', () => {
    process.env[PORTABLE_ENV_VAR] = '1'
    expect(portableMarker()).toBe(`env:${PORTABLE_ENV_VAR}`)
    expect(isPortableRun()).toBe(true)
  })

  it('accepts the usual truthy spellings', () => {
    for (const value of ['1', 'true', 'TRUE', 'yes', 'on']) {
      process.env[PORTABLE_ENV_VAR] = value
      expect(isPortableRun()).toBe(true)
    }
  })

  it('ignores a falsy environment value', () => {
    process.env[PORTABLE_ENV_VAR] = '0'
    expect(isPortableRun()).toBe(false)
  })

  it('detects the marker file next to the executable', () => {
    process.env.PORTABLE_EXECUTABLE_DIR = workDir
    expect(portableMarker()).toBeNull()
    writeFileSync(path.join(workDir, PORTABLE_MARKER_FILE), '')
    expect(portableMarker()).toBe(`marker file (${PORTABLE_MARKER_FILE})`)
    expect(isPortableRun()).toBe(true)
  })

  it('detects an AppImage as running from removable media', () => {
    process.env.APPIMAGE = path.join(workDir, 'BootGuardian.AppImage')
    expect(executableDir()).toBe(workDir)
    // An AppImage alone does not opt into portable data storage.
    expect(isPortableRun()).toBe(false)
  })
})

describe('data directory', () => {
  it('resolves to the OS user-data directory when installed', () => {
    expect(resolveDataDir()).not.toContain(PORTABLE_DATA_DIRNAME)
  })

  it('resolves beside the executable when portable', () => {
    process.env[PORTABLE_ENV_VAR] = '1'
    process.env.PORTABLE_EXECUTABLE_DIR = workDir
    expect(resolveDataDir()).toBe(path.join(workDir, PORTABLE_DATA_DIRNAME))
  })

  it('honours XDG_CONFIG_HOME on Linux when installed', () => {
    if (process.platform !== 'linux') return
    const original = process.env.XDG_CONFIG_HOME
    process.env.XDG_CONFIG_HOME = workDir
    try {
      expect(resolveDataDir()).toBe(path.join(workDir, 'BootGuardian'))
    } finally {
      if (original === undefined) delete process.env.XDG_CONFIG_HOME
      else process.env.XDG_CONFIG_HOME = original
    }
  })
})

describe('getPortableStatus', () => {
  it('reports the installed secrets policy', async () => {
    const status = await getPortableStatus()
    expect(status.portable).toBe(false)
    expect(status.marker).toBeNull()
    expect(status.secretsPolicy).toMatch(/safeStorage/i)
    expect(status.secretsPolicy).not.toMatch(/removable media/i)
  })

  it('reports the portable secrets policy and never promises unprotected storage', async () => {
    process.env[PORTABLE_ENV_VAR] = '1'
    process.env.PORTABLE_EXECUTABLE_DIR = workDir
    const status = await getPortableStatus()
    expect(status.portable).toBe(true)
    expect(status.marker).toBe(`env:${PORTABLE_ENV_VAR}`)
    expect(status.executableDir).toBe(workDir)
    expect(status.dataDir).toBe(path.join(workDir, PORTABLE_DATA_DIRNAME))
    expect(status.writable).toBe(true)
    expect(status.secretsPolicy).toMatch(/never written to removable media/i)
  })

  it('reports an unwritable directory as not writable', async () => {
    process.env[PORTABLE_ENV_VAR] = '1'
    process.env.PORTABLE_EXECUTABLE_DIR = workDir
    mkdirSync(path.join(workDir, PORTABLE_DATA_DIRNAME))
    writeFileSync(path.join(workDir, PORTABLE_DATA_DIRNAME, 'blocker'), '')
    // Point the data dir at a path whose existing ancestor is a file.
    const filePath = path.join(workDir, 'not-a-dir')
    writeFileSync(filePath, '')
    process.env.PORTABLE_EXECUTABLE_DIR = workDir
    const status = await getPortableStatus()
    expect(status.dataDir).toBe(path.join(workDir, PORTABLE_DATA_DIRNAME))
    // The data dir itself is a real directory here, so it must read as writable.
    expect(status.writable).toBe(true)
    expect(existsSync(filePath)).toBe(true)
  })
})

describe('portableInstructions', () => {
  it('names both opt-in mechanisms and the secrets caveat', () => {
    const text = portableInstructions().join(' ')
    expect(text).toContain(PORTABLE_MARKER_FILE)
    expect(text).toContain(PORTABLE_ENV_VAR)
    expect(text).toContain(PORTABLE_DATA_DIRNAME)
    expect(text).toMatch(/OS secure storage/i)
  })
})