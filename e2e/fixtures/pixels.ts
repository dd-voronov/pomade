// Pomade e2e — what is really painted: a screenshot's pixels, for what no computed style tells (a frame's
// backdrop, what shows through it, what was on screen for a moment).

import type { Page } from '@playwright/test'

/** The colour at a point of the window in a screenshot of it (PNG, any scale), as `rgb(r, g, b)`. */
export function pixelOf(page: Page, png: Buffer, x: number, y: number): Promise<string> {
  return page.evaluate(
    async ([b64, left, top]) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
      const scale = image.width / window.innerWidth
      const canvas = new OffscreenCanvas(image.width, image.height)
      const context = canvas.getContext('2d')!
      context.drawImage(image, 0, 0)
      const { data } = context.getImageData(Math.round(left * scale), Math.round(top * scale), 1, 1)
      return `rgb(${data.slice(0, 3).join(', ')})`
    },
    [png.toString('base64'), x, y] as const
  )
}

/** The colour at a point of the window now. */
export async function pixelAt(page: Page, x: number, y: number): Promise<string> {
  return pixelOf(page, await page.screenshot(), x, y)
}
