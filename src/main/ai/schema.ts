import { z } from 'zod'

export const platformSchema = z.enum(['linux', 'darwin', 'win32'])
export const riskSchema = z.enum(['low', 'medium', 'high', 'critical'])

export const proposedCommandSchema = z.object({
  id: z.string().min(1).max(120),
  actionId: z.string().min(1).max(120),
  label: z.string().min(1).max(300),
  platform: z.union([platformSchema, z.literal('any')]),
  command: z.string().min(1).max(4000),
  shell: z.enum(['bash', 'powershell']).optional(),
  requiresAdmin: z.boolean(),
  risk: riskSchema,
  explanation: z.string().min(1).max(4000),
  rollback: z.string().max(4000).optional(),
  dryRunCommand: z.string().max(4000).optional()
})

export const repairActionSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(300),
  description: z.string().min(1).max(6000),
  risk: riskSchema,
  requiresAdmin: z.boolean(),
  rollback: z.string().max(4000).optional(),
  commandIds: z.array(z.string()).max(50)
})

export const findingSchema = z.object({
  title: z.string().min(1).max(300),
  evidence: z.string().min(1).max(8000),
  explanation: z.string().min(1).max(8000),
  confidence: z.number().min(0).max(1)
})

export const rootCauseSchema = z.object({
  title: z.string().min(1).max(300),
  likelihood: z.number().min(0).max(1),
  explanation: z.string().min(1).max(8000)
})

export const aiRepairPlanSchema = z
  .object({
    schemaVersion: z.literal(1),
    summary: z.string().min(1).max(8000),
    severity: z.enum(['info', 'warning', 'critical']),
    disclaimer: z.string().min(1).max(4000),
    findings: z.array(findingSchema).max(50),
    rootCauses: z.array(rootCauseSchema).max(30),
    actions: z.array(repairActionSchema).max(30),
    commands: z.array(proposedCommandSchema).max(100),
    questions: z.array(z.string().max(2000)).max(30)
  })
  .superRefine((plan, ctx) => {
    const commandIds = new Set<string>()
    for (const command of plan.commands) {
      if (commandIds.has(command.id)) {
        ctx.addIssue({ code: 'custom', message: `Duplicate command id: ${command.id}` })
      }
      commandIds.add(command.id)
    }
    for (const action of plan.actions) {
      for (const commandId of action.commandIds) {
        if (!commandIds.has(commandId)) {
          ctx.addIssue({ code: 'custom', message: `Action ${action.id} references missing command ${commandId}` })
        }
      }
    }
  })

export const providerInputSchema = z.object({
  id: z.string().min(1).max(120).optional(),
  name: z.string().min(1).max(120),
  kind: z.enum(['anthropic', 'openai-compatible', 'gemini', 'custom-openai-compatible']),
  baseUrl: z.string().url().max(1000).optional().or(z.literal('')),
  model: z.string().min(1).max(200),
  apiKey: z.string().max(4000).optional(),
  isLocal: z.boolean().optional(),
  notes: z.string().max(2000).optional()
})

export const commandRunRequestSchema = z.object({
  planId: z.string().uuid(),
  approvedCommandIds: z.array(z.string().min(1)).max(100),
  allowCritical: z.boolean()
})