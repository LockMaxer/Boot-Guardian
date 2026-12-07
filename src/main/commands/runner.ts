import { runCapture, runShell } from '../exec'
import type { AiRepairPlan, CommandCapture, CommandRunResult, PlatformId, ProposedCommand } from '../../shared/types'
import { authorizeCommands, commandFingerprint } from './safety'

function appleScriptString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function powerShellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

async function runElevated(command: ProposedCommand, platform: PlatformId): Promise<CommandCapture> {
  if (platform === 'linux') {
    const pkexec = await runCapture('/bin/sh', ['-c', 'command -v pkexec'], { timeoutMs: 5_000 })
    if (pkexec.exitCode !== 0 || !pkexec.stdout.trim()) {
      return {
        command: command.command,
        stdout: '',
        stderr: 'This command needs administrator privileges, but pkexec was not found. Copy the command and run it with sudo in a terminal after reviewing it.',
        exitCode: null,
        timedOut: false,
        durationMs: 0
      }
    }
    return runCapture('pkexec', ['/bin/sh', '-c', command.command], { timeoutMs: 180_000 })
  }

  if (platform === 'darwin') {
    return runCapture(
      'osascript',
      ['-e', `do shell script ${appleScriptString(command.command)} with administrator privileges`],
      { timeoutMs: 180_000 }
    )
  }

  const script = [
    "$ErrorActionPreference = 'Continue'",
    "$out = Join-Path ([System.IO.Path]::GetTempPath()) 'bootguardian-elevated-output.txt'",
    `if (Test-Path $out) { Remove-Item $out -Force }`,
    `$inner = ${powerShellSingleQuote(command.command)} + ' *> "' + $out + '"'`,
    "Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-Command',$inner) -Verb RunAs -Wait",
    'if (Test-Path $out) { Get-Content -Path $out -Raw; Remove-Item $out -Force }'
  ].join('; ')
  return runCapture('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    timeoutMs: 180_000
  })
}

export async function executeProposedCommand(command: ProposedCommand, platform: PlatformId): Promise<CommandCapture> {
  if (command.requiresAdmin) return runElevated(command, platform)
  return runShell(command.command, command.shell ?? (platform === 'win32' ? 'powershell' : 'bash'), 180_000)
}

export interface AuditSink {
  append: (entry: Record<string, unknown>) => Promise<void>
}

export async function runApprovedCommands(
  plan: AiRepairPlan,
  planId: string,
  approvedCommandIds: string[],
  allowCritical: boolean,
  platform: PlatformId,
  audit: AuditSink
): Promise<CommandRunResult[]> {
  const { approved, denied } = authorizeCommands(plan, approvedCommandIds, allowCritical, platform)
  const results: CommandRunResult[] = denied.map(({ command, reason }) => ({
    commandId: command.id,
    approved: false,
    skippedReason: reason,
    elevated: command.requiresAdmin
  }))

  for (const command of approved) {
    const fingerprint = commandFingerprint(command)
    await audit.append({
      type: 'command-approved',
      timestamp: new Date().toISOString(),
      planId,
      commandId: command.id,
      fingerprint,
      risk: command.risk,
      requiresAdmin: command.requiresAdmin,
      command: command.command
    })
    const capture = await executeProposedCommand(command, platform)
    await audit.append({
      type: 'command-finished',
      timestamp: new Date().toISOString(),
      planId,
      commandId: command.id,
      fingerprint,
      exitCode: capture.exitCode,
      timedOut: capture.timedOut,
      durationMs: capture.durationMs
    })
    results.push({ commandId: command.id, approved: true, capture, elevated: command.requiresAdmin })
  }

  return results
}