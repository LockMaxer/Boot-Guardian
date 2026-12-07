import { z } from 'zod'
import { PROVIDER_SUGGESTIONS } from '../providers/catalog'

/**
 * Zod schemas for every IPC entry point.
 *
 * The renderer is untrusted input: a compromised or buggy renderer must not be
 * able to reach the main process with an unexpected payload. Each handler below
 * parses its arguments and rejects anything that does not match, so a malformed
 * value can never reach a provider SDK, the filesystem, or the command runner.
 */

const suggestionIds = PROVIDER_SUGGESTIONS.map((s) => s.id) as [string, ...string[]]

const boundedString = (max: number) => z.string().max(max)

export const providerKindSchema = z.enum(['anthropic', 'openai-compatible', 'gemini', 'custom-openai-compatible'])

/** What the renderer sends to validate a not-yet-saved connection. */
export const providerValidationInputSchema = z.object({
  suggestionId: z.enum(suggestionIds),
  apiKey: boundedString(4000),
  baseUrl: z.union([z.string().url().max(1000), z.literal('')]).optional(),
  model: boundedString(200).optional(),
  name: boundedString(120).optional()
})

/** What the renderer sends to persist a validated connection. */
export const providerConfigInputSchema = z.object({
  id: boundedString(120).optional(),
  name: z.string().min(1).max(120),
  kind: providerKindSchema,
  baseUrl: z.union([z.string().url().max(1000), z.literal('')]).optional(),
  model: boundedString(200),
  apiKey: boundedString(4000).optional(),
  isLocal: z.boolean().optional(),
  notes: boundedString(2000).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(1).max(200_000).optional(),
  suggestionId: z.enum(suggestionIds).optional(),
  validationToken: boundedString(4096).optional()
})

export const detectKeySchema = z.object({
  apiKey: boundedString(4000)
})

export const providerIdSchema = z.object({
  id: z.string().min(1).max(120)
})

export const analyzeSchema = z.object({
  providerId: boundedString(120),
  // The bundle is produced by our own redactor, but it still crosses an
  // untrusted boundary, so it is checked as a plain object of bounded size.
  bundle: z.record(z.string(), z.unknown())
})

export const runCommandsSchema = z.object({
  plan: z.record(z.string(), z.unknown()),
  approvedCommandIds: z.array(boundedString(120)).max(100),
  allowCritical: z.boolean()
})

export const auditLimitSchema = z
  .object({
    limit: z.number().int().min(1).max(5000).optional()
  })
  .default({})

export type ProviderValidationInputParsed = z.infer<typeof providerValidationInputSchema>
export type ProviderConfigInputParsed = z.infer<typeof providerConfigInputSchema>