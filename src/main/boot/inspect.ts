import { access, readFile } from 'node:fs/promises'
import type { BootSecurityStatus, SecureBootState, FirmwareMode } from '../../shared/boot'
import { runCapture } from '../exec'

async function exists(file: string): Promise<boolean> {
  try { await access(file); return true } catch { return false }
}

async function linuxSecureBoot(): Promise<SecureBootState> {
  const mokutil = await runCapture('mokutil', ['--sb-state'], { timeoutMs: 5000 })
  const output = `${mokutil.stdout}\n${mokutil.stderr}`.toLowerCase()
  if (/secureboot enabled/.test(output)) return 'enabled'
  if (/secureboot disabled/.test(output)) return 'disabled'
  try {
    const names = await (await import('node:fs/promises')).readdir('/sys/firmware/efi/efivars')
    const variable = names.find((name) => name.startsWith('SecureBoot-'))
    if (variable) {
      const data = await readFile(`/sys/firmware/efi/efivars/${variable}`)
      if (data.length >= 5) return data[4] === 1 ? 'enabled' : data[4] === 0 ? 'disabled' : 'unknown'
    }
  } catch { /* efivarfs is unavailable or not readable */ }
  return 'unknown'
}

export function parseEfiBootState(output: string): {
  efiEntries: string[]
  bootOrder: string[]
  currentBootEntry: string | null
} {
  const lines = output.split(/\r?\n/)
  const efiEntries = lines
    .map((line) => line.match(/^Boot([0-9A-Fa-f]{4})\*?\s+(.+)$/))
    .filter((match): match is RegExpMatchArray => Boolean(match))
    .map((match) => `${(match[1] ?? '').toUpperCase()} — ${(match[2] ?? '').trim()}`)
    .slice(0, 30)
  const orderLine = lines.find((line) => /^BootOrder:/i.test(line))
  const bootOrder = orderLine
    ? (orderLine.split(':')[1] ?? '').split(',').map((id) => id.trim().toUpperCase()).filter((id) => /^[0-9A-F]{4}$/.test(id)).slice(0, 30)
    : []
  const currentLine = lines.find((line) => /^BootCurrent:/i.test(line))
  const currentValue = currentLine?.split(':')[1]?.trim().toUpperCase() ?? ''
  const currentBootEntry = /^[0-9A-F]{4}$/.test(currentValue) ? currentValue : null
  return { efiEntries, bootOrder, currentBootEntry }
}

export async function inspectBootSecurity(): Promise<BootSecurityStatus> {
  const platform = process.platform as BootSecurityStatus['platform']
  const warnings: string[] = []
  let firmwareMode: FirmwareMode = 'unknown'
  let secureBoot: SecureBootState = 'unsupported'
  let bootloader = 'Não identificado'
  let efiEntries: string[] = []
  let bootOrder: string[] = []
  let currentBootEntry: string | null = null

  if (platform === 'linux') {
    const efi = await exists('/sys/firmware/efi')
    firmwareMode = efi ? 'uefi' : 'legacy-bios'
    secureBoot = efi ? await linuxSecureBoot() : 'unsupported'
    const entries = await runCapture('efibootmgr', ['-v'], { timeoutMs: 5000 })
    if (entries.exitCode === 0) {
      const parsed = parseEfiBootState(entries.stdout)
      efiEntries = parsed.efiEntries
      bootOrder = parsed.bootOrder
      currentBootEntry = parsed.currentBootEntry
    }
    bootloader = efi ? 'Gerenciador UEFI do firmware' : 'Inicialização BIOS legado'
    if (secureBoot === 'unknown') warnings.push('Não foi possível consultar o estado do Secure Boot. O aplicativo não altera essa configuração.')
    if (!efi) warnings.push('Esta sessão não foi iniciada em modo UEFI; o executável UEFI do Boot Guardian exige firmware UEFI.')
    if (efi && entries.exitCode !== 0) warnings.push('Não foi possível consultar as entradas do firmware. A consulta é somente leitura e pode exigir efibootmgr instalado.')
  } else if (platform === 'win32') {
    const result = await runCapture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "try { if (Confirm-SecureBootUEFI) { 'enabled' } else { 'disabled' } } catch { 'unsupported' }"], { timeoutMs: 8000 })
    const state = result.stdout.trim().toLowerCase()
    secureBoot = state === 'enabled' || state === 'disabled' ? state : 'unsupported'
    const info = await runCapture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "(Get-ComputerInfo -Property BiosFirmwareType).BiosFirmwareType"], { timeoutMs: 8000 })
    const firmware = info.stdout.trim().toLowerCase()
    firmwareMode = firmware.includes('uefi') ? 'uefi' : firmware.includes('bios') ? 'legacy-bios' : 'unknown'
    const bcd = await runCapture('bcdedit.exe', ['/enum', 'firmware'], { timeoutMs: 8000 })
    efiEntries = bcd.stdout.split(/\r?\n/).filter((line) => /^description\s+/i.test(line)).map((line) => line.replace(/^description\s+/i, '').trim()).slice(0, 30)
    bootloader = 'Gerenciador de Inicialização do Windows'
    warnings.push('A consulta do firmware no Windows é somente leitura. A instalação do executável UEFI do Boot Guardian ainda não é oferecida pelo aplicativo.')
  } else {
    firmwareMode = 'unknown'
    secureBoot = 'unsupported'
    bootloader = 'Segurança de Inicialização da Apple'
    warnings.push('O firmware Apple usa um fluxo de inicialização próprio; o executável UEFI x64 do Boot Guardian não se aplica a este ambiente.')
  }

  return {
    schemaVersion: 1,
    checkedAt: new Date().toISOString(),
    platform,
    readOnly: true,
    firmwareMode,
    secureBoot,
    bootloader,
    efiEntries,
    bootOrder,
    currentBootEntry,
    warnings
  }
}
