// Pomade — colour arithmetic on `#rrggbb` strings: what the themes' tokens (themes.ts) and the drawings
// behind the window's side areas (backdrop.ts) are worked out with. Pure and shared.

/** The red, green and blue of `#rrggbb`, 0 to 255. */
export const channels = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

/** `share` of `a` over `b`. */
export function mix(a: string, b: string, share: number): string {
  const under = channels(b)
  return `#${channels(a)
    .map((v, i) => Math.round(v * share + under[i] * (1 - share)).toString(16).padStart(2, '0'))
    .join('')}`
}

export const alpha = (hex: string, a: number): string => `rgba(${channels(hex).join(', ')}, ${a})`

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast of two `#rrggbb` colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (light + 0.05) / (dark + 0.05)
}
