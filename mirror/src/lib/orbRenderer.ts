import {Color, IcosahedronGeometry, Mesh, PerspectiveCamera, Scene, ShaderMaterial, WebGLRenderer} from 'three'
import {config} from './config'

/**
 * Audio-reactive orb. Vertices are displaced by 32 frequency bins from a Web Audio AnalyserNode
 * plus slow noise; uStrain/uHue/uFold reuse the lens language once a turn has been scored.
 */
const vertex = /* glsl */ `
uniform float uTime, uLevel, uStrain, uFold;
uniform float uBins[32];
varying vec3 vNormal; varying vec3 vPos; varying float vDisp;
float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main() {
  vec3 n = normalize(position);
  // map latitude to a frequency bin so speech ripples bands across the surface
  float lat = acos(clamp(n.y, -1.0, 1.0)) / 3.14159;
  int bin = int(clamp(lat * 31.0, 0.0, 31.0));
  float b = 0.0;
  for (int i = 0; i < 32; i++) { if (i == bin) b = uBins[i]; }
  float slow = noise(n * 2.2 + uTime * 0.25) - 0.5;
  float strain = noise(n * 6.0 + uTime * 0.6) - 0.5;
  float d = b * 0.22 * (0.4 + uLevel) + slow * 0.06 + strain * uStrain * 0.18;
  d += step(0.0, dot(n, vec3(0.7, 0.2, 0.68))) * uFold * 0.05; // seam: one hemisphere offset
  vDisp = d;
  vec3 p = n * (1.0 + d);
  vNormal = normalize(normalMatrix * n);
  vPos = (modelViewMatrix * vec4(p, 1.0)).xyz;
  gl_Position = projectionMatrix * vec4(vPos, 1.0);
}
`
const fragment = /* glsl */ `
precision highp float;
uniform vec3 uSafe, uRising, uHigh; uniform float uHue, uStrain, uLevel;
varying vec3 vNormal; varying vec3 vPos; varying float vDisp;
void main() {
  vec3 state = mix(uSafe, uRising, smoothstep(0.22, 0.38, uHue));
  state = mix(state, uHigh, smoothstep(0.52, 0.68, uHue));
  vec3 v = normalize(-vPos);
  float fres = pow(1.0 - max(dot(normalize(vNormal), v), 0.0), 2.4);
  vec3 base = vec3(0.03, 0.035, 0.042);
  vec3 col = base + vec3(0.78, 0.82, 0.86) * fres * 0.18 + state * fres * (0.45 + 0.5 * uStrain);
  col += state * smoothstep(0.05, 0.25, vDisp) * (0.2 + uLevel * 0.5);
  gl_FragColor = vec4(col, 1.0);
}
`

export type OrbHandle = {setBins: (b: Float32Array) => void; setState: (s: {level: number; strain: number; hue: number; fold: number}) => void; dispose: () => void}

export function createOrb(canvas: HTMLCanvasElement): OrbHandle {
  const renderer = new WebGLRenderer({canvas, alpha: true, antialias: true})
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, config.mirror.maxDpr))
  const scene = new Scene()
  const camera = new PerspectiveCamera(35, 1, 0.1, 20)
  camera.position.z = 4.2
  const c = config.colors
  const uniforms = {
    uTime: {value: 0}, uLevel: {value: 0}, uStrain: {value: 0}, uHue: {value: 0}, uFold: {value: 0},
    uBins: {value: new Array(32).fill(0)},
    uSafe: {value: new Color(c.safe)}, uRising: {value: new Color(c.rising)}, uHigh: {value: new Color(c.high)},
  }
  const mesh = new Mesh(new IcosahedronGeometry(1, 48), new ShaderMaterial({vertexShader: vertex, fragmentShader: fragment, uniforms}))
  scene.add(mesh)
  let target = {level: 0, strain: 0, hue: 0, fold: 0}, raf = 0, last = performance.now()
  const bins = new Array(32).fill(0)
  const resize = () => {
    const {clientWidth: w, clientHeight: h} = canvas
    if (!w || !h) return
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix()
  }
  const ro = new ResizeObserver(resize); ro.observe(canvas); resize()
  const frame = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now
    const k = 1 - Math.exp(-dt / 0.6)
    uniforms.uTime.value += dt
    uniforms.uLevel.value += (target.level - uniforms.uLevel.value) * (1 - Math.exp(-dt / 0.08))
    uniforms.uStrain.value += (target.strain - uniforms.uStrain.value) * k
    uniforms.uHue.value += (target.hue - uniforms.uHue.value) * k
    uniforms.uFold.value += (target.fold - uniforms.uFold.value) * k
    uniforms.uBins.value = bins
    mesh.rotation.y += dt * 0.08
    renderer.render(scene, camera)
    raf = requestAnimationFrame(frame)
  }
  const vis = () => { cancelAnimationFrame(raf); if (!document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame) } }
  document.addEventListener('visibilitychange', vis)
  raf = requestAnimationFrame(frame)
  return {
    setBins: b => { for (let i = 0; i < 32; i++) bins[i] = bins[i] * 0.6 + (b[i] ?? 0) * 0.4 },
    setState: s => { target = s },
    dispose: () => { cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', vis); ro.disconnect(); mesh.geometry.dispose(); (mesh.material as ShaderMaterial).dispose(); renderer.dispose() },
  }
}
