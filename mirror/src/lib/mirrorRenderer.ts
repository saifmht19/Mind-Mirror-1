import {Color, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector2, WebGLRenderer} from 'three'
import {config} from './config'
import {IDLE, seamAngle, smoothMirror, tacticAngle, type MirrorState} from './mirrorState'
import {fragment, vertex} from './mirrorShader'

export type MirrorHandle = {
  setTarget: (s: MirrorState) => void
  setPointer: (x: number, y: number) => void
  setPaused: (paused: boolean) => void
  dispose: () => void
}

/** Performance probe for QA scripts (frame time and adaptive quality). */
declare global { interface Window { __mirrorStats?: {fps: number; quality: number; frames: number} } }

/** Creates the WebGL Mirror on `canvas`. Throws if WebGL is unavailable (caller shows the SVG fallback). */
export function createMirror(canvas: HTMLCanvasElement, initial: MirrorState, onReady?: () => void): MirrorHandle {
  const renderer = new WebGLRenderer({canvas, alpha: true, antialias: false, powerPreference: 'high-performance', premultipliedAlpha: true})
  const baseDpr = Math.min(window.devicePixelRatio || 1, config.mirror.maxDpr)
  let quality = 1
  renderer.setPixelRatio(baseDpr)
  const scene = new Scene()
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const c = config.colors
  const uniforms = {
    uTime: {value: 0}, uIntensity: {value: 0}, uHue: {value: 0}, uFold: {value: 0}, uSeam: {value: 0}, uWake: {value: 0}, uQuality: {value: 1},
    uWells: {value: [0, 0, 0, 0, 0, 0]}, uWellPos: {value: [0, 1, 2, 3, 4, 5].map(i => new Vector2(Math.sin(tacticAngle(i)) * 0.55, Math.cos(tacticAngle(i)) * 0.55))}, uPointer: {value: new Vector2(0, 0.6)}, uRes: {value: new Vector2(1, 1)},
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
    uniforms.uTime.value += dt
    uniforms.uIntensity.value = current.intensity
    uniforms.uHue.value = current.hue
    uniforms.uFold.value = current.fold
    uniforms.uSeam.value = seamAngle(current.seed)
    uniforms.uWells.value = current.wells
    uniforms.uPointer.value.copy(pointer)
    uniforms.uWake.value = Math.min(1, uniforms.uWake.value + dt / 1.6)
    renderer.render(scene, camera)
    if (frames === 2) onReady?.()

    // Adaptive quality: lower resolution when frames stay slower than the budget.
    frames++
    fpsAcc += dt; fpsFrames++
    if (fpsAcc >= 1) { window.__mirrorStats = {fps: Math.round(fpsFrames / fpsAcc), quality, frames}; fpsAcc = 0; fpsFrames = 0 }
    slowFor = dt * 1000 > config.mirror.slowFrame_ms ? slowFor + dt : 0
    if (slowFor > config.mirror.degradeAfter_s && quality > 0.75) {
      quality = Math.max(0.75, quality * 0.85)
      uniforms.uQuality.value = quality
      renderer.setPixelRatio(baseDpr * quality)
      resize()
      slowFor = 0
    }
    raf = requestAnimationFrame(frame)
  }
  let paused = false
  const onVisibility = () => {
    cancelAnimationFrame(raf)
    if (!document.hidden && !paused) { last = performance.now(); raf = requestAnimationFrame(frame) }
  }
  document.addEventListener('visibilitychange', onVisibility)
  raf = requestAnimationFrame(frame)

  return {
    setTarget: s => { target = s },
    setPointer: (x, y) => pointerTarget.set(x, y),
    setPaused: p => { paused = p; onVisibility() },
    dispose: () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', onVisibility)
      observer.disconnect()
      material.dispose(); mesh.geometry.dispose(); renderer.dispose()
    },
  }
}
