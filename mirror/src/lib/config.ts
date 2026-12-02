/** Every visual tunable lives here. Times are in seconds unless named _ms. */
export const config = {
  /** backend/escalation.py alert_threshold: "caught" means cumulative risk >= this */
  alertThreshold: 0.5,
  bands: {rising: 0.3, high: 0.6},
  colors: {safe: '#3FD0C9', rising: '#F2A541', high: '#FF4D4D', silver: '#E6E8EA', ash: '#8A9096', void: '#07080A'},
  mirror: {
    /** intensity = mix of cumulative escalation and the current turn's pressure */
    cumulativeWeight: 0.7,
    /** seconds to close ~63% of the gap when damage rises / heals (1-2 s visible transitions) */
    riseTau: 0.45,
    healTau: 0.9,
    /** cracks heal more slowly than colour and ripple */
    crackHealTau: 1.6,
    maxDpr: 2,
    /** adaptive quality: drop resolution when frames stay slower than this for degradeAfter_s */
    slowFrame_ms: 20,
    degradeAfter_s: 1,
    /** radians of tilt toward the pointer */
    tilt: 0.06,
  },
  replay: {step_ms: 1700},
  ui: {stagger_ms: 60, transition_ms: 420},
} as const
