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
  grubAvailable: boolean
  grubVersion?: string
  shimAvailable: boolean
  efiEntries: string[]
  bootOrder: string[]
  currentBootEntry: string | null
  warnings: string[]
}

export type GrubDistro = 'mint' | 'zorin' | 'ubuntu' | 'debian' | 'custom'
export interface GrubIsoInput {
  distro: GrubDistro
  isoPath: string
  title?: string
}
export interface GrubConfigResult {
  config: string
  secureBootNote: string
  mode: 'secure-boot' | 'standard'
}
