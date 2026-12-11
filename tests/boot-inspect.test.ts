import { describe, expect, it } from 'vitest'
import { parseEfiBootState } from '../src/main/boot/inspect'

describe('UEFI boot state parser', () => {
  it('reads the current entry, configured order, and entry descriptions', () => {
    const result = parseEfiBootState([
      'BootCurrent: 0002',
      'Timeout: 1 seconds',
      'BootOrder: 0002,0000,0001',
      'Boot0000* Windows Boot Manager HD(1,GPT,abc)/File(\\EFI\\Microsoft\\Boot\\bootmgfw.efi)',
      'Boot0001  USB Drive',
      'Boot0002* ubuntu HD(1,GPT,def)/File(\\EFI\\ubuntu\\shimx64.efi)'
    ].join('\n'))

    expect(result.currentBootEntry).toBe('0002')
    expect(result.bootOrder).toEqual(['0002', '0000', '0001'])
    expect(result.efiEntries).toEqual([
      '0000 — Windows Boot Manager HD(1,GPT,abc)/File(\\EFI\\Microsoft\\Boot\\bootmgfw.efi)',
      '0001 — USB Drive',
      '0002 — ubuntu HD(1,GPT,def)/File(\\EFI\\ubuntu\\shimx64.efi)'
    ])
  })

  it('handles missing or malformed firmware fields without inventing entries', () => {
    const result = parseEfiBootState('BootOrder: invalid,12345,zzzz\nBootCurrent: not-an-id')
    expect(result).toEqual({ efiEntries: [], bootOrder: [], currentBootEntry: null })
  })

  it('limits the displayed entry list and boot order', () => {
    const output = Array.from({ length: 40 }, (_, index) => `Boot${index.toString(16).padStart(4, '0')}* Entry ${index}`).join('\n')
      + '\nBootOrder: ' + Array.from({ length: 40 }, (_, index) => index.toString(16).padStart(4, '0')).join(',')
    const result = parseEfiBootState(output)
    expect(result.efiEntries).toHaveLength(30)
    expect(result.bootOrder).toHaveLength(30)
  })
})
