import { createHash } from 'node:crypto'
import type { AiRepairPlan, PlatformId, ProposedCommand } from '../../shared/types'

interface BlockRule {
  pattern: RegExp
  reason: string
}

const BLOCK_RULES: BlockRule[] = [
  { pattern: /\brm\s+[^\n|;]*\s\/(?:\s|$)/i, reason: 'Recursive or forced deletion from filesystem root is forbidden.' },
  { pattern: /\bdd\b[^\n|;]*\bof=\/dev\//i, reason: 'Raw writes to block devices are forbidden.' },
  { pattern: /\bmkfs(?:\.[a-z0-9]+)?\b/i, reason: 'Filesystem formatting is forbidden.' },
  { pattern: /\b(diskpart|format|fdisk|sfdisk|parted)\b/i, reason: 'Interactive partition or format tools are not allowed in AI repair plans.' },
  { pattern: /\bcsrutil\s+(enable|disable)/i, reason: 'Changing macOS System Integrity Protection is forbidden.' },
  { pattern: /\bnvram\b[^\n|;]*(?:=|\s-d\s|\s-c(?:\s|$))/i, reason: 'NVRAM writes or deletes are forbidden.' },
  { pattern: /\bbcdedit\b(?![^\n|;]*\/enum)/i, reason: 'BCD mutations are blocked; use bcdedit /enum for verification.' },
  { pattern: /\befibootmgr\b(?![^\n|;]*(?:-v|--verbose)?\s*$)/i, reason: 'EFI boot-entry mutations are blocked in this version.' },
  { pattern: /\bdiskutil\s+(erase|partition|apfs\s+delete|unmountDisk)/i, reason: 'Destructive diskutil operations are forbidden.' },
  { pattern: /\b(shutdown|reboot|poweroff|halt)\b/i, reason: 'Reboot and shutdown commands are not run by the app.' },
  { pattern: />\s*\/dev\//, reason: 'Shell redirection to a device is forbidden.' },
  { pattern: /\bchmod\s+-R\s+777\s+\//i, reason: 'Recursive world-writable permissions on root are forbidden.' }
]

export function commandFingerprint(command: ProposedCommand): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        id: command.id,
        command: command.command,
        platform: command.platform,
        requiresAdmin: command.requiresAdmin,
        risk: command.risk
      })
    )
    .digest('hex')
}

export function assessCommand(command: ProposedCommand): { allowed: boolean; reasons: string[] } {
  const reasons: string[] = []
  if (command.command.includes('\0')) reasons.push('NUL bytes are not allowed.')
  if (command.command.length > 4000) reasons.push('Command is too long.')
  for (const rule of BLOCK_RULES) {
    if (rule.pattern.test(command.command)) reasons.push(rule.reason)
  }
  return { allowed: reasons.length === 0, reasons }
}

export function authorizeCommands(
  plan: AiRepairPlan,
  approvedCommandIds: string[],
  allowCritical: boolean,
  platform: PlatformId
): { approved: ProposedCommand[]; denied: Array<{ command: ProposedCommand; reason: string }> } {
  const approvedIds = new Set(approvedCommandIds)
  const approved: ProposedCommand[] = []
  const denied: Array<{ command: ProposedCommand; reason: string }> = []

  for (const command of plan.commands) {
    if (!approvedIds.has(command.id)) {
      denied.push({ command, reason: 'Not explicitly approved.' })
      continue
    }
    if (command.platform !== 'any' && command.platform !== platform) {
      denied.push({ command, reason: `Command targets ${command.platform}, but this machine is ${platform}.` })
      continue
    }
    if (command.risk === 'critical' && !allowCritical) {
      denied.push({ command, reason: 'Critical-risk commands require the separate critical-risk confirmation.' })
      continue
    }
    const assessment = assessCommand(command)
    if (!assessment.allowed) {
      denied.push({ command, reason: assessment.reasons.join(' ') })
      continue
    }
    approved.push(command)
  }

  return { approved, denied }
}