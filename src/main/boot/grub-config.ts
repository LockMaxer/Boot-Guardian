import type { GrubConfigResult, GrubIsoInput } from '../../shared/boot'

const INITRD: Record<GrubIsoInput['distro'], string> = {
  mint: '/casper/initrd.lz',
  zorin: '/casper/initrd.zstd',
  ubuntu: '/casper/initrd',
  debian: '/install.amd/initrd.gz',
  custom: '/casper/initrd'
}
const KERNEL: Record<GrubIsoInput['distro'], string> = {
  mint: '/casper/vmlinuz',
  zorin: '/casper/vmlinuz',
  ubuntu: '/casper/vmlinuz',
  debian: '/install.amd/vmlinuz',
  custom: '/casper/vmlinuz'
}

function validateIsoPath(value: string): string {
  const path = value.trim()
  if (!path.startsWith('/') || !path.toLowerCase().endsWith('.iso')) {
    throw new Error('Informe o caminho completo da ISO, começando por / e terminando em .iso (ex.: /ISO/linuxmint.iso).')
  }
  if (path.length > 240 || !/^\\/[A-Za-z0-9._/-]+$/.test(path) || path.split('/').includes('..')) {
    throw new Error('O caminho contém caracteres não permitidos. Use letras, números, ponto, hífen, sublinhado e barras.')
  }
  return path
}

export function buildGrubIsoConfig(input: GrubIsoInput, secureBootEnabled: boolean): GrubConfigResult {
  const isoPath = validateIsoPath(input.isoPath)
  const title = (input.title?.trim() || input.distro.toUpperCase()).replace(/[\\r\\n'"{}]/g, '').slice(0, 70)
  const kernel = KERNEL[input.distro]
  const initrd = INITRD[input.distro]
  const config = [
    '# Gerado pelo Boot Guardian. Revise os caminhos e teste em uma mídia descartável.',
    `# Secure Boot: ${secureBootEnabled ? 'ativado - exige cadeia assinada de shim/GRUB' : 'desativado - modo GRUB padrão'}.`,
    'insmod part_gpt',
    'insmod part_msdos',
    'insmod exfat',
    'insmod loopback',
    'insmod linux',
    'menuentry ' + `'${title}'` + ' {',
    `    search --no-floppy --file --set=root '${isoPath}'`,
    `    set isofile='${isoPath}'`,
    '    loopback loop ($root)$isofile',
    `    linux (loop)${kernel}${input.distro === 'debian' ? ' ---' : ' boot=casper iso-scan/filename=$isofile quiet splash ---'}`,
    `    initrd (loop)${initrd}`,
    '}',
    ''
  ].join('\\n')

  const secureBootNote = secureBootEnabled
    ? 'O Secure Boot está ativado. Esta configuração não desativa nem ignora a verificação de assinaturas. A inicialização de uma ISO por loopback pode ser bloqueada pelo modo de segurança do GRUB ou por componentes sem assinatura confiável. É necessário usar uma cadeia de inicialização assinada, como shim e GRUB assinados, e confirmar a compatibilidade da distribuição. Gerar esta prévia não instala o GRUB nem altera o firmware.'
    : 'O Secure Boot está desativado. A configuração usa o recurso de loopback do GRUB. A inicialização ainda depende dos módulos disponíveis no GRUB e dos caminhos de kernel e initrd existentes dentro da ISO. Esta prévia não instala o GRUB nem altera discos.'

  return { config, secureBootNote, mode: secureBootEnabled ? 'secure-boot' : 'standard' }
}
