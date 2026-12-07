import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { PortableStatus } from '../shared/types'

/**
 * Portable deployment support.
 *
 * BootGuardian can run from a pendrive (AppImage, a Windows portable folder, or
 * an unpacked macOS bundle). Two things are deliberately kept apart:
 *
 *  1. **Running portably** — the executable lives on removable media.
 *  2. **Storing data portably** — settings and logs are written next to the
 *     executable instead of the OS user-data directory.
 *
 * (2) is strictly opt-in. Merely running from a pendrive never silently starts
 * writing user data onto it: the user must set `BOOTGUARDIAN_PORTABLE=1` or drop
 * a marker file next to the executable. This keeps a borrowed machine clean and
 * keeps diagnostics from leaking onto removable media.
 *
 * Secrets policy: API keys are stored only through Electron `safeStorage`
 * (OS keychain / DPAPI / libsecret). On a portable run where OS secure storage
 * is unavailable, keys are held in memory for the session only and are NEVER
 * written to the removable drive. See `settings/store.ts`.
 */

/** Marker file name looked for next to the executable. */
export const PORTABLE_MARKER_FILE = 'BootGuardian.portable'

/** Environment variable that opts into portable data storage. */
export const PORTABLE_ENV_VAR = 'BOOTGUARDIAN_PORTABLE'

/** Sub-directory (next to the executable) used for portable data. */
export const PORTABLE_DATA_DIRNAME = 'BootGuardian-Data'

const TRUTHY = new Set(['1', 'true', 'yes', 'on'])

function envFlag(name: string): boolean {
  const value = process.env[name]
  return typeof value === 'string' && TRUTHY.has(value.trim().toLowerCase())
}

/** Directory holding the running executable. Never throws. */
export function executableDir(): string {
  // `process.env.PORTABLE_EXECUTABLE_DIR` is set by some launchers; AppImage
  // exposes the file through APPIMAGE. Fall back to cwd when both are absent.
  const fromEnv = process.env.PORTABLE_EXECUTABLE_DIR
  if (fromEnv && existsSync(fromEnv)) return fromEnv
  const appImage = process.env.APPIMAGE
  if (appImage) return path.dirname(appImage)
  try {
    return path.dirname(process.execPath)
  } catch {
    return process.cwd()
  }
}

/**
 * How portable mode was detected, or null when this is a normal installed run.
 * Detection is read-only and never creates files.
 */
export function portableMarker(): string | null {
  if (envFlag(PORTABLE_ENV_VAR)) return `env:${PORTABLE_ENV_VAR}`
  if (existsSync(path.join(executableDir(), PORTABLE_MARKER_FILE))) return `marker file (${PORTABLE_MARKER_FILE})`
  return null
}

/** True when this run should read/write its data next to the executable. */
export function isPortableRun(): boolean {
  return portableMarker() !== null
}

/** Fallback user-data directory when Electron's `app` is unavailable (tests). */
function fallbackUserDataDir(): string {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'BootGuardian')
  }
  if (process.platform === 'win32') {
    return process.env.APPDATA
      ? path.join(process.env.APPDATA, 'BootGuardian')
      : path.join(os.homedir(), 'AppData', 'Roaming', 'BootGuardian')
  }
  return process.env.XDG_CONFIG_HOME
    ? path.join(process.env.XDG_CONFIG_HOME, 'BootGuardian')
    : path.join(os.homedir(), '.config', 'BootGuardian')
}

/** OS user-data directory for an installed run. */
function installedDataDir(): string {
  // Node-based tests and tooling must not load Electron's binary path helper:
  // outside Electron, requiring the package can trigger a network download.
  if (!('electron' in process.versions)) return fallbackUserDataDir()

  try {
    // Imported lazily so this module is importable outside Electron (tests).
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { app } = require('electron') as { app?: { getPath?: (name: string) => string } }
    if (app && typeof app.getPath === 'function') return app.getPath('userData')
  } catch {
    // Not running inside Electron.
  }
  return fallbackUserDataDir()
}

/**
 * Absolute path of the directory BootGuardian reads and writes its settings and
 * logs in. Portable runs resolve next to the executable; installed runs resolve
 * to the OS user-data directory. The directory is not created here.
 */
export function resolveDataDir(): string {
  if (!isPortableRun()) return installedDataDir()
  return path.join(executableDir(), PORTABLE_DATA_DIRNAME)
}

function canWrite(dir: string): boolean {
  try {
    // `existsSync` on the data dir; if it exists it must be a directory.
    if (existsSync(dir)) {
      const { statSync, accessSync, constants } = require('node:fs') as typeof import('node:fs')
      if (!statSync(dir).isDirectory()) return false
      accessSync(dir, constants.W_OK)
      return true
    }
    // Not created yet: walk up to the first existing ancestor and test it.
    let probe = dir
    while (!existsSync(probe)) {
      const parent = path.dirname(probe)
      if (parent === probe) return false
      probe = parent
    }
    const { accessSync, constants } = require('node:fs') as typeof import('node:fs')
    accessSync(probe, constants.W_OK)
    return true
  } catch {
    return false
  }
}

export const SECRETS_POLICY_PORTABLE =
  'Portable run: API keys are never written to removable media. If OS secure storage is unavailable they stay in memory for this session only and must be re-entered after restart.'

export const SECRETS_POLICY_INSTALLED =
  'API keys are encrypted with Electron safeStorage (OS keychain / DPAPI / libsecret) and never leave the main process.'

/** Full portable status for the UI. */
export async function getPortableStatus(): Promise<PortableStatus> {
  const marker = portableMarker()
  const dataDir = resolveDataDir()
  return {
    portable: marker !== null,
    marker,
    executableDir: executableDir(),
    dataDir,
    writable: canWrite(dataDir),
    secretsPolicy: marker !== null ? SECRETS_POLICY_PORTABLE : SECRETS_POLICY_INSTALLED
  }
}

/** Human-readable instructions shown in the UI for enabling portable data. */
export function portableInstructions(): string[] {
  return [
    `Create an empty file named ${PORTABLE_MARKER_FILE} next to the BootGuardian executable,`,
    `or launch with ${PORTABLE_ENV_VAR}=1 in the environment.`,
    `Settings and logs are then written to ${PORTABLE_DATA_DIRNAME}/ beside the executable.`,
    'API keys still require OS secure storage; without it they stay in memory only.'
  ]
}
