import { PROVIDER_ICONS, iconFallbackLetter } from '../assets/providerIcons'
import type { ProviderSuggestion } from '../../shared/types'

/**
 * Suggestion icon with a guaranteed fallback.
 *
 * `PROVIDER_ICONS` is populated by a separate build step and may legitimately be
 * empty, so a missing entry falls back to a letter monogram derived from the
 * suggestion name. `<img src={undefined}>` is never rendered.
 */

interface ProviderIconProps {
  suggestion: Pick<ProviderSuggestion, 'id' | 'name'>
  size?: 'sm' | 'md' | 'lg'
}

export function ProviderIcon({ suggestion, size = 'md' }: ProviderIconProps) {
  const src = PROVIDER_ICONS[suggestion.id]
  const letter = iconFallbackLetter(suggestion.name)

  if (src) {
    return (
      <img
        className={`provider-icon provider-icon-${size}`}
        src={src}
        alt=""
        width={size === 'lg' ? 40 : size === 'sm' ? 20 : 32}
        height={size === 'lg' ? 40 : size === 'sm' ? 20 : 32}
      />
    )
  }

  return (
    <span
      className={`provider-icon provider-icon-${size} provider-icon-fallback`}
      role="img"
      aria-label={`${suggestion.name} icon`}
    >
      {letter}
    </span>
  )
}