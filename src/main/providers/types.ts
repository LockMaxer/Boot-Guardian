import type {
  ProviderConfig,
  AiRepairPlan,
  DiagnosticBundle,
  ProviderConnectionState,
  ProviderModelInfo
} from '../../shared/types'

export interface ProviderTestResult {
  ok: boolean
  state: ProviderConnectionState
  latencyMs?: number
  error?: string
  modelEcho?: string
  /** Models reported by the service during the probe, when it exposes them. */
  models?: ProviderModelInfo[]
}

export interface ProviderCallOptions {
  signal?: AbortSignal
  /** Hard wall-clock limit for a single provider round trip. */
  timeoutMs?: number
}

export interface ProviderAdapter {
  readonly kind: string
  test(config: ProviderConfig, secret: string, options?: ProviderCallOptions): Promise<ProviderTestResult>
  listModels(config: ProviderConfig, secret: string, options?: ProviderCallOptions): Promise<ProviderModelInfo[]>
  createRepairPlan(
    config: ProviderConfig,
    secret: string,
    bundle: DiagnosticBundle,
    options?: ProviderCallOptions
  ): Promise<AiRepairPlan>
}

/** Kinds the renderer may offer when a user builds a custom connection. */
export const PROVIDER_KINDS = ['anthropic', 'openai-compatible', 'gemini', 'custom-openai-compatible'] as const