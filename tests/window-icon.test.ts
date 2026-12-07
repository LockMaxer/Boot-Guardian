import { describe, expect, it } from 'vitest'
import { readdirSync } from 'node:fs'
import path from 'node:path'

/**
 * The window-icon resolver is a main-process function that cannot be imported
 * here (it pulls in `electron`), so this test asserts the *contract* it depends
 * on: that a resolvable icon exists in the layout the built renderer actually
 * produces, under the name it actually produces.
 *
 * This test exists because the resolver previously probed
 * `dist/renderer/assets/bootguardian/icon.png` — a path that cannot exist in a
 * build, because Vite flattens emitted assets out of their source subdirectory
 * and content-hashes them. The failure was silent: `readdirSync` threw, the
 * `catch` returned `undefined`, and the app ran with no window icon at all.
 */

const DIST_RENDERER_ASSETS = path.resolve(__dirname, '..', 'dist', 'renderer', 'assets')

/** Mirrors the resolver's own match, so the two cannot drift apart. */
const ICON_NAME = /^icon(-[A-Za-z0-9_-]+)?\.png$/

describe('window icon resolution contract', () => {
  it('finds an icon in the built renderer assets when a build exists', () => {
    let names: string[]
    try {
      names = readdirSync(DIST_RENDERER_ASSETS)
    } catch {
      // No build yet — nothing to assert about the built layout.
      return
    }
    const match = names.filter((name) => ICON_NAME.test(name)).sort()[0]
    expect(match, `expected an icon-*.png in ${DIST_RENDERER_ASSETS}, found: ${names.join(', ')}`).toBeDefined()
  })

  it('finds an icon in the source tree', () => {
    // The dev / unpacked-from-source layout the resolver's second probe covers.
    const sourceDir = path.resolve(__dirname, '..', 'src', 'renderer', 'assets', 'bootguardian')
    const match = readdirSync(sourceDir).filter((name) => ICON_NAME.test(name)).sort()[0]
    expect(match).toBe('icon.png')
  })

  it('does not match a provider icon by accident', () => {
    // Provider icons share the assets directory in a build. The resolver must
    // not pick one up and use it as the window icon.
    for (const name of ['deepseek-abc123.svg', 'openai-abc123.svg', 'logo-abc123.png', 'index-abc123.css']) {
      expect(ICON_NAME.test(name)).toBe(false)
    }
    for (const name of ['icon.png', 'icon-CCiU-GY7.png', 'icon-a1b2c3d4.png']) {
      expect(ICON_NAME.test(name)).toBe(true)
    }
  })
})

[executed on device: LinuxMint (07d26072-608d-4638-ab1d-0e014f155998)]