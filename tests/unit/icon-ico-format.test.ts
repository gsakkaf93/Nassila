import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('desktop icon.ico Win32 compatibility', () => {
  it('encodes <=128px frames as uncompressed DIB/BMP and matches build/icon.ico', () => {
    const tauriIco = readFileSync(join(process.cwd(), 'src-tauri', 'icons', 'icon.ico'))
    const buildIco = readFileSync(join(process.cwd(), 'build', 'icon.ico'))
    expect(tauriIco.equals(buildIco)).toBe(true)

    const count = tauriIco.readUInt16LE(4)
    expect(count).toBeGreaterThanOrEqual(6)

    for (let i = 0; i < count; i += 1) {
      const entryOffset = 6 + i * 16
      const width = tauriIco[entryOffset] || 256
      const dataOffset = tauriIco.readUInt32LE(entryOffset + 12)
      const magic = tauriIco.subarray(dataOffset, dataOffset + 4).toString('hex')
      if (width <= 128) {
        expect(magic, `frame ${width}px must be DIB (BITMAPINFOHEADER size 40)`).toBe('28000000')
      } else {
        expect(['28000000', '89504e47']).toContain(magic)
      }
    }
  })

  it('wires favicon in src/renderer/index.html', () => {
    const html = readFileSync(join(process.cwd(), 'src', 'renderer', 'index.html'), 'utf8')
    expect(html).toContain('rel="icon"')
    expect(html).toContain('favicon.png')
  })
})
