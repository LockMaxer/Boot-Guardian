#!/usr/bin/env node
/**
 * BootGuardian asset generator.
 *
 * Pure Node built-ins (node:zlib / node:fs / node:path). No dependencies, no
 * network. Running `node scripts/generate-icons.mjs` from the project root
 * recreates every file below byte-identically:
 *
 *   Provider marks are separately sourced official SVG assets and are not generated here.
 *   src/renderer/assets/bootguardian/logo.png   512x512 RGBA, transparent bg
 *   src/renderer/assets/bootguardian/icon.png   512x512 RGBA, rounded-square bg
 *   src/renderer/assets/bootguardian/icon.ico   16/32/48/256 PNG-compressed entries
 *
 * The provider accent colours are read from src/main/providers/catalog.ts at
 * generation time so they can never drift from the catalogue.
 *
 * Rendering: a tiny software rasteriser. Everything is drawn at 3x linear
 * supersampling into an RGBA buffer, then box-downsampled (premultiplied) to
 * the final size, which gives anti-aliased edges without any dependency.
 */

import { deflateSync } from 'node:zlib'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const ASSETS = join(ROOT, 'src', 'renderer', 'assets')
const PROVIDERS_DIR = join(ASSETS, 'providers')
const BOOT_DIR = join(ASSETS, 'bootguardian')

/** Linear supersampling factor. 3x3 box filter -> anti-aliased edges. */
const SS = 3

const written = []

/* ------------------------------------------------------------------ *
 * PNG encoding
 * ------------------------------------------------------------------ */

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** Standard PNG CRC-32 (polynomial 0xEDB88320), not CRC-32C. */
function crc32(buffer) {
  let c = 0xffffffff
  for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typed), 0)
  return Buffer.concat([length, typed, crc])
}

/**
 * Encode an 8-bit RGBA PNG.
 * @param {number} width
 * @param {number} height
 * @param {Uint8Array} rgba width*height*4 bytes, straight (non-premultiplied) RGBA
 * @returns {Buffer}
 */
function encodePng(width, height, rgba) {
  if (rgba.length !== width * height * 4) {
    throw new Error(`encodePng: expected ${width * height * 4} bytes, got ${rgba.length}`)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // colour type: truecolour with alpha
  ihdr[10] = 0 // compression: deflate
  ihdr[11] = 0 // filter method: adaptive
  ihdr[12] = 0 // interlace: none

  const stride = width * 4
  const raw = Buffer.alloc(height * (stride + 1))
  for (let y = 0; y < height; y += 1) {
    const out = y * (stride + 1)
    raw[out] = 0 // filter type 0 (None) for every scanline
    for (let i = 0; i < stride; i += 1) raw[out + 1 + i] = rgba[y * stride + i]
  }

  const idat = deflateSync(raw, { level: 9 })
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

/**
 * Encode a Windows .ico holding PNG-compressed images.
 * @param {Array<{size:number, data:Buffer}>} images
 * @returns {Buffer}
 */
function encodeIco(images) {
  const count = images.length
  const directory = Buffer.alloc(6 + 16 * count)
  directory.writeUInt16LE(0, 0) // reserved
  directory.writeUInt16LE(1, 2) // type: 1 = icon
  directory.writeUInt16LE(count, 4)

  let offset = 6 + 16 * count
  images.forEach((image, index) => {
    const entry = 6 + 16 * index
    const dimension = image.size >= 256 ? 0 : image.size // 0 means 256
    directory[entry] = dimension
    directory[entry + 1] = dimension
    directory[entry + 2] = 0 // colour count: no palette
    directory[entry + 3] = 0 // reserved
    directory.writeUInt16LE(1, entry + 4) // colour planes
    directory.writeUInt16LE(32, entry + 6) // bits per pixel
    directory.writeUInt32LE(image.data.length, entry + 8) // bytes in resource
    directory.writeUInt32LE(offset, entry + 12) // image offset
    offset += image.data.length
  })

  return Buffer.concat([directory, ...images.map((image) => image.data)])
}

/* ------------------------------------------------------------------ *
 * Colour helpers
 * ------------------------------------------------------------------ */

function clamp255(value) {
  return value < 0 ? 0 : value > 255 ? 255 : Math.round(value)
}

function hexToRgb(hex) {
  const text = hex.replace('#', '')
  const full = text.length === 3 ? text.split('').map((c) => c + c).join('') : text
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16)
  ]
}

/** [r,g,b,alpha] with alpha in 0..255. */
function rgba(hex, alpha = 1) {
  return [...hexToRgb(hex), Math.round(alpha * 255)]
}

function mixRgb(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t)
  ]
}

function lighten(hex, amount) {
  return mixRgb(hexToRgb(hex), [255, 255, 255], amount)
}

function darken(hex, amount) {
  return mixRgb(hexToRgb(hex), [0, 0, 0], amount)
}

/** Source-over `blend` (straight RGB + alpha 0..1) onto `base` RGB. */
function overRgb(base, blend, alpha) {
  if (alpha <= 0) return base
  if (alpha >= 1) return [...blend]
  return [
    Math.round(base[0] + (blend[0] - base[0]) * alpha),
    Math.round(base[1] + (blend[1] - base[1]) * alpha),
    Math.round(base[2] + (blend[2] - base[2]) * alpha)
  ]
}

/* ------------------------------------------------------------------ *
 * Surface: supersampled RGBA rasteriser
 * ------------------------------------------------------------------ */

class Surface {
  constructor(width, height) {
    this.w = width
    this.h = height
    this.bw = width * SS
    this.bh = height * SS
    this.buf = new Uint8Array(this.bw * this.bh * 4)
  }

  /** Source-over one device pixel. `a` is 0..1; `out` performs destination-out. */
  _blend(x, y, r, g, b, a, out) {
    if (x < 0 || y < 0 || x >= this.bw || y >= this.bh) return
    const i = (y * this.bw + x) * 4
    const da = this.buf[i + 3] / 255
    if (out) {
      this.buf[i + 3] = clamp255(da * (1 - a) * 255)
      return
    }
    if (da <= 0) {
      this.buf[i] = r
      this.buf[i + 1] = g
      this.buf[i + 2] = b
      this.buf[i + 3] = clamp255(a * 255)
      return
    }
    const oa = a + da * (1 - a)
    if (oa <= 0) {
      this.buf[i] = 0
      this.buf[i + 1] = 0
      this.buf[i + 2] = 0
      this.buf[i + 3] = 0
      return
    }
    const inv = 1 - a
    this.buf[i] = clamp255((r * a + this.buf[i] * da * inv) / oa)
    this.buf[i + 1] = clamp255((g * a + this.buf[i + 1] * da * inv) / oa)
    this.buf[i + 2] = clamp255((b * a + this.buf[i + 2] * da * inv) / oa)
    this.buf[i + 3] = clamp255(oa * 255)
  }

  /**
   * Fill one device row from x0 to x1 (output-space floats) with fractional
   * coverage at both ends. This is what produces the anti-aliasing.
   */
  span(row, x0, x1, col, out = false) {
    if (!(x1 > x0)) return
    const [r, g, b, a] = col
    const af = a / 255
    const i0 = Math.floor(x0)
    const i1 = Math.floor(x1)
    if (i0 === i1) {
      this._blend(i0, row, r, g, b, af * (x1 - x0), out)
      return
    }
    const left = i0 + 1 - x0
    if (left > 1e-9) this._blend(i0, row, r, g, b, af * left, out)
    for (let x = i0 + 1; x < i1; x += 1) this._blend(x, row, r, g, b, af, out)
    const right = x1 - i1
    if (right > 1e-9) this._blend(i1, row, r, g, b, af * right, out)
  }

  /** Filled axis-aligned rectangle. */
  rect(x, y, w, h, col, out = false) {
    const x0 = x * SS
    const x1 = (x + w) * SS
    const y0 = y * SS
    const y1 = (y + h) * SS
    const from = Math.max(0, Math.floor(y0))
    const to = Math.min(this.bh, Math.ceil(y1))
    for (let row = from; row < to; row += 1) this.span(row, x0, x1, col, out)
  }

  /**
   * Filled rounded rectangle. `col` may be a function of the normalised
   * vertical position (0 = top, 1 = bottom) returning [r,g,b,a], which is how
   * the vertical gradients are produced in a single pass.
   */
  roundedRect(x, y, w, h, radius, col, out = false) {
    const colAt = typeof col === 'function' ? col : () => col
    const x0 = x * SS
    const x1 = (x + w) * SS
    const y0 = y * SS
    const y1 = (y + h) * SS
    const hS = y1 - y0
    const rS = Math.max(0, Math.min(radius * SS, (x1 - x0) / 2, hS / 2))
    const from = Math.max(0, Math.floor(y0))
    const to = Math.min(this.bh, Math.ceil(y1))
    for (let row = from; row < to; row += 1) {
      const yc = row + 0.5 - y0
      let inset = 0
      if (yc < rS) {
        const t = rS - yc
        inset = rS - Math.sqrt(Math.max(0, rS * rS - t * t))
      } else if (yc > hS - rS) {
        const t = yc - (hS - rS)
        inset = rS - Math.sqrt(Math.max(0, rS * rS - t * t))
      }
      this.span(row, x0 + inset, x1 - inset, colAt(hS > 0 ? yc / hS : 0), out)
    }
  }

  /**
   * Stroke the inner edge of a rounded rectangle with an annulus of the given
   * thickness. Drawn with source-over only, so it never disturbs the fill
   * underneath (a destination-out "outline" trick would punch a hole in it).
   */
  roundedRectRim(x, y, w, h, radius, thickness, col) {
    const r = Math.max(0, Math.min(radius, Math.min(w, h) / 2))
    const t = Math.max(0, Math.min(thickness, r))
    if (t <= 0 || w <= 0 || h <= 0) return
    const x0 = x
    const y0 = y
    const x1 = x + w
    const y1 = y + h
    // Straight runs between the corner arcs.
    this.rect(x0 + r, y0 + t, w - 2 * r, t, col)
    this.rect(x0 + r, y1 - t, w - 2 * r, t, col)
    this.rect(x0 + t, y0 + r, t, h - 2 * r, col)
    this.rect(x1 - t, y0 + r, t, h - 2 * r, col)
    // Insets keep the corner centres fixed, so the corner arcs are plain
    // annuli centred on the same points as the rectangle's corners.
    const corners = [
      [x0 + r, y0 + r, 180, 270],
      [x1 - r, y0 + r, 270, 360],
      [x1 - r, y1 - r, 0, 90],
      [x0 + r, y1 - r, 90, 180]
    ]
    for (const [cx, cy, a0, a1] of corners) {
      this.polygon(arcPolygon(cx, cy, r, r - t, a0, a1, 14), col)
    }
  }

  /** Filled circle. */
  circle(cx, cy, r, col, out = false) {
    const cxS = cx * SS
    const cyS = cy * SS
    const rS = r * SS
    const from = Math.max(0, Math.ceil(cyS - rS))
    const to = Math.min(this.bh, Math.floor(cyS + rS))
    for (let row = from; row < to; row += 1) {
      const dy = cyS - (row + 0.5)
      const dx = Math.sqrt(Math.max(0, rS * rS - dy * dy))
      this.span(row, cxS - dx, cxS + dx, col, out)
    }
  }

  /** Filled ellipse. */
  ellipse(cx, cy, rx, ry, col, out = false) {
    const cxS = cx * SS
    const cyS = cy * SS
    const rxS = rx * SS
    const ryS = ry * SS
    const from = Math.max(0, Math.ceil(cyS - ryS))
    const to = Math.min(this.bh, Math.floor(cyS + ryS))
    for (let row = from; row < to; row += 1) {
      const dy = (cyS - (row + 0.5)) / ryS
      const dx = rxS * Math.sqrt(Math.max(0, 1 - dy * dy))
      this.span(row, cxS - dx, cxS + dx, col, out)
    }
  }

  /** Stroked circle (annulus). */
  ring(cx, cy, r, thickness, col, out = false) {
    const cxS = cx * SS
    const cyS = cy * SS
    const roS = r * SS
    const riS = Math.max(0, (r - thickness) * SS)
    const from = Math.max(0, Math.ceil(cyS - roS))
    const to = Math.min(this.bh, Math.floor(cyS + roS))
    for (let row = from; row < to; row += 1) {
      const dy = cyS - (row + 0.5)
      const dxo = Math.sqrt(Math.max(0, roS * roS - dy * dy))
      const dxi = Math.sqrt(Math.max(0, riS * riS - dy * dy))
      this.span(row, cxS - dxo, cxS - dxi, col, out)
      this.span(row, cxS + dxi, cxS + dxo, col, out)
    }
  }

  /**
   * Scanline-filled polygon (even-odd), with fractional edge coverage.
   * @param {Array<[number,number]>} points
   */
  polygon(points, col, out = false) {
    const n = points.length
    if (n < 3) return
    const pts = points.map(([px, py]) => [px * SS, py * SS])
    let minY = Infinity
    let maxY = -Infinity
    for (const [, py] of pts) {
      if (py < minY) minY = py
      if (py > maxY) maxY = py
    }
    const from = Math.max(0, Math.floor(minY))
    const to = Math.min(this.bh, Math.ceil(maxY))
    const xs = []
    for (let row = from; row < to; row += 1) {
      const yc = row + 0.5
      xs.length = 0
      for (let i = 0; i < n; i += 1) {
        const [x1, y1] = pts[i]
        const [x2, y2] = pts[(i + 1) % n]
        if ((y1 <= yc && y2 > yc) || (y2 <= yc && y1 > yc)) {
          xs.push(x1 + ((yc - y1) * (x2 - x1)) / (y2 - y1))
        }
      }
      if (xs.length < 2) continue
      xs.sort((a, b) => a - b)
      for (let i = 0; i + 1 < xs.length; i += 2) this.span(row, xs[i], xs[i + 1], col, out)
    }
  }

  /** Box-downsample (premultiplied) to the final RGBA buffer. */
  toRGBA() {
    const out = new Uint8Array(this.w * this.h * 4)
    const { bw, buf } = this
    const samples = SS * SS
    for (let y = 0; y < this.h; y += 1) {
      for (let x = 0; x < this.w; x += 1) {
        let sa = 0
        let sr = 0
        let sg = 0
        let sb = 0
        for (let j = 0; j < SS; j += 1) {
          const rowBase = (y * SS + j) * bw + x * SS
          for (let i = 0; i < SS; i += 1) {
            const o = (rowBase + i) * 4
            const a = buf[o + 3]
            sa += a
            sr += buf[o] * a
            sg += buf[o + 1] * a
            sb += buf[o + 2] * a
          }
        }
        const k = (y * this.w + x) * 4
        if (sa <= 0) continue
        // sr/sg/sb hold sum(colour * alpha) with alpha in 0..255, so the
        // unpremultiplied colour is simply sum(colour*alpha) / sum(alpha).
        out[k] = clamp255(sr / sa)
        out[k + 1] = clamp255(sg / sa)
        out[k + 2] = clamp255(sb / sa)
        out[k + 3] = clamp255(sa / samples)
      }
    }
    return out
  }
}

/* ------------------------------------------------------------------ *
 * Geometry helpers
 * ------------------------------------------------------------------ */

/** Regular n-gon outline as a point list. */
function ngon(cx, cy, r, rotationDeg, n) {
  const points = []
  for (let i = 0; i < n; i += 1) {
    const a = (rotationDeg + (360 / n) * i) * (Math.PI / 180)
    points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
  }
  return points
}

/** Quad covering the segment p0->p1 with the given width. */
function bar(p0, p1, width) {
  const dx = p1[0] - p0[0]
  const dy = p1[1] - p0[1]
  const len = Math.hypot(dx, dy) || 1
  const nx = (-dy / len) * (width / 2)
  const ny = (dx / len) * (width / 2)
  return [
    [p0[0] + nx, p0[1] + ny],
    [p1[0] + nx, p1[1] + ny],
    [p1[0] - nx, p1[1] - ny],
    [p0[0] - nx, p0[1] - ny]
  ]
}

/** Annular sector polygon, angles in degrees (screen coords: 0 = right, 90 = down). */
function arcPolygon(cx, cy, rOuter, rInner, a0deg, a1deg, steps) {
  const a0 = a0deg * (Math.PI / 180)
  const a1 = a1deg * (Math.PI / 180)
  const points = []
  for (let i = 0; i <= steps; i += 1) {
    const a = a0 + ((a1 - a0) * i) / steps
    points.push([cx + rOuter * Math.cos(a), cy + rOuter * Math.sin(a)])
  }
  for (let i = steps; i >= 0; i -= 1) {
    const a = a0 + ((a1 - a0) * i) / steps
    points.push([cx + rInner * Math.cos(a), cy + rInner * Math.sin(a)])
  }
  return points
}

const scaleAbout = (points, cx, cy, k) =>
  points.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k])

/**
 * Scale a `[x, y, w, h, ...]` box about (cx, cy): the box centre is moved
 * outward/inward like a point, and the width/height/radius scale with it, so a
 * glyph primitive grows uniformly when the keyline pass runs at k > 1.
 */
const scaleBox = (box, cx, cy, k) => {
  const [x, y, w, h, ...rest] = box
  const nw = w * k
  const nh = h * k
  return [
    cx + (x + w / 2 - cx) * k - nw / 2,
    cy + (y + h / 2 - cy) * k - nh / 2,
    nw,
    nh,
    ...rest.map((value) => value * k)
  ]
}

/* ------------------------------------------------------------------ *
 * Provider glyphs
 * ------------------------------------------------------------------ */

const GLYPH_CENTRE = [128, 128]

/**
 * Each glyph is `draw(surface, colour, scale)`. Everything is expressed in the
 * 256x256 tile's coordinate space and scaled about the glyph centre, so the
 * same routine renders the soft dark keyline (scale > 1) and the white glyph
 * (scale = 1). Glyphs use only opaque fills, so overlapping strokes never
 * produce seams; `out` punches keep their shape when scaled.
 */
const GLYPHS = {
  // Hexagonal knot ring crossed by a horizontal bar.
  openai(s, col, k) {
    const [cx, cy] = GLYPH_CENTRE
    s.polygon(scaleAbout(ngon(cx, cy, 56, -90, 6), cx, cy, k), col)
    s.polygon(scaleAbout(ngon(cx, cy, 37, -90, 6), cx, cy, k), col, true)
    s.rect(...scaleBox([79.5, 121, 97, 14], cx, cy, k), col)
  },

  // Stylised "A" whose two legs are each drawn as a double stroke.
  anthropic(s, col, k) {
    const c = GLYPH_CENTRE
    const apex = [128, 80]
    const left = [86, 186]
    const right = [170, 186]
    const off = (p, q, d) => {
      const dx = q[0] - p[0]
      const dy = q[1] - p[1]
      const len = Math.hypot(dx, dy) || 1
      return [p[0] + (-dy / len) * d, p[1] + (dx / len) * d]
    }
    const leg = (from, to, sign) => {
      const a = off(from, to, sign * 8.5)
      const b = off(to, to, sign * 8.5)
      s.polygon(scaleAbout(bar(a, b, 7), ...c, k), col)
    }
    leg(apex, left, -1)
    leg(apex, left, 1)
    leg(apex, right, -1)
    leg(apex, right, 1)
    s.rect(...scaleBox([92, 148, 72, 9], ...c, k), col)
  },

  // Four-pointed spark.
  gemini(s, col, k) {
    const c = GLYPH_CENTRE
    const tip = 56
    const inner = 20
    const pts = []
    for (let i = 0; i < 4; i += 1) {
      const a = -90 + 90 * i
      pts.push(...ngon(c[0], c[1], tip, a, 1))
      pts.push(...ngon(c[0], c[1], inner, a + 45, 1))
    }
    s.polygon(scaleAbout(pts, ...c, k), col)
  },

  // Three right-pointing chevrons (wind motif).
  mistral(s, col, k) {
    const c = GLYPH_CENTRE
    const chevron = (x0, y0, w, t) => [
      [x0, y0],
      [x0 + w, y0],
      [x0 + w + t, y0 + t],
      [x0 + w, y0 + 2 * t],
      [x0, y0 + 2 * t],
      [x0 + t, y0 + t]
    ]
    const t = 14
    const total = 3 * 2 * t + 2 * 7
    const top = 128 - total / 2
    s.polygon(scaleAbout(chevron(74, top, 46, t), ...c, k), col)
    s.polygon(scaleAbout(chevron(74, top + 2 * t + 7, 46, t), ...c, k), col)
    s.polygon(scaleAbout(chevron(74, top + 2 * (2 * t + 7), 46, t), ...c, k), col)
  },

  // Lightning bolt.
  groq(s, col, k) {
    const c = GLYPH_CENTRE
    const bolt = [[152, 56], [94, 134], [124, 134], [106, 200], [166, 120], [134, 120]]
    s.polygon(scaleAbout(bolt, ...c, k), col)
  },

  // Whale: body, dorsal fin, tail fluke, eye.
  deepseek(s, col, k) {
    const c = GLYPH_CENTRE
    const sc = (pts) => scaleAbout(pts, ...c, k)
    s.ellipse(120, 134, 46, 36, col)
    s.polygon(sc([[156, 112], [198, 90], [184, 134], [198, 178], [156, 156], [166, 134]]), col)
    s.polygon(sc([[100, 106], [124, 76], [140, 108]]), col)
    s.circle(...scaleAbout([[96, 126]], ...c, k)[0], 5.5 * k, col, true)
  },

  // Bold X.
  xai(s, col, k) {
    const c = GLYPH_CENTRE
    s.polygon(scaleAbout(bar([88, 82], [168, 174], 26), ...c, k), col)
    s.polygon(scaleAbout(bar([168, 82], [88, 174], 26), ...c, k), col)
  },

  // Llama-ish "O" with two ears.
  ollama(s, col, k) {
    const c = GLYPH_CENTRE
    const sc = (pts) => scaleAbout(pts, ...c, k)
    s.roundedRect(...scaleBox([92, 58, 20, 52, 10], ...c, k), col)
    s.roundedRect(...scaleBox([144, 58, 20, 52, 10], ...c, k), col)
    s.ring(128, 142, 42, 15, col)
    s.circle(...sc([[115, 140]])[0], 5.5 * k, col)
    s.circle(...sc([[141, 140]])[0], 5.5 * k, col)
  },

  // Waveform / equaliser bars.
  lmstudio(s, col, k) {
    const c = GLYPH_CENTRE
    const heights = [56, 96, 70, 108, 52]
    heights.forEach((height, index) => {
      const x = 78 + index * 22
      const y = 128 - height / 2
      s.roundedRect(...scaleBox([x, y, 14, height, 7], ...c, k), col)
    })
  },

  // Bold "C": ring with the right side opened.
  custom(s, col, k) {
    const c = GLYPH_CENTRE
    s.ring(128, 128, 52, 22, col)
    s.rect(...scaleBox([128, 110, 64, 36], ...c, k), col, true)
  }
}

/* ------------------------------------------------------------------ *
 * Provider tile
 * ------------------------------------------------------------------ */

/**
 * Tile colour at normalised vertical position `t`: the accent colour, lighter
 * at the top, a soft inner highlight under the top edge, and a gentle shade at
 * the bottom so the white glyph keeps its contrast.
 */
function tileColourAt(accent, t) {
  const top = lighten(accent, 0.13)
  const bottom = darken(accent, 0.2)
  let rgb = mixRgb(top, bottom, t)
  if (t < 0.4) {
    const strength = 0.17 * Math.pow(1 - t / 0.4, 1.5)
    rgb = overRgb(rgb, [255, 255, 255], strength)
  }
  if (t > 0.74) {
    const strength = 0.13 * ((t - 0.74) / 0.26)
    rgb = overRgb(rgb, [0, 0, 0], strength)
  }
  return [...rgb, 255]
}

function drawProviderIcon(accent, glyph) {
  const surface = new Surface(256, 256)
  const inset = 16
  const size = 256 - inset * 2
  surface.roundedRect(inset, inset, size, size, 56, (t) => tileColourAt(accent, t))

  // Soft dark keyline, then the white glyph on top.
  const keyline = [...darken(accent, 0.45), Math.round(0.55 * 255)]
  GLYPHS[glyph](surface, keyline, 1.085)
  GLYPHS[glyph](surface, [255, 255, 255, 255], 1)
  return surface.toRGBA()
}

/* ------------------------------------------------------------------ *
 * BootGuardian shield motif (designed in a 512x512 box)
 * ------------------------------------------------------------------ */

const SHIELD_OUTER = [
  [140, 56], [372, 56],
  [404, 68], [416, 100],
  [416, 180],
  [400, 250], [360, 320], [304, 392], [256, 452],
  [208, 392], [152, 320], [120, 250],
  [96, 180],
  [96, 100], [108, 68]
]

const SHIELD_INNER = [
  [140, 78], [372, 78],
  [398, 88], [408, 112],
  [408, 182],
  [394, 248], [358, 314], [306, 380], [256, 432],
  [206, 380], [154, 314], [118, 248],
  [104, 182],
  [104, 112], [114, 88]
]

const SHIELD_TOP = '#2f6df0'
const SHIELD_BOTTOM = '#22d3ee'

/* ------------------------------------------------------------------ *
 * BootGuardian identity
 * ------------------------------------------------------------------ */

function shieldColourAt(t) {
  const rgb = mixRgb(hexToRgb(SHIELD_TOP), hexToRgb(SHIELD_BOTTOM), t)
  return [...rgb, 255]
}

/**
 * Renders the full BootGuardian motif into a surface of `size` x `size`.
 * @param {number} size
 * @param {{background: 'none'|'square'}} options
 */
function drawBootMotif(size, options) {
  const surface = new Surface(size, size)
  const centre = size / 2

  if (options.background === 'square') {
    const pad = Math.round(size * 0.047)
    const box = size - pad * 2
    const radius = Math.round(box * 0.224)
    surface.roundedRect(pad, pad, box, box, radius, (t) => {
      const base = mixRgb(hexToRgb('#0f1a2e'), hexToRgb('#17253f'), t)
      const sheen = t < 0.5 ? 0.07 * Math.pow(1 - t / 0.5, 1.6) : 0
      const rgb = overRgb(base, [255, 255, 255], sheen)
      return [...rgb, 255]
    })
    // Thin inner rim, stroked on top of the fill so the tile stays opaque.
    const rim = Math.max(1, Math.round(size / 256))
    surface.roundedRectRim(pad, pad, box, box, radius, rim,
      [255, 255, 255, Math.round(0.14 * 255)])
  }

  const motifScale = options.background === 'square' ? 0.88 : 1
  // One design unit of the 512x512 motif, expressed in output pixels. Every
  // motif dimension below is authored in design units and multiplied by this,
  // so the same code renders the 512px logo, the 512px square icon and the
  // 16/32/48/256px ICO entries.
  const unit = (motifScale * size) / 512
  const map = (x, y) => [
    centre + (x - 256) * unit,
    centre + (y - 256) * unit
  ]

  // NB: .map() would hand `map` the array index as its second argument, so the
  // transform is applied explicitly here.
  const outer = SHIELD_OUTER.map(([x, y]) => map(x, y))
  const inner = SHIELD_INNER.map(([x, y]) => map(x, y))
  let minY = Infinity
  let maxY = -Infinity
  for (const [, y] of outer) {
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const shieldSpan = maxY - minY || 1

  // Shield body: a vertical blue -> cyan gradient clipped to the silhouette.
  drawGradientPolygon(surface, outer, shieldSpan, minY, shieldColourAt)
  // Punch the interior so what remains is an outline.
  surface.polygon(inner, [0, 0, 0, 255], true)

  // White checkmark.
  const white = [255, 255, 255, 255]
  surface.polygon(bar(map(206, 220), map(246, 260), 32 * unit), white)
  surface.polygon(bar(map(246, 260), map(320, 184), 32 * unit), white)

  // Power / boot arc. Below 128px it would be a sub-pixel smudge, so it is
  // dropped and the shield plus checkmark carry the size on their own.
  if (size >= 128) {
    const powerCentre = map(256, 352)
    const rOuter = 36 * unit
    const rInner = 23 * unit
    surface.polygon(
      arcPolygon(powerCentre[0], powerCentre[1], rOuter, rInner, 325, 575, 56),
      white
    )
    const barWidth = 20 * unit
    const top = powerCentre[1] - 60 * unit
    const height = (60 + 24) * unit
    surface.rect(powerCentre[0] - barWidth / 2, top, barWidth, height, white)
  }

  return surface.toRGBA()
}

/**
 * Fills a polygon with a vertical gradient. Rows are emitted by the polygon's
 * own scanline conversion, but coloured per output row, which requires driving
 * the rasteriser row by row -- so we re-implement the scanline loop here and
 * reuse Surface.span for the anti-aliased fill.
 */
function drawGradientPolygon(surface, points, span, minY, colourAt) {
  const pts = points.map(([x, y]) => [x * SS, y * SS])
  const n = pts.length
  let lo = Infinity
  let hi = -Infinity
  for (const [, y] of pts) {
    if (y < lo) lo = y
    if (y > hi) hi = y
  }
  const from = Math.max(0, Math.floor(lo))
  const to = Math.min(surface.bh, Math.ceil(hi))
  const xs = []
  for (let row = from; row < to; row += 1) {
    const yc = row + 0.5
    xs.length = 0
    for (let i = 0; i < n; i += 1) {
      const [x1, y1] = pts[i]
      const [x2, y2] = pts[(i + 1) % n]
      if ((y1 <= yc && y2 > yc) || (y2 <= yc && y1 > yc)) {
        xs.push(x1 + ((yc - y1) * (x2 - x1)) / (y2 - y1))
      }
    }
    if (xs.length < 2) continue
    xs.sort((a, b) => a - b)
    const t = Math.max(0, Math.min(1, (yc - minY * SS) / (span * SS)))
    const col = colourAt(t)
    for (let i = 0; i + 1 < xs.length; i += 2) surface.span(row, xs[i], xs[i + 1], col)
  }
}

/* ------------------------------------------------------------------ *
 * Provider accent colours, read from the catalogue
 * ------------------------------------------------------------------ */

function readProviderAccents() {
  const source = readFileSync(join(ROOT, 'src', 'main', 'providers', 'catalog.ts'), 'utf8')
  const found = []
  for (const block of source.matchAll(/\{[^{}]*\}/g)) {
    const id = /id:\s*'([^']+)'/.exec(block[0])
    const accent = /accentColor:\s*'(#[0-9a-fA-F]{3,8})'/.exec(block[0])
    if (id && accent) found.push({ id: id[1], accent: accent[1].toLowerCase() })
  }
  return found
}

const PROVIDER_GLYPH = {
  openai: 'openai',
  anthropic: 'anthropic',
  gemini: 'gemini',
  mistral: 'mistral',
  groq: 'groq',
  deepseek: 'deepseek',
  xai: 'xai',
  ollama: 'ollama',
  lmstudio: 'lmstudio',
  custom: 'custom'
}

/* ------------------------------------------------------------------ *
 * Output
 * ------------------------------------------------------------------ */

function writeFile(absolutePath, buffer) {
  mkdirSync(dirname(absolutePath), { recursive: true })
  writeFileSync(absolutePath, buffer)
  written.push({ path: relative(ROOT, absolutePath), bytes: buffer.length })
}

function main() {
  // Provider marks are not generated: official, separately sourced SVG assets
  // live in src/renderer/assets/providers. Unapproved marks use monograms.
  writeFile(join(BOOT_DIR, 'logo.png'), encodePng(512, 512, drawBootMotif(512, { background: 'none' })))
  writeFile(join(BOOT_DIR, 'icon.png'), encodePng(512, 512, drawBootMotif(512, { background: 'square' })))

  const sizes = [16, 32, 48, 256]
  const ico = encodeIco(sizes.map((size) => ({
    size,
    data: encodePng(size, size, drawBootMotif(size, { background: 'square' }))
  })))
  writeFile(join(BOOT_DIR, 'icon.ico'), ico)

  const width = Math.max(...written.map((entry) => entry.path.length))
  for (const entry of written) {
    console.log('wrote ' + entry.path.padEnd(width) + '  ' + String(entry.bytes).padStart(7) + ' bytes')
  }
  console.log(String.fromCharCode(10) + written.length + ' BootGuardian identity files written')
}

main()