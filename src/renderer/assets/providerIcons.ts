/**
 * Provider icon registry.
 *
 * Maps a provider-suggestion id to a bundled PNG URL. Vite resolves each import
 * at build time, so the icons work identically in `electron-vite dev` and in a
 * packaged build (the PNGs are emitted into dist/renderer/assets and shipped
 * inside the asar archive by electron-builder's dist/**/* rule).
 *
 * The renderer must treat a missing entry as "no icon" and fall back to a
 * letter monogram — never to a broken <img>.
 */

export const PROVIDER_ICONS: Record<string, string> = {}

/** BootGuardian product logo (transparent PNG). */
export const APP_LOGO = ''

/** BootGuardian application icon used by the window and About dialog. */
export const APP_ICON = ''

/** Letter monogram fallback for a suggestion with no icon. */
export function iconFallbackLetter(name: string): string {
  const match = /[A-Za-z]/.exec(name)
  return match ? match[0].toUpperCase() : '?'
}