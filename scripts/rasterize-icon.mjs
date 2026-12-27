/**
 * Rasterize the Option A Nib-Ouroboros master icon (src-tauri/icons/icon.png)
 * into all desktop, Tauri, Win32 ICO (DIB for <=128px, PNG for 256px), renderer mark,
 * and legacy build/ icon slots so no old blue icon remains in the repository.
 * Requires: sharp (devDependencies)
 */
import sharp from 'sharp'
import { existsSync, mkdirSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = join(__dirname, '..')
const iconsDir = join(root, 'src-tauri', 'icons')
const masterPath = join(iconsDir, 'icon.png')
const rendererAssetsDir = join(root, 'src', 'renderer', 'assets')
const rendererPublicDir = join(root, 'src', 'renderer', 'public')
const buildDir = join(root, 'build')

if (!existsSync(masterPath)) {
  throw new Error(`Missing master icon at ${masterPath}`)
}

/**
 * Encode an ICO container using uncompressed 32-bit BGRA DIB/BMP frames for
 * small sizes (<= 128px, maximum compatibility with Win32 LoadIcon / NSIS / Explorer)
 * and PNG compression for 256px (standard Vista+ large icon format).
 */
async function encodeIco(sizedPngBuffers) {
  const entries = await Promise.all(
    sizedPngBuffers.map(async ({ size, png }) => {
      if (size >= 256) {
        return { width: size, height: size, bpp: 32, payload: png }
      }
      const { data, info } = await sharp(png)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true })

      const w = info.width
      const h = info.height
      const bpp = 4
      const bmpHeader = Buffer.alloc(40)
      bmpHeader.writeUInt32LE(40, 0) // biSize
      bmpHeader.writeInt32LE(w, 4) // biWidth
      bmpHeader.writeInt32LE(h * 2, 8) // biHeight (XOR + AND mask height)
      bmpHeader.writeUInt16LE(1, 12) // biPlanes
      bmpHeader.writeUInt16LE(32, 14) // biBitCount
      bmpHeader.writeUInt32LE(0, 16) // biCompression (BI_RGB)

      const rowStride = w * bpp
      const xorSize = rowStride * h
      const andStride = Math.ceil(w / 32) * 4
      const andSize = andStride * h
      bmpHeader.writeUInt32LE(xorSize + andSize, 20) // biSizeImage

      const xorBuf = Buffer.alloc(xorSize)
      for (let y = 0; y < h; y += 1) {
        const srcRowStart = y * rowStride
        const dstRowStart = (h - 1 - y) * rowStride // bottom-up DIB
        for (let x = 0; x < w; x += 1) {
          const s = srcRowStart + x * bpp
          const d = dstRowStart + x * bpp
          xorBuf[d] = data[s + 2] // B
          xorBuf[d + 1] = data[s + 1] // G
          xorBuf[d + 2] = data[s] // R
          xorBuf[d + 3] = data[s + 3] // A
        }
      }

      // 1-bit AND mask (all 0 since 32-bit alpha channel defines transparency)
      const andBuf = Buffer.alloc(andSize)
      return { width: w, height: h, bpp: 32, payload: Buffer.concat([bmpHeader, xorBuf, andBuf]) }
    })
  )

  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // ICO type
  header.writeUInt16LE(entries.length, 4)

  const dirs = []
  const payloads = []
  let offset = 6 + 16 * entries.length

  for (const entry of entries) {
    const dir = Buffer.alloc(16)
    dir.writeUInt8(entry.width >= 256 ? 0 : entry.width, 0)
    dir.writeUInt8(entry.height >= 256 ? 0 : entry.height, 1)
    dir.writeUInt8(0, 2)
    dir.writeUInt8(0, 3)
    dir.writeUInt16LE(1, 4) // color planes
    dir.writeUInt16LE(entry.bpp, 6)
    dir.writeUInt32LE(entry.payload.length, 8)
    dir.writeUInt32LE(offset, 12)
    dirs.push(dir)
    payloads.push(entry.payload)
    offset += entry.payload.length
  }

  return Buffer.concat([header, ...dirs, ...payloads])
}

async function renderPng(size) {
  return sharp(masterPath)
    .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer()
}

mkdirSync(rendererAssetsDir, { recursive: true })
mkdirSync(rendererPublicDir, { recursive: true })
mkdirSync(buildDir, { recursive: true })

const icoSizes = [16, 24, 32, 48, 64, 128, 256]
const sizedPngBuffers = await Promise.all(
  icoSizes.map(async (size) => ({ size, png: await renderPng(size) }))
)
const icoBuffer = await encodeIco(sizedPngBuffers)

// Tauri icons
const tauriIcoPath = join(iconsDir, 'icon.ico')
writeFileSync(tauriIcoPath, icoBuffer)
writeFileSync(join(iconsDir, '32x32.png'), sizedPngBuffers.find((x) => x.size === 32).png)
writeFileSync(join(iconsDir, '128x128.png'), sizedPngBuffers.find((x) => x.size === 128).png)
writeFileSync(join(iconsDir, '128x128@2x.png'), sizedPngBuffers.find((x) => x.size === 256).png)
console.log(`Wrote ${tauriIcoPath} + 32/128/256 PNGs`)

// Renderer mark & webview/dev favicon
const mark128 = sizedPngBuffers.find((x) => x.size === 128).png
const fav64 = sizedPngBuffers.find((x) => x.size === 64).png
writeFileSync(join(rendererAssetsDir, 'nassila-mark.png'), mark128)
writeFileSync(join(rendererPublicDir, 'favicon.png'), fav64)
writeFileSync(join(rendererPublicDir, 'favicon.ico'), icoBuffer)
console.log(`Wrote renderer nassila-mark.png + public/favicon.{png,ico}`)

// Legacy build/ sync (ensures no blue icon remains in repo)
const png512 = await renderPng(512)
writeFileSync(join(buildDir, 'icon.png'), png512)
writeFileSync(join(buildDir, 'icon.ico'), icoBuffer)
console.log(`Wrote ${join(buildDir, 'icon.png')} and ${join(buildDir, 'icon.ico')}`)
