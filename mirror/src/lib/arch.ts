/** Arch geometry in a 720x1000 design box. The shader in mirrorShader.ts uses the same numbers. */
export const ARCH = {w: 720, h: 1000, r: 336, cx: 360, cy: 360, inset: 24}
export const ARCH_PATH = 'M24 976 V360 A336 336 0 0 1 696 360 V976 Z'
/** Gauge ring runs outside the frame, bottom-left -> over the top -> bottom-right. */
export const GAUGE_PATH = 'M10 990 V360 A350 350 0 0 1 710 360 V990'

/** Small deterministic PRNG (mulberry32) so fallback cracks are stable for a given onset turn. */
export function rng(seed: number) {
  let a = (seed * 2654435761) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Radial crack polylines for the SVG fallback, in design-box coordinates. */
export function crackPaths(seed: number, origin: [number, number], reach: number, count = 9): string[] {
  const rand = rng(seed + 1)
  const [ox, oy] = [origin[0] * ARCH.w, origin[1] * ARCH.h]
  const paths: string[] = []
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + rand() * 0.5
    const length = reach * (260 + rand() * 320)
    let x = ox, y = oy, a = angle
    let d = `M${ox.toFixed(1)} ${oy.toFixed(1)}`
    const steps = 5
    for (let s = 0; s < steps; s++) {
      a += (rand() - 0.5) * 0.5
      x += Math.cos(a) * (length / steps)
      y += Math.sin(a) * (length / steps)
      d += ` L${x.toFixed(1)} ${y.toFixed(1)}`
    }
    paths.push(d)
  }
  return paths
}
