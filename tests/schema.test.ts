import { describe, it, expect } from 'vitest'
import { aiRepairPlanSchema } from '../src/main/ai/schema'

const validPlan = {
  schemaVersion: 1 as const,
  summary: 'Test plan',
  severity: 'warning' as const,
  disclaimer: 'This is a test.',
  findings: [{ title: 'F', evidence: 'e', explanation: 'x', confidence: 0.8 }],
  rootCauses: [{ title: 'RC', likelihood: 0.9, explanation: 'test' }],
  actions: [],
  commands: [],
  questions: ['Did you recently update?']
}

describe('aiRepairPlanSchema', () => {
  it('accepts a valid plan', () => {
    expect(() => aiRepairPlanSchema.parse(validPlan)).not.toThrow()
  })

  it('rejects missing schemaVersion', () => {
    const { schemaVersion: _, ...noVersion } = validPlan
    expect(() => aiRepairPlanSchema.parse(noVersion)).toThrow()
  })

  it('rejects unknown severity', () => {
    expect(() => aiRepairPlanSchema.parse({ ...validPlan, severity: 'fatal' })).toThrow()
  })

  it('rejects command with duplicate id', () => {
    const cmd = {
      id: 'c1', actionId: 'a1', label: 'L', platform: 'linux',
      command: 'lsblk', requiresAdmin: false, risk: 'low', explanation: 'x'
    }
    const plan = { ...validPlan, commands: [cmd, cmd] }
    expect(() => aiRepairPlanSchema.parse(plan)).toThrow()
  })

  it('rejects action referencing missing command', () => {
    const plan = {
      ...validPlan,
      actions: [{ id: 'a1', title: 'T', description: 'd', risk: 'low', requiresAdmin: false, commandIds: ['missing'] }]
    }
    expect(() => aiRepairPlanSchema.parse(plan)).toThrow()
  })
})
