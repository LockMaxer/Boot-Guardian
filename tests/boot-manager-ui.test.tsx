import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BootManagerView } from '../src/renderer/components/BootManagerView'

describe('BootManagerView', () => {
  it('renders the read-only boot inspector and GRUB preview workflow', () => {
    const html = renderToStaticMarkup(React.createElement(BootManagerView))
    expect(html).toContain('Boot Manager')
    expect(html).toContain('GRUB ISO menu builder')
    expect(html).toContain('Secure Boot enabled')
    expect(html).toContain('Preview only')
    expect(html).toContain('does not write')
  })
})
