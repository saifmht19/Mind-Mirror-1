import {Color, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector2, WebGLRenderer} from 'three'
import {config} from './config'
import {crackOrigin, IDLE, smoothMirror, type MirrorState} from './mirrorState'
import {fragment, vertex} from './mirrorShader'

export type MirrorHandle = {
  setTarget: (s: MirrorState) => void
  setPointer: (x: number, y: number) => void
  dispose: () => void
}

/** Performance probe for QA scripts (frame time and adaptive quality). */
declare global { interface Window { __mirrorStats?: {fps: number; quality: number; frames: number} } }

/** Creates the WebGL Mirror on `canvas`. Throws if WebGL is unavailable (caller shows the SVG fallback). */
export function createMirror(canvas: HTMLCanvasElement, initial: MirrorState): MirrorHandle {
  const renderer = new WebGLRenderer({canvas, alpha: true, antialias: false, powerPreference: 'high-performance', premultipliedAlpha: true})
  const baseDpr = Math.min(window.devicePixelRatio || 1, config.mirror.maxDpr)
  let quality = 1
  renderer.setPixelRatio(baseDpr)
  const scene = new Scene()
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const c = config.colors
  const uniforms = {
    uTime: {value: 0}, uIntensity: {value: 0}, uHue: {value: 0}, uCrack: {value: 0}, uWake: {value: 0}, uQuality: {value: 1},
    uOrigin: {value: new Vector2(0.5, 0.5)}, uPointer: {value: new Vector2(0, 0.6)}, uRes: {value: new Vector2(1, 1)},
    uSafe: {value: new Color(c.safe)}, uRising: {value: new Color(c.rising)}, uHigh: {value: new Color(c.high)},
  }
  const material = new ShaderMaterial({vertexShader: vertex, fragmentShader: fragment, uniforms, transparent: true})
  const mesh = new Mesh(new PlaneGeometry(2, 2), material)
  scene.add(mesh)

  let target = initial, current = IDLE, raf = 0, last = performance.now(), slowFor = 0, frames = 0, fpsAcc = 0, fpsFrames = 0
  const pointer = new Vector2(0, 0.6), pointerTarget = new Vector2(0, 0.6)

  const resize = () => {
    const {clientWidth: w, clientHeight: h} = canvas
    if (!w || !h) return
    renderer.setSize(w, h, false)
    uniforms.uRes.value.set(w, h)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()

  const frame = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000)
    last = now
    current = smoothMirror(current, target, dt)
    pointer.lerp(pointerTarget, 1 - Math.exp(-dt / 0.25))
    const [ox, oy] = crackOrigin(current.seed)
    uniforms.uTime.value += dt
    uniforms.uIntensity.value = current.intensity
    uniforms.uHue.value = current.hue
    uniforms.uCrack.value = current.crack
    uniforms.uOrigin.value.set(ox, oy)
    uniforms.uPointer.value.copy(pointer)
    uniforms.uWake.value = Math.min(1, uniforms.uWake.value + dt / 1.6)
    renderer.render(scene, camera)

    // Adaptive quality: lower resolution when frames stay slower than the budget.
    frames++
    fpsAcc += dt; fpsFrames++
    if (fpsAcc >= 1) { window.__mirrorStats = {fps: Math.round(fpsFrames / fpsAcc), quality, frames}; fpsAcc = 0; fpsFrames = 0 }
    slowFor = dt * 1000 > config.mirror.slowFrame_ms ? slowFor + dt : 0
    if (slowFor > config.mirror.degradeAfter_s && quality > 0.5) {
      quality = Math.max(0.5, quality * 0.75)
      uniforms.uQuality.value = quality
      renderer.setPixelRatio(baseDpr * quality)
      resize()
      slowFor = 0
    }
    raf = requestAnimationFrame(frame)
  }
  const onVisibility = () => {
    cancelAnimationFrame(raf)
    if (!document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame) }
  }
  document.addEventListener('visibilitychange', onVisibility)
  raf = requestAnimationFrame(frame)

  return {
    setTarget: s => { target = s },
    setPointer: (x, y) => pointerTarget.set(x, y),
    dispose: () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', onVisibility)
      observer.disconnect()
      material.dispose(); mesh.geometry.dispose(); renderer.dispose()
    },
  }
}
