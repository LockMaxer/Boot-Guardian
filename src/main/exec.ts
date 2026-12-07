import { spawn } from 'node:child_process'
import type { CommandCapture } from '../shared/types'

const MAX_OUTPUT_CHARS = 512 * 1024

export interface RunOptions {
  timeoutMs?: number
  cwd?: string
  env?: NodeJS.ProcessEnv
}

function appendCapped(current: string, chunk: string): string {
  if (current.length >= MAX_OUTPUT_CHARS) return current
  const next = current + chunk
  return next.length > MAX_OUTPUT_CHARS
    ? `${next.slice(0, MAX_OUTPUT_CHARS)}\n...[output truncated by BootGuardian]`
    : next
}

export function runCapture(command: string, args: string[], options: RunOptions = {}): Promise<CommandCapture> {
  const startedAt = Date.now()
  const timeoutMs = options.timeoutMs ?? 15_000

  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let settled = false

    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      windowsHide: true,
      shell: false
    })

    const finish = (exitCode: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({
        command: [command, ...args].join(' '),
        stdout,
        stderr,
        exitCode,
        timedOut,
        durationMs: Date.now() - startedAt
      })
    }

    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 2_000).unref()
    }, timeoutMs)
    timer.unref()

    child.stdout.on('data', (chunk: Buffer) => {
      stdout = appendCapped(stdout, chunk.toString('utf8'))
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = appendCapped(stderr, chunk.toString('utf8'))
    })
    child.on('error', (error) => {
      stderr = appendCapped(stderr, `${error.name}: ${error.message}\n`)
      finish(null)
    })
    child.on('close', (code) => finish(code))
  })
}

export function runShell(
  script: string,
  shell: 'bash' | 'powershell' = process.platform === 'win32' ? 'powershell' : 'bash',
  timeoutMs = 15_000
): Promise<CommandCapture> {
  if (shell === 'powershell') {
    return runCapture('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeoutMs })
  }
  return runCapture('/bin/bash', ['-lc', script], { timeoutMs })
}