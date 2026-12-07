import { describe, it, expect } from 'vitest'
import { redactBundle } from '../src/main/diagnostics/redact'
import type { DiagnosticBundle } from '../src/shared/types'

const sample: DiagnosticBundle = {
  schemaVersion: 1,
  collectedAt: '2026-01-01T00:00:00Z',
  platform: 'linux',
  arch: 'x64',
  osRelease: 'Ubuntu 24.04',
  hostname: 'testhost',
  username: 'testuser',
  homedir: '/home/testuser',
  redacted: false,
  sections: [{
    name: 'test',
    platform: 'linux',
    readOnly: true,
    captures: [{
      command: 'cat /proc/cmdline',
      stdout: 'BOOT_IMAGE=/vmlinuz root=UUID=abc-123 sk-secretkey12345 password=hunter2',
      stderr: '',
      exitCode: 0,
      timedOut: false,
      durationMs: 10
    }]
  }],
  summary: { bootLoaderHint: 'grub' }
}

describe('redactBundle', () => {
  it('redacts username, hostname, homedir', () => {
    const out = redactBundle(sample)
    expect(out.username).toBe('<user>')
    expect(out.hostname).toBe('<host>')
    expect(out.homedir).toBe('<home>')
    expect(out.redacted).toBe(true)
  })

  it('redacts api keys in stdout', () => {
    const out = redactBundle(sample)
    const stdout = out.sections[0]!.captures[0]!.stdout
    expect(stdout).not.toContain('sk-secretkey12345')
    expect(stdout).toContain('<redacted-api-key>')
  })

  it('redacts password assignments', () => {
    const out = redactBundle(sample)
    const stdout = out.sections[0]!.captures[0]!.stdout
    expect(stdout).not.toContain('hunter2')
    expect(stdout).toContain('password=<redacted>')
  })

  it('does not mutate the original bundle', () => {
    redactBundle(sample)
    expect(sample.username).toBe('testuser')
  })
})
