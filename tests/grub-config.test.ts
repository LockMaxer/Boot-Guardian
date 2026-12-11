import { describe, expect, it } from 'vitest'
import { buildGrubIsoConfig } from '../src/main/boot/grub-config'

describe('GRUB ISO config builder', () => {
  it('builds the Mint menu with the known Casper initrd path', () => {
    const result = buildGrubIsoConfig({
      distro: 'mint',
      isoPath: '/ISO/linuxmint-22.3-cinnamon-64bit.iso',
      title: 'Linux Mint 22.3 Cinnamon'
    }, false)
    expect(result.mode).toBe('standard')
    expect(result.config).toContain("search --no-floppy --file --set=root '/ISO/linuxmint-22.3-cinnamon-64bit.iso'")
    expect(result.config).toContain('initrd (loop)/casper/initrd.lz')
    expect(result.config).toContain('insmod exfat')
    expect(result.config).toContain('Secure Boot mode: disabled')
    expect(result.secureBootNote).toContain('não')
  })

  it('uses Zorin initrd and warns about Secure Boot lockdown without bypassing it', () => {
    const result = buildGrubIsoConfig({ distro: 'zorin', isoPath: '/ISO/Zorin-OS-18.2-Lite-64-bit.iso' }, true)
    expect(result.mode).toBe('secure-boot')
    expect(result.config).toContain('initrd (loop)/casper/initrd.zstd')
    expect(result.config).toContain('Secure Boot mode: enabled')
    expect(result.secureBootNote).toContain('NÃO desativa nem contorna')
    expect(result.secureBootNote).toContain('shim')
  })

  it('uses Debian installer paths and does not apply Casper boot arguments', () => {
    const result = buildGrubIsoConfig({ distro: 'debian', isoPath: '/ISO/debian.iso' }, false)
    expect(result.config).toContain('initrd (loop)/install.amd/initrd.gz')
    expect(result.config).toContain('linux (loop)/install.amd/vmlinuz ---')
    expect(result.config).not.toContain('boot=casper')
  })

  it('rejects relative paths and shell/GRUB metacharacters', () => {
    expect(() => buildGrubIsoConfig({ distro: 'mint', isoPath: 'ISO/linuxmint.iso' }, false)).toThrow(/caminho absoluto/)
    expect(() => buildGrubIsoConfig({ distro: 'mint', isoPath: "/ISO/$(touch pwned).iso" }, false)).toThrow(/caracteres não permitidos/)
    expect(() => buildGrubIsoConfig({ distro: 'mint', isoPath: '/ISO/../root.iso' }, false)).toThrow(/caracteres não permitidos/)
  })

  it('strips control and quote characters from menu titles', () => {
    const result = buildGrubIsoConfig({ distro: 'custom', isoPath: '/ISO/custom.iso', title: "Test'\nmenu" }, false)
    expect(result.config).not.toContain("Test'\nmenu")
    expect(result.config).toContain("'Testmenu'")
  })
})
