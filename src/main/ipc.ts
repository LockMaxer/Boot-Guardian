import { ipcMain } from 'electron'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type {
  DiagnosticBundle,
  ProviderConfigInput,
  ProviderKeyDetection,
  ProviderModelInfo,
  ProviderSuggestion,
  PublicProviderConfig,
  AiRepairPlan,
  CommandRunResult,
  PlatformId,
  PortableStatus,
  DriveScanResult
} from '../shared/types'
import { collectDiagnostics } from './diagnostics/collectors'
import { redactBundle } from './diagnostics/redact'
import { ProviderStore } from './settings/store'
import { analyzeWithProvider, testProvider } from './providers/registry'
import { validateConnection, listModelsForConnection } from './providers/validate'
import { PROVIDER_SUGGESTIONS, detectProviderKey } from './providers/catalog'
import { runApprovedCommands } from './commands/runner'
import { parseRepairPlan } from './ai/parse'
import { JsonlAuditLog } from './storage/audit'
import { scanExternalDrives } from './drives'
import { getPortableStatus, resolveDataDir } from './portable'
import { inspectBootSecurity } from './boot/inspect'
import { buildGrubIsoConfig } from './boot/grub-config'
import * as s from './validation/ipc-schemas'

/**
 * IPC surface.
 *
 * Every handler validates its arguments with Zod before touching anything. The
 * renderer is treated as untrusted input throughout: a compromised renderer must
 * not be able to reach a provider SDK, the filesystem, or the command runner
 * with an unexpected payload.
 *
 * API keys never cross this boundary in the renderer direction: the renderer
 * may *send* a key for validation, but no handler ever returns one.
 */

let providerStore: ProviderStore | null = null
let auditLog: JsonlAuditLog | null = null

function getStore(): ProviderStore {
  if (!providerStore) {
    providerStore = new ProviderStore(path.join(resolveDataDir(), 'settings.json'))
  }
  return providerStore
}

function getAudit(): JsonlAuditLog {
  if (!auditLog) {
    auditLog = new JsonlAuditLog(path.join(resolveDataDir(), 'audit.jsonl'))
  }
  return auditLog
}

/** Wall-clock ceiling for a single provider round trip. */
const PROVIDER_TIMEOUT_MS = 180_000

function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS)
  timer.unref()
  return run(controller.signal).finally(() => clearTimeout(timer))
}

function fail(message: string): never {
  throw new Error(message)
}

async function auditSafe(entry: Record<string, unknown>): Promise<void> {
  try {
    await getAudit().append(entry)
  } catch {
    // An unwritable audit log must never break a user action.
  }
}

export function registerIpcHandlers(): void {
  ipcMain.handle('bg:platform', async (): Promise<PlatformId> => process.platform as PlatformId)

  // Boot inspection is read-only. The config builder returns text only; it never writes EFI, NVRAM or disks.
  ipcMain.handle('bg:inspect-boot', async () => inspectBootSecurity())
  ipcMain.handle('bg:build-grub-config', async (_event, raw: unknown) => {
    const { input, secureBootEnabled } = s.grubConfigSchema.parse(raw)
    return buildGrubIsoConfig(input, secureBootEnabled)
  })

  ipcMain.handle('bg:portable-status', async (): Promise<PortableStatus> => getPortableStatus())

  ipcMain.handle('bg:collect-diagnostics', async (): Promise<DiagnosticBundle> => {
    const bundle = await collectDiagnostics()
    return redactBundle(bundle)
  })

  /* ────────────────────────────── AI providers ────────────────────────────── */

  ipcMain.handle('bg:list-suggestions', async (): Promise<ProviderSuggestion[]> => PROVIDER_SUGGESTIONS)

  ipcMain.handle('bg:detect-key', async (_event, raw: unknown): Promise<ProviderKeyDetection> => {
    const { apiKey } = s.detectKeySchema.parse(raw)
    // Pure prefix matching. Nothing is sent anywhere by this call.
    return detectProviderKey(apiKey)
  })

  ipcMain.handle('bg:validate-provider', async (_event, raw: unknown) => {
    const input = s.providerValidationInputSchema.parse(raw)
    // Validates against exactly one provider: the one the user chose.
    return validateConnection(input)
  })

  ipcMain.handle('bg:list-models', async (_event, raw: unknown): Promise<ProviderModelInfo[]> => {
    const input = s.providerValidationInputSchema.parse(raw)
    return listModelsForConnection(input)
  })

  ipcMain.handle('bg:list-providers', async (): Promise<PublicProviderConfig[]> => getStore().list())

  ipcMain.handle('bg:save-provider', async (_event, raw: unknown): Promise<PublicProviderConfig> => {
    const input = s.providerConfigInputSchema.parse(raw)
    const saved = await getStore().save(input as ProviderConfigInput)
    await auditSafe({
      type: 'provider-saved',
      timestamp: new Date().toISOString(),
      providerId: saved.id,
      providerName: saved.name,
      kind: saved.kind,
      model: saved.model,
      state: saved.state,
      isLocal: saved.isLocal ?? false,
      hasApiKey: saved.hasApiKey
    })
    return saved
  })

  ipcMain.handle('bg:delete-provider', async (_event, raw: unknown): Promise<boolean> => {
    const { id } = s.providerIdSchema.parse(raw)
    const deleted = await getStore().delete(id)
    if (deleted) {
      await auditSafe({ type: 'provider-deleted', timestamp: new Date().toISOString(), providerId: id })
    }
    return deleted
  })

  ipcMain.handle('bg:test-provider', async (_event, raw: unknown) => {
    const { id } = s.providerIdSchema.parse(raw)
    const store = getStore()
    const config = await store.get(id)
    const secret = await store.getSecret(id)
    const result = await withTimeout((signal) => testProvider(config, secret, { signal }))
    await store.recordTestResult(id, result)
    return result
  })

  ipcMain.handle('bg:analyze', async (_event, raw: unknown): Promise<AiRepairPlan> => {
    const { providerId, bundle } = s.analyzeSchema.parse(raw)
    const config = await getStore().get(providerId)
    const secret = await getStore().getSecret(providerId)
    if (!secret && !config.isLocal) fail('This provider has no API key. Add one before analysing.')
    // Only a connection whose credentials the provider actually accepted may be
    // used to spend quota. The renderer checks this too, but it is untrusted
    // input, so main enforces it independently: analysing with a connection
    // whose persisted state is `invalid_key` would send a credential the
    // provider already rejected, to an endpoint that already refused it.
    //
    // `bg:test-provider` deliberately has no such gate — re-testing is the
    // recovery path for exactly those connections, and the state it persists is
    // derived from the live probe rather than from anything the renderer says.
    if (config.state !== 'connected') {
      fail(
        config.state === 'not_configured'
          ? 'This connection has not been set up yet.'
          : `This connection is not usable (${config.state}). Test the connection again before analysing.`
      )
    }
    // Re-run the redactor here rather than trusting the bundle's `redacted`
    // flag: the bundle crossed an untrusted boundary, so a compromised renderer
    // could assert `redacted: true` over unredacted data and have the user's
    // home path, username, hostname or a key sent to the provider verbatim.
    // Redacting again is idempotent for an already-redacted bundle.
    const safeBundle = redactBundle(bundle as unknown as DiagnosticBundle)
    return withTimeout((signal) => analyzeWithProvider(config, secret, safeBundle, { signal }))
  })

  /* ───────────────── approved command execution (approval-gated) ─────────── */

  ipcMain.handle('bg:run-commands', async (_event, raw: unknown): Promise<CommandRunResult[]> => {
    const { plan, approvedCommandIds, allowCritical } = s.runCommandsSchema.parse(raw)
    const platform = process.platform as PlatformId
    // The plan is re-parsed here even though the renderer already validated it:
    // the blocklist and per-command approval must run on data the main process
    // itself trusts, not on an object handed over the IPC boundary.
    const trustedPlan = parseRepairPlan(JSON.stringify(plan))
    return runApprovedCommands(trustedPlan, '', approvedCommandIds, allowCritical, platform, getAudit())
  })

  ipcMain.handle('bg:audit-list', async (_event, raw: unknown): Promise<Record<string, unknown>[]> => {
    const { limit } = s.auditLimitSchema.parse(raw ?? {})
    const file = path.join(resolveDataDir(), 'audit.jsonl')
    try {
      const content = await fs.readFile(file, 'utf8')
      const lines = content.trim().split('\n').filter(Boolean).slice(-(limit ?? 500))
      return lines.map((line) => JSON.parse(line) as Record<string, unknown>)
    } catch {
      return []
    }
  })

  /* ───────────────────── USB & external storage devices ──────────────────── */

  ipcMain.handle('bg:scan-drives', async (): Promise<DriveScanResult> => {
    // Strictly read-only: see `drives/types.ts` for the command allowlist.
    return scanExternalDrives(process.platform as PlatformId)
  })

  /* ───────────────────────────── diagnostics ─────────────────────────────── */

  ipcMain.handle('bg:data-dir', async (): Promise<string> => resolveDataDir())
}
