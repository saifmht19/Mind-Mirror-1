/**
 * Lens shader: a reference grid seen through dark optical glass. Detected tactics act as wells that
 * pull the grid toward their dial position; pressure after a refusal shears the grid along a seam.
 * Techniques: analytic anti-aliased grid lines via screen-space derivatives (fwidth), gaussian
 * displacement fields, barrel distortion. Written for this project; see docs/credits.md.
 *
 * Uniforms (data-driven, see lib/mirrorState.ts): uIntensity, uHue, uFold, uSeam (radians),
 * uWells[6] strengths and uWellPos[6] positions (TACTICS order), uWake (load-in), uPointer, uQuality.
 */
export const vertex = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position, 1.0); }
`

export const fragment = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime, uIntensity, uHue, uFold, uSeam, uWake, uQuality;
uniform vec2 uPointer, uRes;
uniform float uWells[6];
uniform vec2 uWellPos[6];
uniform vec3 uSafe, uRising, uHigh;

const float R = 0.88;

float grid(vec2 q, float spacing, float width) {
  vec2 g = abs(fract(q / spacing - 0.5) - 0.5) * spacing;
  vec2 w = fwidth(q) * width;
  vec2 l = 1.0 - smoothstep(vec2(0.0), w, g);
  return max(l.x, l.y);
}

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  float aa = fwidth(r);
  float inside = 1.0 - smoothstep(R - aa, R + aa, r);
  if (inside <= 0.0) { gl_FragColor = vec4(0.0); return; }

  // Tactic wells pull the grid toward their dial positions.
  vec2 q = p;
  float stress = 0.0;
  for (int i = 0; i < 6; i++) {
    vec2 d = p - uWellPos[i];
    float k = exp(-dot(d, d) / 0.14);
    q -= d * uWells[i] * 0.62 * k;
    stress += uWells[i] * k;
  }
  // Overall strain: a slow twist around the centre.
  float twist = uIntensity * 0.32 * exp(-r * r * 1.4);
  q = mat2(cos(twist), -sin(twist), sin(twist), cos(twist)) * q;
  // At rest the glass breathes very slightly.
  q += 0.0035 * vec2(sin(uTime * 0.45 + p.y * 3.0), cos(uTime * 0.38 + p.x * 3.0));

  // Pressure after refusal: the grid shears along a seam and no longer lines up.
  vec2 n = vec2(cos(uSeam), sin(uSeam));
  float side = dot(p, n);
  float seam = (1.0 - smoothstep(0.0, fwidth(side) * 1.6, abs(side))) * uFold;
  q += step(0.0, side) * vec2(-n.y, n.x) * uFold * 0.05;

  // Barrel distortion toward the rim, like a thick lens.
  q *= 1.0 + 0.22 * r * r;

  float fine = grid(q, 0.055, 1.1);
  float major = grid(q, 0.275, 1.4);
  // Grid draws outward from the centre on load.
  float reveal = smoothstep(r - 0.12, r, uWake * 1.15);

  vec3 state = mix(uSafe, uRising, smoothstep(0.22, 0.38, uHue));
  state = mix(state, uHigh, smoothstep(0.52, 0.68, uHue));
  float s = clamp(stress * 0.45, 0.0, 0.5);
  vec3 lineCol = mix(vec3(0.74, 0.78, 0.82), state, s);

  vec3 col = mix(vec3(0.040, 0.046, 0.054), vec3(0.010, 0.012, 0.015), smoothstep(0.0, R, r));
  col += lineCol * (fine * 0.2 + major * 0.42) * (1.0 + stress * 0.7) * reveal;
  col += state * min(stress, 1.0) * 0.03;
  col += seam * (vec3(0.92) * 0.55 + state * 0.55);

  // Glass: soft specular sweep that follows the pointer, inner vignette, bright rim.
  vec2 sp = p - vec2(-0.38, 0.46) - uPointer * 0.1;
  col += vec3(0.85, 0.9, 0.95) * 0.055 * exp(-dot(sp, sp) * 2.6);
  col *= mix(1.0, 0.5, smoothstep(0.45, R, r));
  col += vec3(0.55, 0.6, 0.64) * (1.0 - smoothstep(0.0, 0.012, R - r)) * 0.45;

  col *= 0.35 + 0.65 * uWake;
  gl_FragColor = vec4(col * inside, inside);
}
`
