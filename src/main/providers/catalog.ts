import type { ProviderKeyDetection, ProviderSuggestion } from '../../shared/types'

/**
 * SUGGESTIONS ONLY. Nothing here is a working connection.
 *
 * This catalogue exists to pre-fill a configuration form (endpoint, default
 * model, key format hint). A provider becomes usable only after the user pastes
 * a key and `validateConnection` succeeds against the real service. The renderer
 * must never derive "available" from this list.
 */
export const PROVIDER_SUGGESTIONS: ProviderSuggestion[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    kind: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    modelPlaceholder: 'gpt-5.2',
    requiresApiKey: true,
    isLocal: false,
    description: 'OpenAI API access. A ChatGPT Plus/ChatGPT subscription does not include an API key.',
    keyHint: 'starts with sk- (project keys start with sk-proj-)',
    keyPrefixPatterns: ['^sk-proj-', '^sk-svcacct-', '^sk-'],
    docsUrl: 'https://platform.openai.com/api-keys',
    accentColor: '#0ea47a',
    configured: false,
    icon: './assets/providers/openai.png'
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    modelPlaceholder: 'claude-sonnet-5-5',
    requiresApiKey: true,
    isLocal: false,
    description: 'Claude models through the Anthropic API.',
    keyHint: 'starts with sk-ant-',
    keyPrefixPatterns: ['^sk-ant-'],
    docsUrl: 'https://console.anthropic.com/settings/keys',
    accentColor: '#d97757',
    configured: false,
    icon: './assets/providers/anthropic.png'
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    kind: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    modelPlaceholder: 'gemini-3-pro-preview',
    requiresApiKey: true,
    isLocal: false,
    description: 'Gemini models through Google AI Studio or the Gemini API.',
    keyHint: 'starts with AIza',
    keyPrefixPatterns: ['^AIza'],
    docsUrl: 'https://aistudio.google.com/apikey',
    accentColor: '#4b8ef2',
    configured: false,
    icon: './assets/providers/gemini.png'
  },
  {
    id: 'mistral',
    name: 'Mistral',
    kind: 'openai-compatible',
    baseUrl: 'https://api.mistral.ai/v1',
    modelPlaceholder: 'mistral-large-latest',
    requiresApiKey: true,
    isLocal: false,
    description: 'Mistral models through La Plateforme.',
    keyHint: 'no distinctive prefix — Mistral is chosen by hand',
    keyPrefixPatterns: [],
    docsUrl: 'https://console.mistral.ai/api-keys',
    accentColor: '#ff7000',
    configured: false,
    icon: './assets/providers/mistral.png'
  },
  {
    id: 'groq',
    name: 'Groq',
    kind: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    modelPlaceholder: 'openai/gpt-oss-120b',
    requiresApiKey: true,
    isLocal: false,
    description: 'OpenAI-compatible inference hosted by Groq.',
    keyHint: 'starts with gsk_',
    keyPrefixPatterns: ['^gsk_'],
    docsUrl: 'https://console.groq.com/keys',
    accentColor: '#f5506e',
    configured: false,
    icon: './assets/providers/groq.png'
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    kind: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    modelPlaceholder: 'deepseek-chat',
    requiresApiKey: true,
    isLocal: false,
    description: 'DeepSeek models through an OpenAI-compatible API.',
    keyHint: 'starts with sk- (shared with OpenAI, so it is ambiguous)',
    keyPrefixPatterns: ['^sk-'],
    docsUrl: 'https://platform.deepseek.com/api_keys',
    accentColor: '#4d6bfe',
    configured: false,
    icon: './assets/providers/deepseek.png'
  },
  {
    id: 'xai',
    name: 'xAI',
    kind: 'openai-compatible',
    baseUrl: 'https://api.x.ai/v1',
    modelPlaceholder: 'grok-4',
    requiresApiKey: true,
    isLocal: false,
    description: 'Grok models through the xAI API.',
    keyHint: 'starts with xai-',
    keyPrefixPatterns: ['^xai-'],
    docsUrl: 'https://console.x.ai',
    accentColor: '#8b8fa3',
    configured: false,
    icon: './assets/providers/xai.png'
  },
  {
    id: 'ollama',
    name: 'Ollama',
    kind: 'openai-compatible',
    baseUrl: 'http://localhost:11434/v1',
    modelPlaceholder: 'qwen3:8b',
    requiresApiKey: false,
    isLocal: true,
    description: 'A locally running Ollama server. No API key is required by default.',
    keyHint: 'no key required',
    keyPrefixPatterns: [],
    docsUrl: 'https://ollama.com',
    accentColor: '#b8b8b8',
    configured: false,
    icon: './assets/providers/ollama.png'
  },
  {
    id: 'lmstudio',
    name: 'LM Studio',
    kind: 'openai-compatible',
    baseUrl: 'http://localhost:1234/v1',
    modelPlaceholder: 'local-model',
    requiresApiKey: false,
    isLocal: true,
    description: 'A locally running LM Studio server with its OpenAI-compatible API enabled.',
    keyHint: 'no key required',
    keyPrefixPatterns: [],
    docsUrl: 'https://lmstudio.ai/docs',
    accentColor: '#7c5cff',
    configured: false,
    icon: './assets/providers/lmstudio.png'
  },
  {
    id: 'custom',
    name: 'Custom OpenAI-compatible provider',
    kind: 'custom-openai-compatible',
    modelPlaceholder: 'model-name',
    requiresApiKey: false,
    isLocal: false,
    description: 'Any endpoint that implements the OpenAI chat-completions and models APIs.',
    keyHint: 'depends on the endpoint — no assumption is made',
    keyPrefixPatterns: [],
    accentColor: '#6c7086',
    configured: false,
    icon: './assets/providers/custom.png'
  }
]

export function getProviderSuggestion(id: string): ProviderSuggestion {
  const suggestion = PROVIDER_SUGGESTIONS.find((item) => item.id === id)
  if (!suggestion) throw new Error(`Unknown provider suggestion: ${id}`)
  return suggestion
}

export function listSuggestionIds(): string[] {
  return PROVIDER_SUGGESTIONS.map((item) => item.id)
}

/**
 * Length of the most specific prefix pattern a suggestion claims for this key.
 * `^sk-ant-` matching `sk-ant-…` scores 7; `^sk-` matching the same key scores 3.
 */
function specificityFor(suggestion: ProviderSuggestion, key: string): number {
  let best = 0
  for (const pattern of suggestion.keyPrefixPatterns) {
    const match = new RegExp(pattern).exec(key)
    if (match && match[0]) best = Math.max(best, match[0].length)
  }
  return best
}

/**
 * Identifies a pasted key by its prefix, when the format is distinctive.
 *
 * Deliberately conservative, and ranked by specificity: a longer, more specific
 * prefix always wins over a shorter one. `sk-ant-…` is an Anthropic key even
 * though OpenAI's and DeepSeek's `^sk-` also match it, because `sk-ant-` is the
 * longer claim. Ambiguity is only reported when two providers claim the *same*
 * prefix length — `sk-` is claimed by both OpenAI and DeepSeek, so a bare `sk-`
 * key is ambiguous and no request is sent anywhere.
 *
 * When nothing matches, the caller must ask the user to choose a provider and
 * then validate against that one provider only — never fan a key out across
 * several services. The returned reason never echoes any part of the key.
 */
export function detectProviderKey(apiKey: string): ProviderKeyDetection {
  const key = apiKey.trim()
  if (!key) {
    return { candidates: [], ambiguous: false, reason: 'No key supplied yet.' }
  }

  const scored = PROVIDER_SUGGESTIONS.map((suggestion) => ({ suggestion, specificity: specificityFor(suggestion, key) }))
    .filter((entry) => entry.specificity > 0)
  const best = scored.reduce((max, entry) => Math.max(max, entry.specificity), 0)
  const winners = scored.filter((entry) => entry.specificity === best).map((entry) => entry.suggestion.id)

  if (winners.length === 1) {
    const suggestion = getProviderSuggestion(winners[0] as string)
    return {
      candidates: winners,
      ambiguous: false,
      reason: `The key format matches ${suggestion.name}. ${suggestion.keyHint}.`
    }
  }

  if (winners.length > 1) {
    const names = winners.map((id) => getProviderSuggestion(id).name).join(' and ')
    return {
      candidates: winners,
      ambiguous: true,
      reason: `${names} both use this key format. Choose the intended provider; no request has been sent.`
    }
  }

  return {
    candidates: [],
    ambiguous: false,
    reason: 'This key has no distinctive prefix. Choose a provider, then BootGuardian validates the key against that provider only.'
  }
}