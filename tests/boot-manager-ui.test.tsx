import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BootManagerView } from '../src/renderer/components/BootManagerView'

describe('BootManagerView', () => {
  it('renders the read-only boot inspector and GRUB preview workflow', () => {
    const html = renderToStaticMarkup(React.createElement(BootManagerView))
    expect(html).toContain('Boot Manager')
    expect(html).toContain('Gerador de menu GRUB para ISO')
    expect(html).toContain('Secure Boot habilitado')
    expect(html).toContain('Somente prévia')
    expect(html).toContain('Não grava em partições EFI')
  })
})
