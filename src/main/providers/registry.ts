import type { ProviderConfig, AiRepairPlan, DiagnosticBundle } from '../../shared/types'
import { ProviderAdapter, ProviderCallOptions } from './types'
import { AnthropicAdapter } from './anthropic'
import { OpenAiCompatibleAdapter } from './openai'
import { GeminiAdapter } from './gemini'

const ADAPTERS = new Map<string, ProviderAdapter>()
ADAPTERS.set('anthropic', new AnthropicAdapter())
ADAPTERS.set('openai-compatible', new OpenAiCompatibleAdapter())
ADAPTERS.set('custom-openai-compatible', new OpenAiCompatibleAdapter())
ADAPTERS.set('gemini', new GeminiAdapter())

export function getAdapter(kind: string): ProviderAdapter {
  const adapter = ADAPTERS.get(kind)
  if (!adapter) throw new Error(`No provider adapter for kind: ${kind}`)
  return adapter
}

export function listAdapterKinds(): string[] {
  return [...ADAPTERS.keys()]
}

export async function analyzeWithProvider(
  config: ProviderConfig,
  secret: string,
  bundle: DiagnosticBundle,
  options?: ProviderCallOptions
): Promise<AiRepairPlan> {
  const adapter = getAdapter(config.kind)
  return adapter.createRepairPlan(config, secret, bundle, options)
}

export async function testProvider(
  config: ProviderConfig,
  secret: string,
  options?: ProviderCallOptions
): Promise<Awaited<ReturnType<ProviderAdapter['test']>>> {
  const adapter = getAdapter(config.kind)
  return adapter.test(config, secret, options)
}

export async function listProviderModels(
  config: ProviderConfig,
  secret: string,
  options?: ProviderCallOptions
): Promise<Awaited<ReturnType<ProviderAdapter['listModels']>>> {
  const adapter = getAdapter(config.kind)
  return adapter.listModels(config, secret, options)
}