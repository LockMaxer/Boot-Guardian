/**
 * Provider brand marks.
 *
 * Only official artwork with a published basis for referential use is bundled.
 * Providers whose public terms require approval or do not clearly permit UI
 * logo use intentionally fall back to a neutral letter monogram.
 */
import openaiIcon from './providers/openai.svg'
import deepseekIcon from './providers/deepseek.svg'
import lmstudioIcon from './providers/lmstudio.svg'

export const PROVIDER_ICONS: Record<string, string> = {
  openai: openaiIcon,
  deepseek: deepseekIcon,
  lmstudio: lmstudioIcon
}

/** BootGuardian product logo (transparent PNG). */
export { default as APP_LOGO } from './bootguardian/logo.png'

/** BootGuardian application icon used by the window and About dialog. */
export { default as APP_ICON } from './bootguardian/icon.png'

/** Letter monogram fallback for a suggestion without a cleared logo asset. */
export function iconFallbackLetter(name: string): string {
  const match = /[A-Za-z]/.exec(name)
  return match ? match[0].toUpperCase() : '?'
}