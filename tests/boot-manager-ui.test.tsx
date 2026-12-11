import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BootManagerView } from '../src/renderer/components/BootManagerView'

describe('BootManagerView', () => {
  it('presents the native UEFI direction without GRUB controls', () => {
    const html = renderToStaticMarkup(React.createElement(BootManagerView))
    expect(html).toContain('Guardian EXP')
    expect(html).toContain('GuardianEXP.efi')
    expect(html).toContain('Carregador próprio')
    expect(html).not.toContain('GRUB')
    expect(html).toContain('Secure Boot')
    expect(html).toContain('Alterações no firmware')
    expect(html).not.toContain('Preparar inicialização por ISO')
    expect(html).not.toContain('Gerar prévia do menu')
  })
})

[executed on device: LinuxMint (07d26072-608d-4638-ab1d-0e014f155998)]