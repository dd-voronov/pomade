// Pomade e2e — picture files for specs, made here: a PNG of any size painted by the spec, and one small file
// of every other type Pomade shows.

import { crc32, deflateSync } from 'node:zlib'

type Rgba = [number, number, number, number]

/** A PNG of `width` × `height`, each pixel from `paint`. */
export function png(width: number, height: number, paint: (x: number, y: number) => Rgba): Buffer {
  const line = 1 + width * 4
  const raw = Buffer.alloc(height * line)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) raw.set(paint(x, y), y * line + 1 + x * 4)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

const GREEN: Rgba = [36, 87, 63, 255]
const ORANGE: Rgba = [217, 130, 43, 255]
const GREY: Rgba = [153, 153, 153, 255]
const WHITE: Rgba = [255, 255, 255, 255]

/** A bar chart under a green band, 1600 × 900. */
export function chart(bars: number[]): Buffer {
  return png(1600, 900, (x, y) => {
    if (y < 90) return GREEN
    const bar = Math.floor((x - 120) / 230)
    if (x >= 120 && (x - 120) % 230 < 150 && y < 800 && y >= 800 - (bars[bar] ?? 0)) return bar % 2 ? ORANGE : GREEN
    return y >= 799 && y < 802 && x >= 80 && x < 1520 ? GREY : WHITE
  })
}

/** A leaf on a transparent ground, 320 × 320. */
export const LOGO_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320">',
  '<path d="M160 20c70 60 110 110 110 170a110 110 0 0 1-220 0c0-60 40-110 110-170z" fill="#24573f"/>',
  '<path d="M160 290V130M160 200l50-45M160 235l-50-45" stroke="#fff" stroke-width="10" fill="none"/>',
  '</svg>',
  ''
].join('\n')

const small = png(8, 6, () => GREEN)

/** A 1 × 1 BMP, 24 bits. */
function bmp(): Buffer {
  const out = Buffer.alloc(58)
  out.write('BM')
  out.writeUInt32LE(58, 2)
  out.writeUInt32LE(54, 10)
  out.writeUInt32LE(40, 14)
  out.writeInt32LE(1, 18)
  out.writeInt32LE(1, 22)
  out.writeUInt16LE(1, 26)
  out.writeUInt16LE(24, 28)
  out.writeUInt32LE(4, 34)
  return out
}

/** An icon file that holds one PNG. */
function ico(): Buffer {
  const head = Buffer.alloc(22)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(1, 4)
  head.set([8, 6, 0, 0], 6)
  head.writeUInt16LE(1, 10)
  head.writeUInt16LE(32, 12)
  head.writeUInt32LE(small.length, 14)
  head.writeUInt32LE(22, 18)
  return Buffer.concat([head, small])
}

const base64 = (text: string): Buffer => Buffer.from(text, 'base64')

/** One file of every type Pomade shows as a picture, by extension, with its size. */
export const PICTURES: Record<string, { bytes: Buffer; size: string }> = {
  png: { bytes: small, size: '8 × 6' },
  jpeg: {
    bytes: base64(
      '/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQA' +
        'AAABAAAACKADAAQAAAABAAAABgAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmA' +
        'CZjs+EJ+/8AAEQgABgAIAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQE' +
        'AAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldY' +
        'WVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk' +
        '5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMR' +
        'BAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdo' +
        'aWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz' +
        '9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8P' +
        'D//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQA' +
        'Af/aAAwDAQACEQMRAD8A+E6KKK4z8fP/2Q=='
    ),
    size: '8 × 6'
  },
  gif: { bytes: base64('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), size: '1 × 1' },
  webp: { bytes: base64('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=='), size: '1 × 1' },
  avif: {
    bytes: base64(
      'AAAAIGZ0eXBhdmlmAAAAAE1pUHJhdmlmbWlhZm1pZjEAAAEhbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAA' +
        'AAAAAAAkZGluZgAAABxkcmVmAAAAAAAAAAEAAAAMdXJsIAAAAAEAAAAOcGl0bQAAAAAAAQAAACNpaW5mAAAAAAABAAAAFWluZmUC' +
        'AAAAAAEAAGF2MDEAAAAAgWlwcnAAAABgaXBjbwAAABNjb2xybmNseAACAAIABoAAAAAMY2xsaQDLAEAAAAAUaXNwZQAAAAAAAAAI' +
        'AAAABgAAAAlpcm90AAAAABBwaXhpAAAAAAMICAgAAAAMYXYxQ4EADAAAAAAZaXBtYQAAAAAAAAABAAEGgQIDBYaEAAAAHmlsb2MA' +
        'AAAARAAAAQABAAAAAQAAAVEAAAAjAAAAAW1kYXQAAAAAAAAAMxIACgwAAAABF6f/wIEBA0IyERABkgAIIIIgAGjTBtcMtf5I'
    ),
    size: '8 × 6'
  },
  svg: { bytes: Buffer.from(LOGO_SVG), size: '320 × 320' },
  bmp: { bytes: bmp(), size: '1 × 1' },
  ico: { bytes: ico(), size: '8 × 6' }
}

/** A type of picture Chromium cannot draw. */
export const HEIC = base64(
  'AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAABhm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAA' +
    'AAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAAjaWluZgAAAAAAAQAAABVp' +
    'bmZlAgAAAAABAABodmMxAAAAAOZpcHJwAAAAxWlwY28AAAATY29scm5jbHgAAgACAAaAAAAADGNsbGkAywBAAAAAFGlzcGUAAAAA' +
    'AAAACAAAAAYAAAAJaXJvdAAAAAAQcGl4aQAAAAADCAgIAAAAcWh2Y0MBA3AAAACwAAAAAAAe8AD8/fj4AAALA6AAAQAXQAEMAf//' +
    'A3AAAAMAsAAAAwAAAwAecCShAAEAI0IBAQNwAAADALAAAAMAAAMAHqAUIEHAmw9iHuRZVNwICBgCogABAAlEAcBhcshEU2QAAAAZ' +
    'aXBtYQAAAAAAAAABAAEGgQIDBYaEAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAAboAAAA7AAAAAW1kYXQAAAAAAAAASwAAADcoAa+i' +
    '8kaBfP/+Nz//2T//vBT1X/8D58iS+f4ED3TLJn+gIPnCOeP+I6H7zCAi9hX4K3CEmyK4'
)
