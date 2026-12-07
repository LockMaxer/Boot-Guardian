import { describe, expect, it } from 'vitest'
import { parsePlist } from '../src/main/drives/plist'

/**
 * The dependency-free plist reader used to decode `diskutil` output.
 *
 * Every fixture here is a literal string: no subprocess runs, no file is read,
 * and nothing is written. The contract under test is "returns plain JS values
 * for well-formed input, `undefined` for anything else, and never throws".
 */

describe('parsePlist — scalars', () => {
  it('reads a string', () => {
    expect(parsePlist('<plist><dict><key>A</key><string>Ultra Fit</string></dict></plist>')).toEqual({ A: 'Ultra Fit' })
  })

  it('reads an integer as a number', () => {
    expect(parsePlist('<plist><dict><key>Size</key><integer>16000000000</integer></dict></plist>')).toEqual({ Size: 16_000_000_000 })
  })

  it('reads a real as a number', () => {
    expect(parsePlist('<plist><dict><key>Ratio</key><real>1.5</real></dict></plist>')).toEqual({ Ratio: 1.5 })
  })

  it('reads booleans from self-closing elements', () => {
    expect(parsePlist('<plist><dict><key>Y</key><true/><key>N</key><false/></dict></plist>')).toEqual({ Y: true, N: false })
  })

  it('treats an empty element as an empty string', () => {
    expect(parsePlist('<plist><dict><key>Blank</key><string/></dict></plist>')).toEqual({ Blank: '' })
  })

  it('keeps whitespace inside a string', () => {
    expect(parsePlist('<plist><dict><key>M</key><string>  Ultra Fit  </string></dict></plist>')).toEqual({ M: '  Ultra Fit  ' })
  })
})

describe('parsePlist — containers', () => {
  it('reads an array of strings', () => {
    expect(parsePlist('<plist><dict><key>AllDisks</key><array><string>disk4</string><string>disk0</string></array></dict></plist>')).toEqual({
      AllDisks: ['disk4', 'disk0']
    })
  })

  it('reads a nested dict inside an array', () => {
    const raw = `<plist><array>
      <dict><key>DeviceIdentifier</key><string>disk4s1</string><key>Size</key><integer>8000000000</integer></dict>
    </array></plist>`
    expect(parsePlist(raw)).toEqual([{ DeviceIdentifier: 'disk4s1', Size: 8_000_000_000 }])
  })

  it('reads deeply nested structures', () => {
    const raw = `<plist><dict>
      <key>AllDisksAndPartitions</key>
      <array>
        <dict>
          <key>DeviceIdentifier</key><string>disk0</string>
          <key>Partitions</key>
          <array>
            <dict><key>DeviceIdentifier</key><string>disk0s1</string></dict>
          </array>
        </dict>
      </array>
    </dict></plist>`
    expect(parsePlist(raw)).toEqual({
      AllDisksAndPartitions: [{ DeviceIdentifier: 'disk0', Partitions: [{ DeviceIdentifier: 'disk0s1' }] }]
    })
  })

  it('reads an empty self-closing dict and array', () => {
    expect(parsePlist('<plist><dict><key>D</key><dict/><key>A</key><array/></dict></plist>')).toEqual({ D: {}, A: [] })
  })

  it('tolerates attributes on the plist root', () => {
    expect(parsePlist('<plist version="1.0"><dict><key>A</key><string>v</string></dict></plist>')).toEqual({ A: 'v' })
  })
})

describe('parsePlist — text handling', () => {
  it('decodes XML entities', () => {
    expect(parsePlist('<plist><dict><key>E</key><string>a &amp; b &lt;c&gt; &quot;d&quot;</string></dict></plist>')).toEqual({
      E: 'a & b <c> "d"'
    })
  })

  it('drops a raw markup tag inside character data instead of aborting', () => {
    // `<c>` here is malformed XML (a real plist would write `<c>`); the
    // reader drops the tag and keeps the surrounding text.
    expect(parsePlist('<plist><dict><key>E</key><string>a <c> b</string></dict></plist>')).toEqual({ E: 'a  b' })
  })

  it('decodes numeric entities', () => {
    expect(parsePlist('<plist><dict><key>N</key><string>&#65;&#x42;</string></dict></plist>')).toEqual({ N: 'AB' })
  })

  it('does not double-decode an escaped ampersand', () => {
    expect(parsePlist('<plist><dict><key>E</key><string>&lt;</string></dict></plist>')).toEqual({ E: '<' })
  })

  it('reads CDATA verbatim, including markup characters', () => {
    const raw = '<plist><dict><key>C</key><string><![CDATA[<not a tag> & raw]]></string></dict></plist>'
    expect(parsePlist(raw)).toEqual({ C: '<not a tag> & raw' })
  })

  it('skips comments inside and around values', () => {
    const raw = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<!-- a whole-document comment -->
<dict>
  <key>A</key><!-- inline --><string>v</string>
</dict>
</plist>`
    expect(parsePlist(raw)).toEqual({ A: 'v' })
  })

  it('keeps a literal < that cannot open markup', () => {
    expect(parsePlist('<plist><dict><key>L</key><string>a < b</string></dict></plist>')).toEqual({ L: 'a < b' })
  })
})

describe('parsePlist — malformed input', () => {
  it('returns undefined for an unclosed dict', () => {
    expect(parsePlist('<plist><dict><key>oops')).toBeUndefined()
  })

  it('returns undefined for a mismatched close tag', () => {
    expect(parsePlist('<plist><dict><key>A</key><string>v</string></array></plist>')).toBeUndefined()
  })

  it('returns undefined when a value is missing after its key', () => {
    expect(parsePlist('<plist><dict><key>A</key></dict></plist>')).toBeUndefined()
  })

  it('returns undefined when a key is not followed by a key', () => {
    expect(parsePlist('<plist><dict><string>A</string></dict></plist>')).toBeUndefined()
  })

  it('returns undefined for text that is not markup at all', () => {
    expect(parsePlist('not a plist')).toBeUndefined()
  })

  it('returns undefined for an empty string', () => {
    expect(parsePlist('')).toBeUndefined()
  })

  it('returns undefined for an empty plist root', () => {
    expect(parsePlist('<plist></plist>')).toBeUndefined()
  })

  it('returns undefined for a truncated tag', () => {
    expect(parsePlist('<plist><dict><key>A</key><strin')).toBeUndefined()
  })

  it('returns undefined for a truncated attribute', () => {
    expect(parsePlist('<plist version="1.0><dict/></plist>')).toBeUndefined()
  })
})

describe('parsePlist — robustness', () => {
  it('never throws on adversarial input', () => {
    const inputs = [
      '<',
      '<<<>>>',
      '<plist>' + '<dict>'.repeat(500),
      '<plist>' + '<array>'.repeat(500),
      '<plist><dict>' + '<key>A</key><string>'.repeat(200),
      '<!--',
      '<![CDATA[',
      '<plist><dict><key>A</key><string>&#999999999;</string></dict></plist>',
      '<plist><dict><key>A</key><integer>not-a-number</integer></dict></plist>'
    ]
    for (const input of inputs) {
      expect(() => parsePlist(input)).not.toThrow()
    }
  })

  it('coerces a non-numeric integer to 0 rather than failing', () => {
    expect(parsePlist('<plist><dict><key>A</key><integer>not-a-number</integer></dict></plist>')).toEqual({ A: 0 })
  })

  it('drops an out-of-range code point instead of throwing', () => {
    expect(parsePlist('<plist><dict><key>A</key><string>&#999999999;</string></dict></plist>')).toEqual({ A: '' })
  })

  it('rejects a non-string argument', () => {
    // The reader is called with subprocess output; a non-string must not crash it.
    expect(parsePlist(undefined as unknown as string)).toBeUndefined()
    expect(parsePlist(null as unknown as string)).toBeUndefined()
    expect(parsePlist(42 as unknown as string)).toBeUndefined()
  })

  it('reads a real diskutil list payload', () => {
    const raw = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>AllDisks</key>
  <array>
    <string>disk4</string>
    <string>disk0</string>
  </array>
  <key>AllDisksAndPartitions</key>
  <array>
    <dict>
      <key>DeviceIdentifier</key>
      <string>disk4</string>
      <key>Partitions</key>
      <array>
        <dict>
          <key>DeviceIdentifier</key>
          <string>disk4s1</string>
          <key>Size</key>
          <integer>8000000000</integer>
          <key>Content</key>
          <string>DOS_FAT_32</string>
        </dict>
      </array>
    </dict>
  </array>
  <key>WholeDisks</key>
  <array>
    <string>disk4</string>
  </array>
</dict>
</plist>`
    const parsed = parsePlist(raw) as Record<string, unknown>
    expect(Array.isArray(parsed['AllDisks'])).toBe(true)
    expect((parsed['AllDisks'] as unknown[]).length).toBe(2)
    const tree = parsed['AllDisksAndPartitions'] as Array<Record<string, unknown>>
    expect(tree[0]?.['DeviceIdentifier']).toBe('disk4')
    const partitions = tree[0]?.['Partitions'] as Array<Record<string, unknown>>
    expect(partitions[0]).toEqual({ DeviceIdentifier: 'disk4s1', Size: 8_000_000_000, Content: 'DOS_FAT_32' })
  })
})

[executed on device: LinuxMint (07d26072-608d-4638-ab1d-0e014f155998)]