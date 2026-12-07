import type { AiRepairPlan } from '../../shared/types'
import { aiRepairPlanSchema } from './schema'

function candidates(text: string): string[] {
  const trimmed = text.trim()
  const values = [trimmed]
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced?.[1]) values.push(fenced[1].trim())
  const firstBrace = trimmed.indexOf('{')
  const lastBrace = trimmed.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) values.push(trimmed.slice(firstBrace, lastBrace + 1))
  return [...new Set(values)]
}

export function parseRepairPlan(text: string): AiRepairPlan {
  const errors: string[] = []
  for (const candidate of candidates(text)) {
    try {
      const parsed = JSON.parse(candidate) as unknown
      return aiRepairPlanSchema.parse(parsed)
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }
  throw new Error(`AI response was not a valid repair plan: ${errors.at(-1) ?? 'unknown parse error'}`)
}