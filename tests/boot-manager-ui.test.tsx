import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BootManagerView } from '../src/renderer/components/BootManagerView'

describe('BootManagerView', () => {
  it('presents the native UEFI direction without GRUB controls', () => {
    const html = renderToStaticMarkup(React.createElement(BootManagerView))
    expect(html).toContain('Boot Guardian UEFI')
    expect(html).toContain('BOOTX64.EFI')
    expect(html).toContain('independente do GRUB')
    expect(html).toContain('Secure Boot')
    expect(html).toContain('não altera a ordem de inicialização')
    expect(html).not.toContain('Preparar inicialização por ISO')
    expect(html).not.toContain('Gerar prévia do menu')
  })
})
