import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BootManagerView } from '../src/renderer/components/BootManagerView'

describe('BootManagerView', () => {
  it('shows the localized boot overview and safe GRUB preview workflow', () => {
    const html = renderToStaticMarkup(React.createElement(BootManagerView))
    expect(html).toContain('Boot Manager')
    expect(html).toContain('Como está a inicialização')
    expect(html).toContain('Preparar inicialização por ISO')
    expect(html).toContain('Está ativado')
    expect(html).toContain('Prévia')
    expect(html).toContain('não grava em partições EFI')
  })
})
