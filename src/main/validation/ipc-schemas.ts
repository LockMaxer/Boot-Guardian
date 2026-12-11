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

/**
 * The diagnostic bundle, validated at the IPC boundary.
 *
 * The bundle is produced by our own redactor, but it still crosses an
 * untrusted boundary: a compromised renderer controls both its content and its
 * size, and the whole thing is stringified into the outbound prompt. Accepting
 * an untyped record meant an untrusted renderer could (a) assert
 * `redacted: true` over unredacted data, (b) claim a `schemaVersion` main never
 * produced, and (c) attach an unbounded object and spend the user's tokens on
 * it. So the shape is checked here, and the redaction flag is not taken on
 * trust — see `ipc.ts`, which re-runs the redactor over the sections.
 */
/**
 * One captured command result.
 *
 * This mirrors `CommandCapture` field for field, and the match is the point.
 * `redactBundle` calls `redactText(capture.stdout, …)`, which does
 * `text.split(homedir)` — so an untyped array let a non-string `stdout` through
 * and the main process threw a `TypeError` before any network call. Typing the
 * fields closes that hole: the schema can no longer admit a value the redactor
 * cannot handle.
 *
 * Every text field is bounded too. Bounding only the *count* of captures left
 * the payload that actually dominates a bundle's size unbounded, so the
 * "unbounded object" protection described above did not cover it. `exec.ts`
 * caps a single stream at 512 KiB (`MAX_OUTPUT_CHARS`) plus a truncation
 * notice, which is where these ceilings come from.
 */
const commandCaptureSchema = z
  .object({
    command: boundedString(4000),
    stdout: boundedString(600_000),
    stderr: boundedString(600_000),
    exitCode: z.number().int().nullable(),
    timedOut: z.boolean(),
    durationMs: z.number().min(0).max(86_400_000)
  })
  .strict()

const diagnosticSectionSchema = z.object({
  name: boundedString(200),
  platform: z.enum(['linux', 'darwin', 'win32', 'all']),
  readOnly: z.literal(true),
  captures: z.array(commandCaptureSchema).max(200),
  files: z.record(boundedString(400), boundedString(200_000)).optional(),
  notes: z.array(boundedString(4000)).max(100).optional()
})

export const diagnosticBundleSchema = z
  .object({
    schemaVersion: z.literal(1),
    collectedAt: boundedString(64),
    platform: z.enum(['linux', 'darwin', 'win32']),
    arch: boundedString(64),
    osRelease: boundedString(200),
    hostname: boundedString(200),
    username: boundedString(200),
    homedir: boundedString(1000),
    redacted: z.boolean(),
    sections: z.array(diagnosticSectionSchema).max(50),
    summary: z.object({
      bootLoaderHint: boundedString(2000),
      failedServices: z.array(boundedString(500)).max(100).optional(),
      recentErrors: z.array(boundedString(2000)).max(100).optional()
    })
  })
  .strict()

export const analyzeSchema = z.object({
  providerId: boundedString(120),
  bundle: diagnosticBundleSchema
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


export const grubConfigSchema = z.object({
  input: z.object({
    distro: z.enum(['mint', 'zorin', 'ubuntu', 'debian', 'custom']),
    isoPath: z.string().min(1).max(240),
    title: z.string().max(100).optional()
  }).strict(),
  secureBootEnabled: z.boolean()
}).strict()
