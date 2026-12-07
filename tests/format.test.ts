import { describe, expect, it } from 'vitest'
import { formatBytes, formatDuration, formatPercent, parseSizeBytes, truncate } from '../src/shared/format'

describe('parseSizeBytes', () => {
  it('parses plain integers', () => {
    expect(parseSizeBytes('16000000000')).toBe(16_000_000_000)
    expect(parseSizeBytes(16_000_000_000)).toBe(16_000_000_000)
  })

  it('parses lsblk -b numbers with whitespace', () => {
    expect(parseSizeBytes('  1024  ')).toBe(1024)
  })

  it('parses human units', () => {
    expect(parseSizeBytes('1.5T')).toBe(Math.trunc(1.5 * 1024 ** 4))
    expect(parseSizeBytes('512M')).toBe(512 * 1024 ** 2)
    expect(parseSizeBytes('931G')).toBe(931 * 1024 ** 3)
    expect(parseSizeBytes('976762584K')).toBe(976_762_584 * 1024)
    expect(parseSizeBytes('64GiB')).toBe(64 * 1024 ** 3)
    expect(parseSizeBytes('2TiB')).toBe(2 * 1024 ** 4)
  })

  it('is case-insensitive about units', () => {
    expect(parseSizeBytes('512m')).toBe(parseSizeBytes('512M'))
    expect(parseSizeBytes('1t')).toBe(parseSizeBytes('1T'))
  })

  it('accepts a thousands separator', () => {
    expect(parseSizeBytes('1,536')).toBe(1536)
  })

  it('returns 0 for unparseable input instead of throwing', () => {
    expect(parseSizeBytes('')).toBe(0)
    expect(parseSizeBytes('   ')).toBe(0)
    expect(parseSizeBytes('nonsense')).toBe(0)
    expect(parseSizeBytes(null)).toBe(0)
    expect(parseSizeBytes(undefined)).toBe(0)
    expect(parseSizeBytes(Number.NaN)).toBe(0)
    expect(parseSizeBytes(-5)).toBe(0)
  })
})

describe('formatBytes', () => {
  it('formats the common sizes', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(16_000_000_000)).toBe('14.9 GB')
    expect(formatBytes(1_099_511_627_776)).toBe('1.00 TB')
    expect(formatBytes(1_610_612_736)).toBe('1.50 GB')
    expect(formatBytes(107_374_182_400)).toBe('100 GB')
  })

  it('never shows a negative or nonsensical value', () => {
    expect(formatBytes(-1)).toBe('0 B')
    expect(formatBytes(Number.NaN)).toBe('0 B')
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('0 B')
  })
})

describe('formatPercent', () => {
  it('clamps to 0..100', () => {
    expect(formatPercent(0)).toBe('0%')
    expect(formatPercent(0.812)).toBe('81%')
    expect(formatPercent(1)).toBe('100%')
    expect(formatPercent(2)).toBe('100%')
    expect(formatPercent(-1)).toBe('0%')
    expect(formatPercent(Number.NaN)).toBe('—')
  })
})

describe('formatDuration', () => {
  it('switches from milliseconds to seconds', () => {
    expect(formatDuration(120)).toBe('120 ms')
    expect(formatDuration(1500)).toBe('1.5 s')
    expect(formatDuration(30_000)).toBe('30 s')
    expect(formatDuration(-1)).toBe('—')
  })
})

describe('truncate', () => {
  it('leaves short strings alone', () => {
    expect(truncate('short', 10)).toBe('short')
  })

  it('adds an ellipsis when it cuts', () => {
    expect(truncate('a very long string indeed', 10)).toBe('a very lo…')
  })
})