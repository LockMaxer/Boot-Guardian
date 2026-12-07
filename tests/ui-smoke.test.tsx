import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { DiagnosticBundle, PublicProviderConfig } from '../src/shared/types'
import { DiagnosticsWorkflow } from '../src/renderer/components/DiagnosticsWorkflow'

/**
 * Render smoke tests for the diagnostics workflow.
 *
 * There is no display on the machine that builds this, so the GUI can never be
 * launched here. Rendering to static markup is the only way to prove the
 * component actually mounts and shows what it should — a bad prop, a missing
 * field, or a crash on an empty provider list would otherwise ship unseen.
 *
 * `useEffect` does not run under `renderToStaticMarkup`, so every input is
 * passed in as a prop and nothing is fetched.
 */

const BUNDLE: DiagnosticBundle = {
  schemaVersion: 1,
  collectedAt: '2026-12-07T00:00:00.000Z',
  platform: 'linux',
  arch: 'x64',
  osRelease: '6.8.0',
  hostname: '<host>',
  username: '<user>',
  homedir: '<home>',
  redacted: true,
  sections: [
    { name: 'lsblk', platform: 'linux', readOnly: true, captures: [] },
    { name: 'efibootmgr', platform: 'linux', readOnly: true, captures: [] }
  ],
  summary: { bootLoaderHint: 'grub' }
}

function provider(overrides: Partial<PublicProviderConfig> = {}): PublicProviderConfig {
  return {
    id: 'p1',
    name: 'Anthropic',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-5',
    hasApiKey: true,
    state: 'connected',
    models: [],
    ...overrides
  }
}

function render(overrides: Partial<React.ComponentProps<typeof DiagnosticsWorkflow>> = {}): string {
  const props: React.ComponentProps<typeof DiagnosticsWorkflow> = {
    providers: [],
    selected: undefined,
    selectedUsable: false,
    selectedProvider: '',
    bundle: null,
    phase: 'idle',
    busy: false,
    onCollect: () => {},
    onAnalyze: () => {},
    onSelectProvider: () => {},
    onRefreshProviders: () => {},
    ...overrides
  }
  return renderToStaticMarkup(React.createElement(DiagnosticsWorkflow, props))
}

describe('DiagnosticsWorkflow — no validated connection', () => {
  it('shows the API setup instead of the collect button', () => {
    const html = render()
    expect(html).toContain('A working AI connection is required first')
    // React escapes the ampersand in static markup.
    expect(html).toContain('Diagnostics &amp; Repair Plan')
    // No collect affordance exists at all until a connection validates.
    expect(html).not.toContain('Collect Diagnostics')
    expect(html).not.toContain('Generate Repair Plan')
  })

  it('mounts the provider wizard so a key can be pasted and validated', () => {
    const html = render({ providers: [], selected: undefined, selectedUsable: false })
    // ProviderSettings renders the "suggestions are recipes" notice.
    expect(html).toContain('Suggestions are recipes')
  })

  it('does not show a collect button for a connection that failed validation', () => {
    const bad = provider({ state: 'invalid_key' })
    const html = render({ providers: [bad], selected: bad, selectedUsable: false })
    expect(html).not.toContain('Collect Diagnostics')
  })
})

describe('DiagnosticsWorkflow — validated connection', () => {
  const connected = provider()

  it('shows the collect button and not the API setup', () => {
    const html = render({
      providers: [connected],
      selected: connected,
      selectedUsable: true
    })
    expect(html).toContain('Collect Diagnostics')
    expect(html).not.toContain('A working AI connection is required first')
  })

  it('hides the plan step until a bundle exists', () => {
    const html = render({ providers: [connected], selected: connected, selectedUsable: true })
    expect(html).not.toContain('Generate Repair Plan')
  })

  it('shows only a summary once collected — never the raw collector output', () => {
    const html = render({
      providers: [connected],
      selected: connected,
      selectedUsable: true,
      bundle: BUNDLE
    })
    // The summary is there.
    expect(html).toContain('Sections:')
    expect(html).toContain('Redacted:')
    expect(html).toContain('Diagnostics &amp; Repair Plan')
    // The raw command dump is gone: no section cards, no stdout, no capture rows.
    expect(html).not.toContain('section-card')
    expect(html).not.toContain('capture-cmd')
    expect(html).not.toContain('lsblk</summary>')
    expect(html).not.toContain('$ ')
  })

  it('offers only validated connections in the provider picker', () => {
    const bad = provider({ id: 'p2', name: 'Broken', state: 'invalid_key' })
    const html = render({
      providers: [connected, bad],
      selected: connected,
      selectedUsable: true,
      bundle: BUNDLE
    })
    expect(html).toContain('Anthropic')
    expect(html).not.toContain('Broken')
  })

  it('renders with no matched selected provider without crashing', () => {
    // `selectedProvider` can outlive the provider list after a delete.
    const html = render({
      providers: [connected],
      selected: undefined,
      selectedUsable: true,
      selectedProvider: 'gone',
      bundle: BUNDLE
    })
    expect(html).toContain('Diagnostics &amp; Repair Plan')
  })
})