import os from 'node:os'
import { runShell } from '../exec'
import type { CommandCapture, DiagnosticBundle, DiagnosticSection, PlatformId } from '../../shared/types'

interface CollectorSpec {
  name: string
  script: string
  timeoutMs?: number
}

async function collectSection(platform: PlatformId, name: string, specs: CollectorSpec[]): Promise<DiagnosticSection> {
  const captures: CommandCapture[] = []
  for (const spec of specs) {
    const capture = await runShell(spec.script, platform === 'win32' ? 'powershell' : 'bash', spec.timeoutMs ?? 15_000)
    captures.push({ ...capture, command: spec.name })
  }
  return { name, platform, readOnly: true, captures }
}

const LINUX_SPECS: CollectorSpec[] = [
  { name: 'kernel-and-cmdline', script: 'uname -a; printf "\n--- kernel cmdline ---\n"; cat /proc/cmdline' },
  { name: 'os-release', script: 'cat /etc/os-release' },
  { name: 'block-devices', script: 'lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINT,MODEL,UUID 2>&1' },
  { name: 'mounts', script: 'findmnt -A 2>&1' },
  { name: 'efi-and-boot-entries', script: 'efibootmgr -v 2>&1 || true; printf "\n--- bootctl ---\n"; bootctl list 2>&1 || true' },
  { name: 'bootloader-files', script: 'ls -la /boot /boot/efi /boot/grub /boot/grub2 /boot/loader 2>&1 || true' },
  { name: 'fstab', script: 'cat /etc/fstab 2>&1' },
  { name: 'failed-services', script: 'systemctl --failed --no-legend --plain 2>&1 || true' },
  { name: 'enabled-startup-units', script: 'systemctl list-unit-files --state=enabled --no-legend --plain 2>&1 | head -200 || true' },
  { name: 'current-boot-errors', script: 'journalctl -b -p 3 --no-pager -n 200 2>&1 || true', timeoutMs: 25_000 }
]

const WINDOWS_SPECS: CollectorSpec[] = [
  { name: 'systeminfo', script: 'systeminfo', timeoutMs: 30_000 },
  { name: 'firmware-boot-entries', script: 'bcdedit /enum firmware' },
  { name: 'current-boot-entry', script: 'bcdedit /enum {current}' },
  { name: 'recovery-environment', script: 'reagentc /info' },
  {
    name: 'computer-summary',
    script: 'Get-ComputerInfo | Select-Object OsName,OsVersion,OsBuildNumber,OsArchitecture,CsName,CsManufacturer,CsModel,BiosFirmwareType,WindowsBootLoaderPath | Format-List'
  },
  {
    name: 'disk-layout',
    script: 'Get-CimInstance Win32_DiskDrive | Select-Object Model,InterfaceType,Size,Status,SerialNumber | Format-List; Get-Partition | Select-Object DiskNumber,PartitionNumber,DriveLetter,Type,Size,IsBoot,IsSystem | Format-Table -AutoSize'
  },
  {
    name: 'startup-commands',
    script: 'Get-CimInstance Win32_StartupCommand | Select-Object Name,Command,Location,User | Format-List'
  },
  {
    name: 'recent-system-errors',
    script: "$start=(Get-Date).AddHours(-24); Get-WinEvent -FilterHashtable @{LogName='System';Level=1,2;StartTime=$start} -MaxEvents 100 -ErrorAction SilentlyContinue | Select-Object TimeCreated,Id,ProviderName,LevelDisplayName,Message | Format-List",
    timeoutMs: 30_000
  }
]

const MACOS_SPECS: CollectorSpec[] = [
  { name: 'macos-version', script: 'sw_vers; uname -a' },
  { name: 'disk-layout', script: 'diskutil list 2>&1' },
  { name: 'hardware-and-software', script: 'system_profiler SPSoftwareDataType SPHardwareDataType 2>&1', timeoutMs: 30_000 },
  { name: 'boot-selection', script: 'bless --info / 2>&1 || true' },
  { name: 'nvram-read-only', script: 'nvram -p 2>&1 || true' },
  { name: 'launchd-jobs', script: 'launchctl list 2>&1 | head -250 || true' },
  { name: 'startup-item-files', script: 'ls -la /Library/LaunchAgents /Library/LaunchDaemons "$HOME/Library/LaunchAgents" 2>&1 || true' },
  {
    name: 'recent-boot-log',
    script: 'log show --last 2h --predicate \'eventMessage CONTAINS[c] "boot" OR eventMessage CONTAINS[c] "panic"\' --style compact 2>&1 | head -250 || true',
    timeoutMs: 35_000
  }
]

export async function collectDiagnostics(): Promise<DiagnosticBundle> {
  const platform = process.platform as PlatformId
  const sections: DiagnosticSection[] = []

  if (platform === 'linux') sections.push(await collectSection(platform, 'linux-boot-and-startup', LINUX_SPECS))
  if (platform === 'win32') sections.push(await collectSection(platform, 'windows-boot-and-startup', WINDOWS_SPECS))
  if (platform === 'darwin') sections.push(await collectSection(platform, 'macos-boot-and-startup', MACOS_SPECS))

  const bootLoaderHint =
    platform === 'linux'
      ? 'GRUB2, systemd-boot, or EFI stub; inspect efi-and-boot-entries and bootloader-files.'
      : platform === 'win32'
        ? 'Windows Boot Manager / BCD and UEFI firmware entries.'
        : 'Apple boot selection, APFS volumes, bless, and launchd.'

  return {
    schemaVersion: 1,
    collectedAt: new Date().toISOString(),
    platform,
    arch: process.arch,
    osRelease: `${os.type()} ${os.release()}`,
    hostname: os.hostname(),
    username: os.userInfo().username,
    homedir: os.homedir(),
    redacted: false,
    sections,
    summary: { bootLoaderHint }
  }
}