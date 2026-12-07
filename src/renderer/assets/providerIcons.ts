/**
 * Provider icon registry.
 *
 * Maps a provider-suggestion id to a bundled PNG URL. Vite resolves each import
 * at build time, so the icons work identically in dev and in a packaged build:
 * the PNGs are emitted into dist/renderer/assets and shipped inside the asar
 * archive by electron-builder's dist file rule.
 *
 * The renderer must treat a missing entry as "no icon" and fall back to a
 * letter monogram, never to a broken img tag.
 *
 * Regenerate the artwork with: npm run assets:icons
 */

import anthropicIcon from './providers/anthropic.png'
import customIcon from './providers/custom.png'
import deepseekIcon from './providers/deepseek.png'
import geminiIcon from './providers/gemini.png'
import groqIcon from './providers/groq.png'
import lmstudioIcon from './providers/lmstudio.png'
import mistralIcon from './providers/mistral.png'
import ollamaIcon from './providers/ollama.png'
import openaiIcon from './providers/openai.png'
import xaiIcon from './providers/xai.png'
import appLogo from './bootguardian/logo.png'
import appIcon from './bootguardian/icon.png'

export const PROVIDER_ICONS: Record<string, string> = {
  openai: openaiIcon,
  anthropic: anthropicIcon,
  gemini: geminiIcon,
  mistral: mistralIcon,
  groq: groqIcon,
  deepseek: deepseekIcon,
  xai: xaiIcon,
  ollama: ollamaIcon,
  lmstudio: lmstudioIcon,
  custom: customIcon
}

/** BootGuardian product logo (transparent PNG). */
export const APP_LOGO = appLogo

/** BootGuardian application icon used by the window and About dialog. */
export const APP_ICON = appIcon

/** Letter monogram fallback for a suggestion with no icon. */
export function iconFallbackLetter(name: string): string {
  const match = /[A-Za-z]/.exec(name)
  return match ? match[0].toUpperCase() : '?'
}

[executed on device: LinuxMint (07d26072-608d-4638-ab1d-0e014f155998)]