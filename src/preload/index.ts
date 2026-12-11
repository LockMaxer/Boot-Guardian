import { ipcRenderer, contextBridge } from 'electron'
import type { BootSecurityStatus, GrubConfigResult, GrubIsoInput } from '../shared/boot'
import type {
  DiagnosticBundle,
  ProviderConfigInput,
  ProviderKeyDetection,
  ProviderModelInfo,
  ProviderValidationInput,
  ProviderValidationResult,
  PublicProviderConfig,
  AiRepairPlan,
  CommandRunResult,
  PlatformId,
  PortableStatus,
  DriveScanResult,
  ProviderTestOutcome,
  ProviderSuggestion
} from '../shared/types'

/**
 * Preload bridge.
 *
 * The API surface is an explicit, frozen allowlist. Nothing else from
 * `ipcRenderer` is exposed, so the renderer cannot invoke arbitrary channels or
 * read arbitrary responses.
 *
 * No API key is ever returned to the renderer: `saveProvider` accepts one and
 * `listProviders` reports only `hasApiKey`. Keys live in the main process.
 */

const CHANNELS = {
  platform: 'bg:platform',
  inspectBoot: 'bg:inspect-boot',
  buildGrubConfig: 'bg:build-grub-config',
  portableStatus: 'bg:portable-status',
  collectDiagnostics: 'bg:collect-diagnostics',
  listSuggestions: 'bg:list-suggestions',
  detectKey: 'bg:detect-key',
  validateProvider: 'bg:validate-provider',
  listModels: 'bg:list-models',
  listProviders: 'bg:list-providers',
  saveProvider: 'bg:save-provider',
  deleteProvider: 'bg:delete-provider',
  testProvider: 'bg:test-provider',
  analyze: 'bg:analyze',
  runCommands: 'bg:run-commands',
  auditList: 'bg:audit-list',
  scanDrives: 'bg:scan-drives',
  dataDir: 'bg:data-dir'
} as const

function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(channel, ...args) as Promise<T>
}

const api = {
  getPlatform: (): Promise<PlatformId> => invoke<PlatformId>(CHANNELS.platform),
  inspectBoot: (): Promise<BootSecurityStatus> => invoke<BootSecurityStatus>(CHANNELS.inspectBoot),
  buildGrubConfig: (input: GrubIsoInput, secureBootEnabled: boolean): Promise<GrubConfigResult> =>
    invoke<GrubConfigResult>(CHANNELS.buildGrubConfig, { input, secureBootEnabled }),
  getPortableStatus: (): Promise<PortableStatus> => invoke<PortableStatus>(CHANNELS.portableStatus),
  getDataDir: (): Promise<string> => invoke<string>(CHANNELS.dataDir),

  collectDiagnostics: (): Promise<DiagnosticBundle> => invoke<DiagnosticBundle>(CHANNELS.collectDiagnostics),

  listSuggestions: (): Promise<ProviderSuggestion[]> => invoke<ProviderSuggestion[]>(CHANNELS.listSuggestions),
  detectKey: (apiKey: string): Promise<ProviderKeyDetection> =>
    invoke<ProviderKeyDetection>(CHANNELS.detectKey, { apiKey }),
  validateProvider: (input: ProviderValidationInput): Promise<ProviderValidationResult> =>
    invoke<ProviderValidationResult>(CHANNELS.validateProvider, input),
  listModels: (input: ProviderValidationInput): Promise<ProviderModelInfo[]> =>
    invoke<ProviderModelInfo[]>(CHANNELS.listModels, input),

  listProviders: (): Promise<PublicProviderConfig[]> => invoke<PublicProviderConfig[]>(CHANNELS.listProviders),
  saveProvider: (input: ProviderConfigInput): Promise<PublicProviderConfig> =>
    invoke<PublicProviderConfig>(CHANNELS.saveProvider, input),
  deleteProvider: (id: string): Promise<boolean> => invoke<boolean>(CHANNELS.deleteProvider, { id }),
  testProvider: (id: string): Promise<ProviderTestOutcome> => invoke<ProviderTestOutcome>(CHANNELS.testProvider, { id }),

  analyze: (providerId: string, bundle: DiagnosticBundle): Promise<AiRepairPlan> =>
    invoke<AiRepairPlan>(CHANNELS.analyze, { providerId, bundle }),
  runCommands: (
    plan: AiRepairPlan,
    approvedCommandIds: string[],
    allowCritical: boolean
  ): Promise<CommandRunResult[]> =>
    invoke<CommandRunResult[]>(CHANNELS.runCommands, { plan, approvedCommandIds, allowCritical }),
  getAuditLog: (limit?: number): Promise<Record<string, unknown>[]> =>
    invoke<Record<string, unknown>[]>(CHANNELS.auditList, { limit }),

  scanDrives: (): Promise<DriveScanResult> => invoke<DriveScanResult>(CHANNELS.scanDrives)
}

if (typeof contextBridge?.exposeInMainWorld === 'function') {
  contextBridge.exposeInMainWorld('bootguardian', Object.freeze(api))
}