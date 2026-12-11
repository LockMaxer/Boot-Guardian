import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import App from '../src/renderer/App'

describe('App navigation architecture', () => {
  it('keeps the primary navigation to five clear destinations', () => {
    const html = renderToStaticMarkup(React.createElement(App))
    expect(html).toContain('Visão geral')
    expect(html).toContain('Boot Manager')
    expect(html).toContain('Diagnóstico')
    expect(html).toContain('Ferramentas')
    expect(html).toContain('Configurações')
    expect(html).not.toContain('AI Providers')
    expect(html).not.toContain('USB &amp; Drives')
    expect(html).not.toContain('Audit Log')
  })

  it('starts on the overview instead of a secondary utility page', () => {
    const html = renderToStaticMarkup(React.createElement(App))
    expect(html).toContain('CENTRAL DE CONTROLE')
    expect(html).toContain('Seu sistema.')
  })
})
