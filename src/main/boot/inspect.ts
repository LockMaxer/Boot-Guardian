import { access, readFile } from 'node:fs/promises'
import { runCapture } from '../exec'
import type { BootSecurityStatus, SecureBootState, FirmwareMode } from '../../shared/boot'

async function exists(file: string): Promise<boolean> {
  try { await access(file); return true } catch { return false }
}

async function linuxSecureBoot(): Promise<SecureBootState> {
  const mokutil = await runCapture('mokutil', ['--sb-state'], { timeoutMs: 5000 })
  const output = `${mokutil.stdout}\n${mokutil.stderr}`.toLowerCase()
  if (/secureboot enabled/.test(output)) return 'enabled'
  if (/secureboot disabled/.test(output)) return 'disabled'
  // Fallback: efivarfs stores four attribute bytes followed by the value byte.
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
  let grubAvailable = false
  let grubVersion: string | undefined
  let shimAvailable = false
  let efiEntries: string[] = []
  let bootOrder: string[] = []
  let currentBootEntry: string | null = null

  if (platform === 'linux') {
    const efi = await exists('/sys/firmware/efi')
    firmwareMode = efi ? 'uefi' : 'legacy-bios'
    secureBoot = efi ? await linuxSecureBoot() : 'unsupported'
    const grub = await runCapture('grub-install', ['--version'], { timeoutMs: 5000 })
    grubAvailable = grub.exitCode === 0 && Boolean(grub.stdout.trim())
    grubVersion = grubAvailable ? grub.stdout.trim().slice(0, 160) : undefined
    shimAvailable = (await Promise.all([
      '/usr/lib/shim/shimx64.efi.signed',
      '/usr/lib/shim/shimx64.efi',
      '/boot/efi/EFI/ubuntu/shimx64.efi',
      '/boot/efi/EFI/Boot/shimx64.efi'
    ].map(exists))).some(Boolean)
    const entries = await runCapture('efibootmgr', ['-v'], { timeoutMs: 5000 })
    if (entries.exitCode === 0) {
      const parsed = parseEfiBootState(entries.stdout)
      efiEntries = parsed.efiEntries
      bootOrder = parsed.bootOrder
      currentBootEntry = parsed.currentBootEntry
    }
    bootloader = grubAvailable ? 'GRUB' : 'Não identificado'
    if (secureBoot === 'enabled' && !shimAvailable) warnings.push('O Secure Boot está ativado, mas nenhum arquivo shim conhecido foi encontrado nos locais consultados. Isso não confirma que não exista outro carregador assinado.')
    if (secureBoot === 'unknown') warnings.push('Não foi possível consultar o estado do Secure Boot. Confira as informações do firmware antes de alterar arquivos de inicialização.')
    if (firmwareMode === 'legacy-bios') warnings.push('Esta sessão não foi iniciada em modo UEFI. Por isso, o estado do Secure Boot não está disponível nesta consulta.')
    if (efi && entries.exitCode !== 0) warnings.push('Não foi possível ler a lista de inicialização UEFI. Verifique se efibootmgr está instalado e se o firmware permite a consulta.')
  } else if (platform === 'win32') {
    const result = await runCapture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "try { if (Confirm-SecureBootUEFI) { 'enabled' } else { 'disabled' } } catch { 'unsupported' }"] , { timeoutMs: 8000 })
    const state = result.stdout.trim().toLowerCase()
    secureBoot = state === 'enabled' || state === 'disabled' ? state : 'unsupported'
    const info = await runCapture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "(Get-ComputerInfo -Property BiosFirmwareType).BiosFirmwareType"], { timeoutMs: 8000 })
    const firmware = info.stdout.trim().toLowerCase()
    firmwareMode = firmware.includes('uefi') ? 'uefi' : firmware.includes('bios') ? 'legacy-bios' : 'unknown'
    const bcd = await runCapture('bcdedit.exe', ['/enum', 'firmware'], { timeoutMs: 8000 })
    efiEntries = bcd.stdout.split(/\r?\n/).filter((line) => /^description\s+/i.test(line)).map((line) => line.replace(/^description\s+/i, '').trim()).slice(0, 30)
    bootloader = 'Windows Boot Manager'
    warnings.push('Esta consulta identifica informações do Windows e do firmware. A instalação do GRUB e as alterações nas entradas EFI ainda não estão disponíveis.')
  } else {
    firmwareMode = 'unknown'
    secureBoot = 'unsupported'
    bootloader = 'Segurança de Inicialização da Apple'
    warnings.push('As opções de segurança de inicialização do Mac são gerenciadas pelos utilitários da Apple e não são alteradas pelo Boot Guardian.')
  }

  return {
    schemaVersion: 1,
    checkedAt: new Date().toISOString(),
    platform,
    readOnly: true,
    firmwareMode,
    secureBoot,
    bootloader,
    grubAvailable,
    ...(grubVersion ? { grubVersion } : {}),
    shimAvailable,
    efiEntries,
    bootOrder,
    currentBootEntry,
    warnings
  }
}
