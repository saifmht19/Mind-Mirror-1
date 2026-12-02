import {band, bandColor, fmtScore} from '../lib/scale'

/**
 * One score strip. With `share`, the bar is stacked: the dim part is text and context scaled to make room
 * (share), the bright part is what Nova's measured delivery added on top (v - share).
 */
export function ScoreRow({name, glyph, v, share}: {name: string; glyph: string; v: number | null; share?: number | null}) {
  const color = v == null ? 'transparent' : bandColor(band(v))
  const ease = 'width 1.2s cubic-bezier(.16,1,.3,1), left 1.2s cubic-bezier(.16,1,.3,1)'
  const stacked = v != null && share != null
  return (
    <div className="grid grid-cols-[104px_1fr_44px] items-center gap-3">
      <span className="label whitespace-nowrap"><span aria-hidden="true">{glyph}</span> {name}</span>
      <span className="relative h-[3px] rounded-full bg-[var(--hair)]"
        title={stacked ? `text share ${fmtScore(share)} + AI delivery ${fmtScore(v - share)}` : undefined}>
        {stacked ? <>
          <span className="absolute inset-y-0 left-0 rounded-l-full opacity-40" style={{width: `${share * 100}%`, background: color, transition: ease}} />
          <span className="absolute inset-y-0 rounded-r-full" style={{left: `${share * 100}%`, width: `${Math.max(0, v - share) * 100}%`, background: color, transition: ease}} />
        </> : <span className="absolute inset-y-0 left-0 rounded-full" style={{width: `${(v ?? 0) * 100}%`, background: color, transition: ease}} />}
      </span>
      <span className="mono text-right text-[12px]">{fmtScore(v)}</span>
    </div>
  )
}
