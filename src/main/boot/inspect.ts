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

function efiEntryNames(output: string): string[] {
  return output.split(/\r?\n/)
    .map((line) => line.match(/^Boot[0-9A-Fa-f]{4}\*?\s+(.+)$/)?.[1]?.trim())
    .filter((name): name is string => Boolean(name))
    .slice(0, 30)
}

export async function inspectBootSecurity(): Promise<BootSecurityStatus> {
  const platform = process.platform as BootSecurityStatus['platform']
  const warnings: string[] = []
  let firmwareMode: FirmwareMode = 'unknown'
  let secureBoot: SecureBootState = 'unsupported'
  let bootloader = 'Unknown'
  let grubAvailable = false
  let grubVersion: string | undefined
  let shimAvailable = false
  let efiEntries: string[] = []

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
    if (entries.exitCode === 0) efiEntries = efiEntryNames(entries.stdout)
    bootloader = grubAvailable ? 'GRUB' : 'Not detected'
    if (secureBoot === 'enabled' && !shimAvailable) warnings.push('Secure Boot is enabled, but a known shim loader was not found in the standard locations. This does not prove that no signed loader exists.')
    if (secureBoot === 'unknown') warnings.push('The Secure Boot state could not be read. Check firmware settings before changing boot files.')
    if (firmwareMode === 'legacy-bios') warnings.push('The current session was not started in UEFI mode; Secure Boot status is not available from this environment.')
  } else if (platform === 'win32') {
    const result = await runCapture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "try { if (Confirm-SecureBootUEFI) { 'enabled' } else { 'disabled' } } catch { 'unsupported' }"] , { timeoutMs: 8000 })
    const state = result.stdout.trim().toLowerCase()
    secureBoot = state === 'enabled' || state === 'disabled' ? state : 'unsupported'
    const info = await runCapture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "(Get-ComputerInfo -Property BiosFirmwareType).BiosFirmwareType"], { timeoutMs: 8000 })
    const firmware = info.stdout.trim().toLowerCase()
    firmwareMode = firmware.includes('uefi') ? 'uefi' : firmware.includes('bios') ? 'legacy-bios' : 'unknown'
    const bcd = await runCapture('bcdedit.exe', ['/enum', 'firmware'], { timeoutMs: 8000 })
    efiEntries = efiEntryNames(bcd.stdout)
    bootloader = 'Windows Boot Manager'
    warnings.push('GRUB installation and EFI changes are not performed by this read-only inspection.')
  } else {
    firmwareMode = 'unknown'
    secureBoot = 'unsupported'
    bootloader = 'Apple Startup Security'
    warnings.push('Apple Startup Security is managed by the Mac startup security utility; this application does not change it.')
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
    warnings
  }
}
