export type SecureBootState = 'enabled' | 'disabled' | 'unsupported' | 'unknown'
export type FirmwareMode = 'uefi' | 'legacy-bios' | 'unknown'

export interface BootSecurityStatus {
  schemaVersion: 1
  checkedAt: string
  platform: 'linux' | 'darwin' | 'win32'
  readOnly: true
  firmwareMode: FirmwareMode
  secureBoot: SecureBootState
  bootloader: string
  efiEntries: string[]
  bootOrder: string[]
  currentBootEntry: string | null
  warnings: string[]
}
