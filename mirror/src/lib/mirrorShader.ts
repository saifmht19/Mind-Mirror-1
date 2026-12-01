/**
 * Mirror shader. Techniques: value-noise fbm for the liquid-chrome environment (classic, see
 * "The Book of Shaders" noise chapter), Worley/Voronoi F2-F1 edges (Steven Worley 1996, popularised
 * by Inigo Quilez's voronoi articles) evaluated in polar-log space so cells become radial shards
 * around the pressure point. Written for this project; credits in docs/credits.md.
 *
 * Uniforms (all data-driven, see lib/mirrorState.ts):
 *   uIntensity 0..1 distortion, uHue 0..1 safe->high, uCrack 0..1 crack reach, uOrigin crack origin (uv),
 *   uTime seconds, uWake 0..1 page-load wake-up, uPointer pointer in mirror space, uQuality 0.5..1.
 */
export const vertex = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position, 1.0); }
`

export const fragment = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime, uIntensity, uHue, uCrack, uWake, uQuality;
uniform vec2 uOrigin, uPointer, uRes;
uniform vec3 uSafe, uRising, uHigh;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec2 hash2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
  return v;
}

// Liquid chrome: slow fbm-warped bands reflected from an implied overhead light.
vec3 env(vec2 p) {
  float t = uTime * 0.035;
  float w = fbm(p * 1.4 + vec2(t, -t * 0.6));
  float bands = sin((p.y * 1.15 + w * 1.1 + p.x * 0.22) * 6.2 + t * 2.0);
  float streak = smoothstep(0.35, 1.0, bands) * 0.5 + smoothstep(0.92, 1.0, bands) * 0.7;
  float sky = smoothstep(1.3, -0.4, -p.y);
  vec3 base = mix(vec3(0.018, 0.021, 0.026), vec3(0.10, 0.112, 0.124), sky);
  vec3 chrome = vec3(0.80, 0.84, 0.88) * streak * (0.25 + 0.75 * sky);
  vec2 hp = p - uPointer;
  float highlight = exp(-5.0 * dot(hp, hp)) * 0.14;
  return base + chrome * 0.5 + highlight;
}

// Voronoi in (angle, log radius) around the origin: cells become shards radiating outward.
vec3 shards(vec2 p, vec2 o) {
  vec2 d = p - o;
  float r = length(d);
  vec2 q = vec2(atan(d.y, d.x) * 2.6, log(r + 0.03) * 4.2);
  vec2 i = floor(q), f = fract(q);
  float f1 = 8.0, f2 = 8.0;
  vec2 id = i;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 dd = g + hash2(i + g) - f;
    float dist = dot(dd, dd);
    if (dist < f1) { f2 = f1; f1 = dist; id = i + g; } else if (dist < f2) { f2 = dist; }
  }
  return vec3(sqrt(f2) - sqrt(f1), hash(id), r);
}

void main() {
  vec2 uv = vUv;
  // Arch silhouette in a 720x1000 design box (matches the SVG gauge path).
  vec2 px = vec2(uv.x * 720.0, (1.0 - uv.y) * 1000.0);
  float d = px.y < 360.0 ? length(px - vec2(360.0, 360.0)) - 336.0 : max(abs(px.x - 360.0) - 336.0, px.y - 976.0);
  float inside = smoothstep(1.5, -1.5, d);
  if (inside <= 0.0) { gl_FragColor = vec4(0.0); return; }

  float aspect = uRes.x / uRes.y;
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5) * 2.0;
  vec2 o = vec2((uOrigin.x - 0.5) * aspect, (1.0 - uOrigin.y) - 0.5) * 2.0;
  float I = uIntensity;

  // Ripples spread from the pressure point; low-frequency warp grows with intensity.
  float rd = length(p - o);
  vec2 dir = (p - o) / max(rd, 1e-3);
  float ripple = sin(rd * 20.0 - uTime * 2.2) * exp(-rd * 1.4) * I * 0.03;
  vec2 warp = dir * ripple + (vec2(fbm(p * 2.6 + uTime * 0.08), fbm(p * 2.6 - uTime * 0.08 + 9.0)) - 0.5) * I * 0.06;

  // Cracks: shard edges inside a front that grows with uCrack; each shard reflects at its own angle.
  vec3 s = shards(p, o);
  float reach = uCrack * 2.2;
  float front = smoothstep(reach, reach - 0.35, s.z) * step(0.002, uCrack);
  float width = 0.035 + 0.025 * (1.0 - uQuality);
  float line = (1.0 - smoothstep(0.0, width, s.x)) * front;
  float hair = (1.0 - smoothstep(0.0, width * 0.35, s.x)) * front;
  vec2 shardShift = (vec2(s.y, fract(s.y * 7.31)) - 0.5) * 0.07 * front * uCrack;
  vec2 q = p + warp + shardShift;

  // Chromatic aberration strongest inside the broken area.
  float ca = 0.004 * I + 0.022 * I * front;
  vec3 col = vec3(env(q + dir * ca).r, env(q).g, env(q - dir * ca).b);

  // State colour (bands at 0.3 / 0.6 match lib/scale.ts).
  vec3 state = mix(uSafe, uRising, smoothstep(0.22, 0.38, uHue));
  state = mix(state, uHigh, smoothstep(0.52, 0.68, uHue));
  col = mix(col, col * (0.6 + state * 0.9), 0.18 + 0.55 * I);

  // Fissures: dark core with a bright refracted edge.
  col *= 1.0 - line * 0.55;
  col += hair * (vec3(0.92, 0.94, 0.97) * 0.55 + state * 0.6) * (0.5 + 0.5 * uCrack);

  // Inner vignette and rim light along the frame.
  col *= mix(0.5, 1.0, smoothstep(-300.0, -40.0, d));
  col += state * smoothstep(-22.0, 0.0, d) * (0.18 + 0.8 * I);

  col *= uWake;
  col += (hash(uv * uRes + fract(uTime)) - 0.5) * 0.018;
  gl_FragColor = vec4(col * inside, inside);
}
`
