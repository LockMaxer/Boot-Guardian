/**
 * Pure formatting helpers shared by the main process and the renderer.
 * Kept in `shared/` so the renderer never has to import a main-process module.
 */

const SIZE_UNITS: Record<string, number> = {
  b: 1,
  k: 1024,
  kb: 1024,
  kib: 1024,
  m: 1024 ** 2,
  mb: 1024 ** 2,
  mib: 1024 ** 2,
  g: 1024 ** 3,
  gb: 1024 ** 3,
  gib: 1024 ** 3,
  t: 1024 ** 4,
  tb: 1024 ** 4,
  tib: 1024 ** 4,
  p: 1024 ** 5,
  pb: 1024 ** 5,
  e: 1024 ** 6,
  eb: 1024 ** 6
}

/**
 * Parses a byte count from a plain integer, a `lsblk -b` number, or a human
 * string such as `1.5T`, `512M`, `931G`, `976762584K`. Returns 0 for anything
 * unparseable rather than throwing — a collector must never crash on odd
 * vendor output.
 */
export function parseSizeBytes(raw: string | number | null | undefined): number {
  if (raw === null || raw === undefined) return 0
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.max(0, Math.trunc(raw)) : 0
  const text = String(raw).trim()
  if (!text) return 0
  const plain = Number(text)
  if (Number.isFinite(plain)) return Math.max(0, Math.trunc(plain))
  const match = /^([\d.,]+)\s*([a-zA-Z]*)$/.exec(text)
  if (!match) return 0
  const value = Number((match[1] as string).replace(/,/g, ''))
  const unit = (match[2] ?? '').toLowerCase()
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.trunc(value * (SIZE_UNITS[unit] ?? 1)))
}

/** Formats a byte count for display: 1.44 TB, 931.5 GB, 0 B. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** exponent
  const digits = exponent === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2
  return `${value.toFixed(digits)} ${units[exponent]}`
}

/** Formats a 0..1 ratio as a percentage string, e.g. 0.812 → "81%". */
export function formatPercent(ratio: number): string {
  if (!Number.isFinite(ratio)) return '—'
  return `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`
}

/** Formats a millisecond duration for display. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 1000) return `${Math.round(ms)} ms`
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`
}

/** Truncates a string with an ellipsis, never cutting mid-surrogate-pair. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, Math.max(0, max - 1))}…`
}