import type { ProviderConnectionState } from '../../shared/types'

/**
 * The single visual vocabulary for provider connection state.
 *
 * Every surface that reports a state — the validation wizard, the configured
 * provider list, the dashboard provider picker — renders through this map, so a
 * state can never be described two different ways. Nothing here can make a
 * provider look usable: only `connected` gets the success tone.
 */

export type StateTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

export interface ProviderStateMeta {
  label: string
  /** Distinct glyph per state so colour is never the only signal. */
  glyph: string
  tone: StateTone
  /** Plain-language explanation of what the state means for the user. */
  blurb: string
}

export const PROVIDER_STATE_META: Record<ProviderConnectionState, ProviderStateMeta> = {
  not_configured: {
    label: 'Not configured',
    glyph: '○',
    tone: 'neutral',
    blurb: 'No key has been entered and nothing has been sent anywhere.'
  },
  awaiting_validation: {
    label: 'Awaiting validation',
    glyph: '◔',
    tone: 'warning',
    blurb: 'The details are filled in, but this connection has not been checked against the live service yet.'
  },
  validating: {
    label: 'Validating',
    glyph: '◌',
    tone: 'info',
    blurb: 'BootGuardian is contacting the provider with the details you entered.'
  },
  connected: {
    label: 'Connected',
    glyph: '✓',
    tone: 'success',
    blurb: 'The live service accepted this key. This connection can be used.'
  },
  invalid_key: {
    label: 'Invalid key',
    glyph: '⊘',
    tone: 'danger',
    blurb: 'The provider rejected the key. Check it, or generate a new one.'
  },
  provider_unavailable: {
    label: 'Provider unavailable',
    glyph: '⚠',
    tone: 'warning',
    blurb: 'The service could not be reached or did not answer as expected.'
  },
  connection_error: {
    label: 'Connection error',
    glyph: '✕',
    tone: 'danger',
    blurb: 'The request failed before the provider could give a verdict — network, TLS or endpoint.'
  }
}

export function providerStateMeta(state: ProviderConnectionState): ProviderStateMeta {
  return PROVIDER_STATE_META[state] ?? PROVIDER_STATE_META.not_configured
}

export function providerStateToneClass(state: ProviderConnectionState): string {
  return `state-${providerStateMeta(state).tone}`
}

interface ProviderStateChipProps {
  state: ProviderConnectionState
  /** Render the explanatory sentence under the chip. */
  withBlurb?: boolean
}

export function ProviderStateChip({ state, withBlurb = false }: ProviderStateChipProps) {
  const meta = providerStateMeta(state)
  return (
    <span className="state-chip-wrap">
      <span className={`state-chip ${providerStateToneClass(state)}`} data-state={state}>
        <span className="state-glyph" aria-hidden="true">{meta.glyph}</span>
        {meta.label}
      </span>
      {withBlurb && <span className="state-blurb">{meta.blurb}</span>}
    </span>
  )
}