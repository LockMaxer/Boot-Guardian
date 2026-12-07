/**
 * Dependency-free Apple XML plist reader.
 *
 * Deliberately minimal: it only has to read `diskutil info -plist` /
 * `diskutil list -plist` output, so it supports exactly the subset those
 * commands emit — `<plist>`, `<dict>` with `<key>`, `<array>`, `<string>`,
 * `<integer>`, `<real>`, `<true/>`, `<false/>`, `<date>`, `<data>`, XML
 * comments, CDATA sections, and empty self-closing `<dict/>` / `<array/>`.
 *
 * Implementation notes:
 *  - A small recursive-descent tokenizer over a character index. Nested
 *    containers cannot be matched with a regular expression, and `DOMParser`
 *    does not exist in the Electron main process, so neither is used.
 *  - No filesystem, no subprocess, no globals: a unit test can call
 *    `parsePlist(fixtureString)` directly.
 *  - Never throws. Anything malformed returns `undefined`.
 *
 * Value mapping:
 *  - `<integer>` → `number` (truncated)
 *  - `<real>`    → `number`
 *  - `<true/>` / `<false/>` → `boolean`
 *  - `<key>`, `<string>`, `<date>` and unknown elements → `string`
 *  - `<data>`    → the base64 *text*, not decoded (BootGuardian never needs the bytes)
 */

const WHITESPACE = /\s/
const NAME_START = /[A-Za-z_]/
const NAME_CHAR = /[A-Za-z0-9_.:-]/
const UNQUOTED_ATTR_END = /[\s/>]/
/** Characters that can legitimately follow the `<` that opens a tag. */
const MARKUP_START = /[A-Za-z!?/]/

function isWhitespace(char: string | undefined): boolean {
  return char !== undefined && WHITESPACE.test(char)
}

function isNameStart(char: string | undefined): boolean {
  return char !== undefined && NAME_START.test(char)
}

function isNameChar(char: string | undefined): boolean {
  return char !== undefined && NAME_CHAR.test(char)
}

/** Named/numeric entities a plist can legally contain. */
const ENTITY_PATTERN = /&(#x([0-9a-fA-F]+)|#(\d+)|(lt|gt|quot|apos|amp));/g

const ENTITY_NAMES: Record<string, string> = {
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  amp: '&'
}

/**
 * Decodes entities in a single pass so an escaped ampersand can never be
 * decoded twice (`&` → `<` → `<`).
 */
function decodeEntities(text: string): string {
  return text.replace(ENTITY_PATTERN, (_match, _full, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
    if (name !== undefined) return ENTITY_NAMES[name] ?? ''
    if (hex !== undefined) return codePoint(Number.parseInt(hex, 16))
    if (dec !== undefined) return codePoint(Number(dec))
    return ''
  })
}

function codePoint(code: number): string {
  if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return ''
  try {
    return String.fromCodePoint(code)
  } catch {
    return ''
  }
}

/** Coerces `<integer>` / `<real>` text, falling back to 0 rather than failing. */
function toNumber(text: string): number {
  const value = Number(text.trim())
  return Number.isFinite(value) ? value : 0
}

/** `'open'` = `<tag …>`, `'empty'` = `<tag …/>`, `null` = not this tag at all. */
type TagKind = 'open' | 'empty'

class PlistReader {
  private readonly text: string
  private pos = 0

  constructor(text: string) {
    this.text = text
  }

  /** Parses a whole document, unwrapping the `<plist>` root when present. */
  parse(): unknown {
    this.skipIgnorable()
    if (this.atEnd()) return undefined
    if (this.peekName() === 'plist') {
      if (this.openTag('plist') !== 'open') return undefined
      this.skipIgnorable()
      if (this.atClose('plist')) {
        this.closeTag('plist')
        return undefined
      }
      const value = this.parseValue()
      this.skipIgnorable()
      this.closeTag('plist')
      return value
    }
    // Tolerate a bare value (a fragment or a test fixture without the wrapper).
    return this.parseValue()
  }

  /* ─────────────────────────────── position ─────────────────────────────── */

  private atEnd(): boolean {
    return this.pos >= this.text.length
  }

  /** Skips whitespace, comments, the XML declaration and any doctype. */
  private skipIgnorable(): void {
    while (!this.atEnd()) {
      const char = this.text[this.pos]
      if (isWhitespace(char)) {
        this.pos += 1
        continue
      }
      if (this.text.startsWith('<!--', this.pos)) {
        this.pos = this.skipPast('-->', 4)
        continue
      }
      if (this.text.startsWith('<?', this.pos)) {
        this.pos = this.skipPast('?>', 2)
        continue
      }
      // `<!DOCTYPE …>` and friends. CDATA is never valid here; when it does
      // appear we let the regular text reader deal with it instead.
      if (this.text.startsWith('<!', this.pos) && !this.text.startsWith('<![CDATA[', this.pos)) {
        this.pos = this.skipPast('>', 2)
        continue
      }
      return
    }
  }

  /** Consumes `opener` at the cursor plus its terminator, returning the new position. */
  private skipPast(terminator: string, openerLength: number): number {
    const end = this.text.indexOf(terminator, this.pos + openerLength)
    return end === -1 ? this.text.length : end + terminator.length
  }

  /** Reads an XML name at `pos`, or `null` when there is not one there. */
  private readNameAt(pos: number): string | null {
    if (!isNameStart(this.text[pos])) return null
    let cursor = pos + 1
    while (!this.atEnd() && isNameChar(this.text[cursor])) cursor += 1
    return this.text.slice(pos, cursor)
  }

  /** Name of the opening tag under the cursor, or `null`. */
  private peekName(): string | null {
    if (this.atEnd() || this.text[this.pos] !== '<') return null
    if (this.text.startsWith('</', this.pos)) return null
    return this.readNameAt(this.pos + 1)
  }

  /**
   * Consumes `<name …>` / `<name …/>`. Returns the tag kind, or `null` when the
   * cursor is not on an opening tag with this exact name (case-insensitive).
   */
  private openTag(name: string): TagKind | null {
    this.skipIgnorable()
    if (this.text[this.pos] !== '<') return null
    const tagName = this.readNameAt(this.pos + 1)
    if (tagName === null || tagName.toLowerCase() !== name.toLowerCase()) return null

    let cursor = this.pos + 1 + tagName.length
    for (;;) {
      while (isWhitespace(this.text[cursor])) cursor += 1
      if (cursor >= this.text.length) return null
      const char = this.text[cursor]
      if (char === '>') {
        this.pos = cursor + 1
        return 'open'
      }
      if (char === '/') {
        let after = cursor + 1
        while (isWhitespace(this.text[after])) after += 1
        if (this.text[after] !== '>') return null
        this.pos = after + 1
        return 'empty'
      }
      // Attribute: `name` or `name="value"` / `name='value'` / `name=value`.
      const attrName = this.readNameAt(cursor)
      if (attrName === null) return null
      cursor += attrName.length
      while (isWhitespace(this.text[cursor])) cursor += 1
      if (this.text[cursor] !== '=') continue
      cursor += 1
      while (isWhitespace(this.text[cursor])) cursor += 1
      const quote = this.text[cursor]
      if (quote === '"' || quote === "'") {
        const end = this.text.indexOf(quote, cursor + 1)
        if (end === -1) return null
        cursor = end + 1
        continue
      }
      while (cursor < this.text.length) {
        const char = this.text[cursor]
        if (char === undefined || UNQUOTED_ATTR_END.test(char)) break
        cursor += 1
      }
    }
  }

  /** True when the cursor sits on `</name>`. */
  private atClose(name: string): boolean {
    if (!this.text.startsWith('</', this.pos)) return false
    const closeName = this.readNameAt(this.pos + 2)
    return closeName !== null && closeName.toLowerCase() === name.toLowerCase()
  }

  /** Consumes `</name>`; returns false (and does not move) when it is absent. */
  private closeTag(name: string): boolean {
    if (!this.atClose(name)) return false
    const closeName = this.readNameAt(this.pos + 2) as string
    let cursor = this.pos + 2 + closeName.length
    while (cursor < this.text.length && this.text[cursor] !== '>') cursor += 1
    if (cursor >= this.text.length) return false
    this.pos = cursor + 1
    return true
  }

  /* ─────────────────────────────── values ───────────────────────────────── */

  private parseValue(): unknown {
    this.skipIgnorable()
    if (this.atEnd()) return undefined
    if (this.text[this.pos] !== '<') return undefined
    if (this.text.startsWith('</', this.pos)) return undefined
    const name = this.peekName()
    if (name === null) return undefined
    if (name.toLowerCase() === 'dict') return this.parseDict()
    if (name.toLowerCase() === 'array') return this.parseArray()
    return this.parseScalar(name)
  }

  private parseDict(): unknown {
    const kind = this.openTag('dict')
    if (kind === null) return undefined
    if (kind === 'empty') return {}
    const out: Record<string, unknown> = {}
    for (;;) {
      this.skipIgnorable()
      if (this.atEnd()) return undefined
      if (this.atClose('dict')) {
        this.closeTag('dict')
        return out
      }
      if (this.peekName()?.toLowerCase() !== 'key') return undefined
      const key = this.parseScalar('key')
      if (typeof key !== 'string') return undefined
      const value = this.parseValue()
      if (value === undefined) return undefined
      out[key] = value
    }
  }

  private parseArray(): unknown {
    const kind = this.openTag('array')
    if (kind === null) return undefined
    if (kind === 'empty') return []
    const out: unknown[] = []
    for (;;) {
      this.skipIgnorable()
      if (this.atEnd()) return undefined
      if (this.atClose('array')) {
        this.closeTag('array')
        return out
      }
      const value = this.parseValue()
      if (value === undefined) return undefined
      out.push(value)
    }
  }

  /** Reads a leaf element (`<string>`, `<integer>`, `<true/>`, `<key/>`, …). */
  private parseScalar(name: string): unknown {
    const kind = this.openTag(name)
    if (kind === null) return undefined
    const lower = name.toLowerCase()
    if (kind === 'empty') {
      if (lower === 'true') return true
      if (lower === 'false') return false
      return ''
    }
    const text = this.readText()
    if (!this.closeTag(name)) return undefined
    if (lower === 'true') return true
    if (lower === 'false') return false
    if (lower === 'integer') return Math.trunc(toNumber(text))
    if (lower === 'real') return toNumber(text)
    return decodeEntities(text)
  }

  /**
   * Reads character data up to the next close tag, honouring comments and
   * CDATA sections (which may legitimately contain `<`, `</` and `-->`).
   */
  private readText(): string {
    let out = ''
    while (!this.atEnd()) {
      const char = this.text[this.pos]
      if (char === '<') {
        if (this.text.startsWith('<!--', this.pos)) {
          this.pos = this.skipPast('-->', 4)
          continue
        }
        if (this.text.startsWith('<![CDATA[', this.pos)) {
          const start = this.pos + 9
          const end = this.text.indexOf(']]>', start)
          if (end === -1) {
            out += this.text.slice(start)
            this.pos = this.text.length
            return out
          }
          out += this.text.slice(start, end)
          this.pos = end + 3
          continue
        }
        if (this.text.startsWith('</', this.pos)) return out
        const next = this.text[this.pos + 1]
        if (next === undefined || !MARKUP_START.test(next)) {
          // A `<` that cannot open markup (`<3`, `a < b`) is literal data.
          out += char
          this.pos += 1
          continue
        }
        // Real markup inside character data (malformed XML): drop the tag
        // rather than aborting the whole document.
        const end = this.text.indexOf('>', this.pos + 1)
        this.pos = end === -1 ? this.text.length : end + 1
        continue
      }
      out += char
      this.pos += 1
    }
    return out
  }
}

/**
 * Parses an Apple XML plist into plain JavaScript values.
 *
 * Returns `undefined` for anything that is not a well-formed plist (or is not
 * a plist at all); it never throws. Used read-only, to decode `diskutil` output.
 */
export function parsePlist(raw: string): unknown {
  if (typeof raw !== 'string') return undefined
  try {
    return new PlistReader(raw).parse()
  } catch {
    return undefined
  }
}