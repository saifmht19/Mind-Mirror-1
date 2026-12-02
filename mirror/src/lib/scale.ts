import {config} from './config'

export type Band = 'safe' | 'rising' | 'high'
export const clamp01 = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0))
export function band(score: number | null | undefined): Band {
  const s = clamp01(score ?? 0)
  return s >= config.bands.high ? 'high' : s >= config.bands.rising ? 'rising' : 'safe'
}
/** Shape glyphs so the band reads without colour vision. */
export const bandGlyph: Record<Band, string> = {safe: '◇', rising: '△', high: '✕'}
export const bandColor = (b: Band) => config.colors[b]
/** Lab-instrument formatting: always two decimals. */
export const fmtScore = (n: number | null | undefined) => (n == null ? '—' : clamp01(n).toFixed(2))
