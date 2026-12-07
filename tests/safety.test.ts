import { describe, it, expect } from 'vitest'
import { assessCommand, authorizeCommands, commandFingerprint } from '../src/main/commands/safety'
import type { ProposedCommand, AiRepairPlan } from '../src/shared/types'

function makeCmd(overrides: Partial<ProposedCommand> = {}): ProposedCommand {
  return {
    id: 'c1',
    actionId: 'a1',
    label: 'Test command',
    platform: 'linux',
    command: 'lsblk',
    requiresAdmin: false,
    risk: 'low',
    explanation: 'List block devices',
    ...overrides
  }
}

describe('assessCommand', () => {
  it('allows a safe read-only command', () => {
    expect(assessCommand(makeCmd()).allowed).toBe(true)
  })

  it('blocks rm -rf /', () => {
    expect(assessCommand(makeCmd({ command: 'rm -rf /' })).allowed).toBe(false)
  })

  it('blocks dd to device', () => {
    expect(assessCommand(makeCmd({ command: 'dd if=/dev/zero of=/dev/sda' })).allowed).toBe(false)
  })

  it('blocks mkfs', () => {
    expect(assessCommand(makeCmd({ command: 'mkfs.ext4 /dev/sda1' })).allowed).toBe(false)
  })

  it('blocks bcdedit without /enum', () => {
    expect(assessCommand(makeCmd({ command: 'bcdedit /set {current} safeboot minimal' })).allowed).toBe(false)
  })

  it('allows bcdedit /enum', () => {
    expect(assessCommand(makeCmd({ command: 'bcdedit /enum firmware' })).allowed).toBe(true)
  })

  it('blocks shutdown', () => {
    expect(assessCommand(makeCmd({ command: 'shutdown /r /t 0' })).allowed).toBe(false)
  })

  it('blocks csrutil disable', () => {
    expect(assessCommand(makeCmd({ command: 'csrutil disable' })).allowed).toBe(false)
  })

  it('produces a stable fingerprint', () => {
    const cmd = makeCmd()
    expect(commandFingerprint(cmd)).toBe(commandFingerprint(cmd))
  })
})

describe('authorizeCommands', () => {
  const plan: AiRepairPlan = {
    schemaVersion: 1,
    summary: 'test',
    severity: 'warning',
    disclaimer: 'test',
    findings: [],
    rootCauses: [],
    actions: [],
    commands: [makeCmd({ id: 'c1' }), makeCmd({ id: 'c2', risk: 'critical', command: 'grub-install /dev/sda' })],
    questions: []
  }

  it('denies unapproved commands', () => {
    const { approved, denied } = authorizeCommands(plan, [], false, 'linux')
    expect(approved.length).toBe(0)
    expect(denied.length).toBe(2)
  })

  it('approves explicitly approved safe command', () => {
    const { approved } = authorizeCommands(plan, ['c1'], false, 'linux')
    expect(approved.map((c) => c.id)).toContain('c1')
  })

  it('blocks critical without allowCritical flag', () => {
    const { approved, denied } = authorizeCommands(plan, ['c2'], false, 'linux')
    expect(approved.length).toBe(0)
    expect(denied.some(({ reason }) => /critical/i.test(reason))).toBe(true)
  })
})
