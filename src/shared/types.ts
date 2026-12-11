import type { BootSecurityStatus, GrubConfigResult, GrubIsoInput } from './boot'

export type PlatformId = 'linux' | 'darwin' | 'win32'

export interface CommandCapture {
  command: string
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
  durationMs: number
}

export interface DiagnosticSection {
  name: string
  platform: PlatformId | 'all'
  readOnly: true
  captures: CommandCapture[]
  files?: Record<string, string>
  notes?: string[]
}

export interface DiagnosticBundle {
  schemaVersion: 1
  collectedAt: string
  platform: PlatformId
  arch: string
  osRelease: string
  hostname: string
  username: string
  homedir: string
  redacted: boolean
  sections: DiagnosticSection[]
  summary: {
    bootLoaderHint: string
    failedServices?: string[]
    recentErrors?: string[]
  }
}

/* ────────────────────────────── AI providers ────────────────────────────── */

export type ProviderKind = 'anthropic' | 'openai-compatible' | 'gemini' | 'custom-openai-compatible'

/**
 * Every state a configured provider connection can be in. The UI must never show
 * a provider as usable unless the state is `connected`.
 */
export type ProviderConnectionState =
  | 'not_configured'
  | 'awaiting_validation'
  | 'validating'
  | 'connected'
  | 'invalid_key'
  | 'provider_unavailable'
  | 'connection_error'

/**
 * A suggestion is a *recipe* for building a connection, never a connection.
 * Nothing in this list is usable until the user supplies a key and the main
 * process validates it against the real service.
 */
export interface ProviderSuggestion {
  id: string
  name: string
  kind: ProviderKind
  baseUrl?: string
  modelPlaceholder: string
  /** True when the service needs an API key. Local servers usually do not. */
  requiresApiKey: boolean
  isLocal: boolean
  description: string
  /** Human hint about what a key from this provider looks like. */
  keyHint: string
  /** Regex source strings matched against the *prefix* of a pasted key. */
  keyPrefixPatterns: string[]
  docsUrl?: string
  /** Accent colour used by provider UI accents and neutral icon fallbacks. */
  accentColor: string
  /** Always false: a suggestion is not a connection. */
  configured: false
  /** Official provider artwork, included only when its published terms allow it. */
  icon?: string
}

export interface ProviderKeyDetection {
  /** Suggestion ids whose key format matches, best guess first. */
  candidates: string[]
  ambiguous: boolean
  reason: string
  /** Never echoes any part of the key. */
}

export interface ProviderModelInfo {
  id: string
  label?: string
  contextLength?: number
  ownedBy?: string
}

export interface ProviderConfig {
  id: string
  name: string
  kind: ProviderKind
  baseUrl?: string
  model: string
  apiKeyEncrypted?: string
  isLocal?: boolean
  notes?: string
  temperature?: number
  maxTokens?: number
  suggestionId?: string
  state: ProviderConnectionState
  validatedAt?: string
  lastError?: string
  models?: ProviderModelInfo[]
}

export interface ProviderConfigInput {
  id?: string
  name: string
  kind: ProviderKind
  baseUrl?: string
  model: string
  apiKey?: string
  isLocal?: boolean
  notes?: string
  temperature?: number
  maxTokens?: number
  suggestionId?: string
  /**
   * Proof that this exact (kind, baseUrl, model, key) tuple was validated
   * against the live service in this process. Required to save.
   */
  validationToken?: string
}

export interface PublicProviderConfig {
  id: string
  name: string
  kind: ProviderKind
  baseUrl?: string
  model: string
  isLocal?: boolean
  notes?: string
  hasApiKey: boolean
  state: ProviderConnectionState
  validatedAt?: string
  lastError?: string
  models: ProviderModelInfo[]
  suggestionId?: string
}

/** What the renderer sends when the user pastes a key and asks to validate. */
export interface ProviderValidationInput {
  suggestionId: string
  apiKey: string
  /** Overrides the suggestion's default base URL (custom providers). */
  baseUrl?: string
  /** Overrides the suggestion's placeholder model. */
  model?: string
  name?: string
}

export interface ProviderValidationResult {
  ok: boolean
  state: ProviderConnectionState
  latencyMs: number
  detectedSuggestionId?: string
  detectionReason?: string
  providerName?: string
  models: ProviderModelInfo[]
  /** Present only on success; needed to save the connection. */
  validationToken?: string
  /**
   * The model that was actually validated. Echoed by the main process because
   * the renderer's own field may hold something else — a blank model is
   * validated against the suggestion's default, so "what the user typed" and
   * "what was checked" are not the same value.
   */
  validatedModel?: string
  /** The base URL that was actually validated, for the same reason. */
  validatedBaseUrl?: string
  /** Safe, human-readable failure text. Never contains the key. */
  error?: string
  reason?: string
}

/* ───────────────────────── repair plans & commands ───────────────────────── */

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical'

export interface ProposedCommand {
  id: string
  actionId: string
  label: string
  platform: PlatformId | 'any'
  command: string
  shell?: 'bash' | 'powershell'
  requiresAdmin: boolean
  risk: RiskLevel
  explanation: string
  rollback?: string
  dryRunCommand?: string
}

export interface RepairAction {
  id: string
  title: string
  description: string
  risk: RiskLevel
  requiresAdmin: boolean
  rollback?: string
  commandIds: string[]
}

export interface Finding {
  title: string
  evidence: string
  explanation: string
  confidence: number
}

export interface RootCause {
  title: string
  likelihood: number
  explanation: string
}

export type Severity = 'info' | 'warning' | 'critical'

export interface AiRepairPlan {
  schemaVersion: 1
  summary: string
  severity: Severity
  disclaimer: string
  findings: Finding[]
  rootCauses: RootCause[]
  actions: RepairAction[]
  commands: ProposedCommand[]
  questions: string[]
}

export interface AnalysisResult {
  providerId: string
  model: string
  plan: AiRepairPlan
  rawText: string
  usage?: Record<string, unknown>
}

export interface CommandRunRequest {
  plan: AiRepairPlan
  approvedCommandIds: string[]
  allowCritical: boolean
}

export interface CommandRunResult {
  commandId: string
  approved: boolean
  skippedReason?: string
  capture?: CommandCapture
  elevated: boolean
}

/* ───────────────────── USB & external storage devices ───────────────────── */

export type DriveInterface = 'usb' | 'thunderbolt' | 'nvme' | 'sata' | 'sd' | 'virtual' | 'unknown'

export type DriveKind =
  | 'usb-flash'
  | 'external-hdd'
  | 'external-ssd'
  | 'sd-card'
  | 'card-reader'
  | 'removable-other'
  | 'internal'

export type FileSystemId =
  | 'vfat'
  | 'exfat'
  | 'ntfs'
  | 'ext2'
  | 'ext3'
  | 'ext4'
  | 'btrfs'
  | 'xfs'
  | 'f2fs'
  | 'hfs+'
  | 'apfs'
  | 'iso9660'
  | 'udf'
  | 'zfs'
  | 'swap'
  | 'unknown'

export type MountState = 'mounted' | 'not-mounted' | 'unknown'

export interface DrivePartition {
  /** Stable identifier: device path, or a composite when none exists. */
  id: string
  device: string
  name?: string
  label?: string
  fileSystem?: FileSystemId
  uuid?: string
  partUuid?: string
  sizeBytes: number
  usedBytes?: number
  freeBytes?: number
  mountPoint?: string
  mountState: MountState
  isBootPartition: boolean
  isEfi: boolean
  /**
   * True when the partition is write-protected. Optional because "unknown" is
   * a real third state: a collector that could not determine it must not report
   * `false`, which would read as "definitely writable".
   */
  readOnly?: boolean
}

export interface ExternalDrive {
  id: string
  devicePath: string
  model?: string
  vendor?: string
  serial?: string
  revision?: string
  kind: DriveKind
  interface: DriveInterface
  removable: boolean
  sizeBytes: number
  logicalSectorSize?: number
  physicalSectorSize?: number
  partitions: DrivePartition[]
  /** Boot-related observations, e.g. "EFI system partition present". */
  bootIndicators: string[]
  notes: string[]
}

export interface DriveScanResult {
  schemaVersion: 1
  scannedAt: string
  platform: PlatformId
  readOnly: true
  drives: ExternalDrive[]
  tools: Array<{ name: string; available: boolean }>
  errors: string[]
}

/** What changed between two drive scans (see `shared/drive-diff.ts`). */
export interface DriveScanDelta {
  added: ExternalDrive[]
  removed: ExternalDrive[]
  changed: ExternalDrive[]
}

/* ─────────────────────────── portable deployment ────────────────────────── */

export interface PortableStatus {
  portable: boolean
  /** How portable mode was detected, e.g. "env:BOOTGUARDIAN_PORTABLE" or "marker file". */
  marker: string | null
  executableDir: string
  dataDir: string
  writable: boolean
  /** API keys are never stored in the portable data dir without OS encryption. */
  secretsPolicy: string
}

/* ──────────────────────────────── IPC surface ───────────────────────────── */

export interface ProviderTestOutcome {
  ok: boolean
  state: ProviderConnectionState
  latencyMs?: number
  error?: string
  modelEcho?: string
}

export interface BootGuardianApi {
  getPlatform: () => Promise<PlatformId>
  inspectBoot: () => Promise<BootSecurityStatus>
  buildGrubConfig: (input: GrubIsoInput, secureBootEnabled: boolean) => Promise<GrubConfigResult>
  /** Absolute path BootGuardian reads and writes settings and logs in. */
  getDataDir: () => Promise<string>
  collectDiagnostics: () => Promise<DiagnosticBundle>
  listSuggestions: () => Promise<ProviderSuggestion[]>
  detectKey: (apiKey: string) => Promise<ProviderKeyDetection>
  validateProvider: (input: ProviderValidationInput) => Promise<ProviderValidationResult>
  listModels: (input: ProviderValidationInput) => Promise<ProviderModelInfo[]>
  listProviders: () => Promise<PublicProviderConfig[]>
  saveProvider: (input: ProviderConfigInput) => Promise<PublicProviderConfig>
  deleteProvider: (id: string) => Promise<boolean>
  testProvider: (id: string) => Promise<ProviderTestOutcome>
  analyze: (providerId: string, bundle: DiagnosticBundle) => Promise<AiRepairPlan>
  runCommands: (plan: AiRepairPlan, approvedCommandIds: string[], allowCritical: boolean) => Promise<CommandRunResult[]>
  getAuditLog: (limit?: number) => Promise<Record<string, unknown>[]>
  scanDrives: () => Promise<DriveScanResult>
  getPortableStatus: () => Promise<PortableStatus>
}

declare global {
  interface Window {
    bootguardian: BootGuardianApi
  }
}
