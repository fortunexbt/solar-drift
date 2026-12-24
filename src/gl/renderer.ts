import type { Fork } from '../sim/analyst.ts'
import { type Body, RS } from '../sim/bodies.ts'
import { type Point, centroid, triangulate } from '../sim/geometry.ts'
import type { Catch, WakePoint } from '../sim/run.ts'
import { EDGE, FUSE, LIGHT_CYLINDER, type SystemKind } from '../sim/systems.ts'
import { Device, type Program, type Stream, type Target } from './device.ts'
import * as S from './shaders.ts'

export interface Camera { x: number; y: number; scale: number }
export interface Box { x: number; y: number; w: number; h: number }
export interface Frame {
  /** Seconds, for surface motion only. */
  now: number; dt: number
  seed: number; kind: SystemKind; camera: Camera
  bodies: readonly Body[]
  /** How far between the last tick and the next this frame falls. */
  blend: number
  ship: { x: number; y: number; vx: number; vy: number; surging: boolean; safe: number; /** Surge left from 0 to 1, or -1 to hide it. */ charge: number } | null
  wake: readonly WakePoint[]; wakeNow: number; wakeLife: number; cruise: number
  ghost: readonly Point[]; aim: readonly Point[]
  /** Suns the current line would catch. */
  armed: ReadonlySet<number>
  /** Lines that could be flown from here, how long they have been showing, and for how long they will. */
  fan: Fork | null; fanAge: number; fanLeft: number
  time: number; beam: number; spin: number; pulsar: number; blast: number
  clock: number; urgent: number; ring: number; contour: number
  title: number; dim: number; expose: number
}

/** Hydrogen, oxygen and dust in each system's sky, and how large the clouds are. */
const GAS: Record<SystemKind, [number, number, number, number]> = {
  cluster: [.10, .05, 1.1, 3.1], binary: [.16, .03, .9, 2.6], comets: [.02, .09, .8, 3.6],
  pulsar: [.13, .26, .5, 2.2], giant: [.22, .02, 1.5, 2.8], hole: [.05, .03, .7, 3.4],
}
interface Spark { x: number; y: number; vx: number; vy: number; age: number; life: number; size: number; temp: number; level: number; sink: Point | null }
interface Collapse { loop: Point[]; tri: number[]; mid: Point; suns: Catch['suns']; age: number }
interface Ember { wake: WakePoint[]; age: number }

const MAX_SPARKS = 1600

export class Renderer {
  private readonly dev: Device
  private readonly gl: WebGL2RenderingContext
  private readonly p: Record<'nebula' | 'sky' | 'hole' | 'body' | 'ribbon' | 'fill' | 'point' | 'field' | 'ship' | 'down' | 'up' | 'final', Program>
  private readonly bodies: Stream
  private readonly ribbon: Stream
  private readonly fill: Stream
  private readonly points: Stream
  private readonly shipQuad: Stream
  private readonly empty: WebGLVertexArrayObject
  private readonly nebula: Target
  private nebulaKey = ''
  private back: Target | null = null
  private scene: Target | null = null
  private mips: Target[] = []
  /** Only what gives off light, small and very blurred. It lights the dust, the name and the ship. */
  private lamps: Target[] = []
  private title: WebGLTexture
  private titleBox: Box = { x: 0, y: 0, w: 1, h: 1 }
  private sparks: Spark[] = []
  private collapses: Collapse[] = []
  private embers: Ember[] = []
  private width = 1
  private height = 1
  private px = 1
  /** Fraction of full resolution, lowered on machines that can't keep up. */
  quality = 1
  still = false

  constructor(canvas: HTMLCanvasElement) {
    const dev = this.dev = new Device(canvas), full = (fs: string) => dev.program(S.FULL_VS, fs)
    this.gl = dev.gl
    this.p = {
      nebula: full(S.NEBULA_FS), sky: full(S.SKY_FS), hole: full(S.HOLE_FS), field: full(S.FIELD_FS), down: full(S.DOWN_FS), up: full(S.UP_FS), final: full(S.FINAL_FS),
      body: dev.program(S.BODY_VS, S.BODY_FS), ship: dev.program(S.SHIP_VS, S.SHIP_FS), ribbon: dev.program(S.RIBBON_VS, S.RIBBON_FS),
      fill: dev.program(S.FILL_VS, S.FILL_FS), point: dev.program(S.POINT_VS, S.POINT_FS),
    }
    this.bodies = dev.stream([4, 4, 4], true); this.shipQuad = dev.stream([4, 4, 4], true)
    this.ribbon = dev.stream([4, 2]); this.fill = dev.stream([2]); this.points = dev.stream([4, 1])
    this.empty = this.gl.createVertexArray()
    this.nebula = dev.target(768, 768)
    this.title = dev.texture(1, 1)
  }
  ready(): boolean { return this.dev.ready() }
  get lost(): boolean { return this.gl.isContextLost() }

  resize(cssW: number, cssH: number, dpr: number): void {
    // Two device pixels per CSS pixel is as fine as a plasma ribbon needs. The cap keeps large displays near 4 megapixels.
    const px = Math.min(dpr, 2, Math.sqrt(4.2e6 / (cssW * cssH))) * this.quality
    const w = Math.max(2, Math.round(cssW * px)), h = Math.max(2, Math.round(cssH * px))
    this.px = px
    if (w === this.width && h === this.height && this.scene) return
    const canvas = this.gl.canvas as HTMLCanvasElement
    this.width = canvas.width = w; this.height = canvas.height = h
    for (const t of [this.back, this.scene, ...this.mips, ...this.lamps]) this.dev.free(t)
    this.back = this.dev.target(w, h); this.scene = this.dev.target(w, h); this.mips = []
    for (let i = 0, mw = w, mh = h; i < 6; i++) { mw = Math.max(2, mw >> 1); mh = Math.max(2, mh >> 1); this.mips.push(this.dev.target(mw, mh)) }
    this.lamps = []
    for (let i = 0, mw = Math.ceil(cssW / 6), mh = Math.ceil(cssH / 6); i < 5; i++) { this.lamps.push(this.dev.target(Math.max(2, mw), Math.max(2, mh))); mw = Math.ceil(mw / 2); mh = Math.ceil(mh / 2) }
  }

  /** Takes a drawing of the title in white on clear. Its place is in CSS pixels. */
  setTitle(image: HTMLCanvasElement, box: Box): void {
    const gl = this.gl
    gl.deleteTexture(this.title)
    this.title = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.title)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    for (const q of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, q, gl.LINEAR)
    for (const q of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, q, gl.CLAMP_TO_EDGE)
    this.titleBox = box
  }

  clearEffects(): void { this.sparks = []; this.collapses = []; this.embers = [] }

  private spark(x: number, y: number, vx: number, vy: number, life: number, size: number, temp: number, level: number, sink: Point | null = null): void {
    if (this.sparks.length < MAX_SPARKS) this.sparks.push({ x, y, vx, vy, age: 0, life, size, temp, level, sink })
  }
  caught(c: Catch): void {
    const mid = centroid(c.loop)
    this.collapses.push({ loop: c.loop, tri: triangulate(c.loop), mid, suns: c.suns, age: 0 })
    if (this.still) return
    for (const s of c.suns) {
      const n = Math.min(110, 30 + s.r * 2)
      for (let i = 0; i < n; i++) {
        const a = Math.random() * 6.283, r = s.r * Math.sqrt(Math.random()), v = 40 + Math.random() * 150
        this.spark(s.x + Math.cos(a) * r, s.y + Math.sin(a) * r, Math.cos(a + .9) * v, Math.sin(a + .9) * v, .6 + Math.random() * .8, 3 + Math.random() * 4, s.temp * (.8 + Math.random() * .5), 1.2 + Math.random() * 1.6, mid)
      }
    }
    for (let i = 0; i < c.loop.length; i += 2) {
      const p = c.loop[i]
      this.spark(p.x, p.y, (Math.random() - .5) * 60, (Math.random() - .5) * 60, .4 + Math.random() * .5, 3, 14000, 1.3, mid)
    }
  }
  cut(wake: readonly WakePoint[]): void {
    this.embers.push({ wake: [...wake], age: 0 })
    if (!this.still) for (const p of wake) if (Math.random() < .6) this.spark(p.x, p.y, (Math.random() - .5) * 70, (Math.random() - .5) * 70, .4 + Math.random() * .6, 3.5, 3000 + Math.random() * 3000, .9)
  }
  burst(x: number, y: number, temp: number, n: number, speed: number): void {
    if (this.still) n = Math.min(n, 12)
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, v = speed * (.2 + Math.random())
      this.spark(x, y, Math.cos(a) * v, Math.sin(a) * v, .4 + Math.random() * .9, 3 + Math.random() * 4, temp * (.7 + Math.random() * .6), 1.6)
    }
  }

  private common(p: Program, f: Frame): void {
    const gl = this.gl
    gl.useProgram(p.id)
    this.dev.bind(p, 'uBody', 0, this.dev.body)
    gl.uniform1f(p.at('uTime'), f.now % 3600)
    gl.uniform2f(p.at('uCam'), f.camera.x, f.camera.y)
    gl.uniform2f(p.at('uRes'), this.width, this.height)
    gl.uniform1f(p.at('uScale'), f.camera.scale * this.px)
  }
  private screen(): void { this.gl.bindVertexArray(this.empty); this.gl.drawArrays(this.gl.TRIANGLES, 0, 3) }

  draw(f: Frame): void {
    const { gl, dev, p } = this
    if (!this.scene || !this.back) return
    const hole = f.bodies.find(b => b.kind === 'hole')
    const lerp = (a: number, b: number) => a + (b - a) * f.blend
    gl.disable(gl.BLEND)

    const key = `${f.seed}/${f.kind}`
    if (key !== this.nebulaKey) {
      this.nebulaKey = key
      dev.into(this.nebula, this.nebula.w, this.nebula.h)
      this.common(p.nebula, f)
      gl.uniform1f(p.nebula.at('uSeed'), f.seed % 977 * .13 + f.kind.length * 5)
      gl.uniform4f(p.nebula.at('uGas'), ...GAS[f.kind])
      this.screen()
    }

    this.advance(f.dt)
    this.lightPass(f, lerp)

    // Sky first. With a hole in it, the sky goes to its own buffer and comes back bent.
    dev.into(hole ? this.back : this.scene, this.width, this.height)
    this.common(p.sky, f)
    dev.bind(p.sky, 'uNebula', 1, this.nebula.tex)
    dev.bind(p.sky, 'uLight', 2, this.lamps[1].tex)
    dev.bind(p.sky, 'uTitle', 3, this.title)
    gl.uniform1f(p.sky.at('uSeed'), f.seed % 613)
    gl.uniform1f(p.sky.at('uStars'), f.kind === 'hole' ? 1.5 : 1)
    gl.uniform4f(p.sky.at('uTitleBox'), this.titleBox.x, this.titleBox.y, this.titleBox.w, this.titleBox.h)
    gl.uniform1f(p.sky.at('uTitleOn'), f.title)
    gl.uniform1f(p.sky.at('uPx'), this.px)
    const lamp = new Float32Array(48); let lamps = 0
    for (const b of f.bodies) if (b.temp && b.kind !== 'comet' && lamps < 12) lamp.set([lerp(b.px, b.x), lerp(b.py, b.y), b.r * b.r * (b.temp > 20000 ? 9 : 1.6), b.temp], lamps++ * 4)
    gl.uniform4fv(p.sky.at('uLamp'), lamp); gl.uniform1i(p.sky.at('uLamps'), lamps)
    this.screen()
    if (hole) {
      dev.into(this.scene, this.width, this.height)
      this.common(p.hole, f)
      dev.bind(p.hole, 'uSky', 1, this.back.tex)
      gl.uniform2f(p.hole.at('uHole'), hole.x, hole.y)
      gl.uniform1f(p.hole.at('uRs'), RS); gl.uniform1f(p.hole.at('uFade'), 1)
      this.screen()
    }

    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    this.drawField(f)
    this.drawCollapseFill(f)
    this.drawBodies(f, lerp)
    this.drawRibbons(f)
    this.drawSparks(f)
    if (f.ship) {
      const s = f.ship, v = Math.hypot(s.vx, s.vy) || 1, q = this.shipQuad
      q.clear(); q.push(s.x, s.y, 12, 5, 6500, s.charge, 0, s.surging ? 1 : 0, s.vx / v, s.vy / v, Math.min(1, s.safe), 1)
      this.common(p.ship, f)
      dev.bind(p.ship, 'uLight', 2, this.lamps[1].tex)
      q.use(); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1)
    }
    gl.disable(gl.BLEND)
    this.bloom()

    dev.into(null, this.width, this.height)
    gl.useProgram(p.final.id)
    dev.bind(p.final, 'uScene', 0, this.scene.tex); dev.bind(p.final, 'uBloom', 1, this.mips[0].tex)
    gl.uniform2f(p.final.at('uRes'), this.width, this.height)
    gl.uniform1f(p.final.at('uGrain'), this.still ? 0 : f.now * 60 % 97 | 0)
    gl.uniform1f(p.final.at('uExpose'), f.expose); gl.uniform1f(p.final.at('uDim'), f.dim)
    const k = f.camera.scale * this.px
    gl.uniform4f(p.final.at('uWarp'), .5 - f.camera.x * k / this.width, .5 + f.camera.y * k / this.height, f.blast * k, f.blast > 0 && !this.still ? 9 * this.px : 0)
    this.screen()
  }

  private advance(dt: number): void {
    for (const c of this.collapses) c.age += dt
    for (const e of this.embers) e.age += dt
    this.collapses = this.collapses.filter(c => c.age < 1.1); this.embers = this.embers.filter(e => e.age < .7)
  }

  /** Lit surfaces must not light each other, or the picture runs away to white. So lights get a pass of their own. */
  private lightPass(f: Frame, lerp: (a: number, b: number) => number): void {
    const { gl, dev, lamps } = this, l = lamps[0]
    dev.into(l, l.w, l.h); gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    this.drawBodies(f, lerp); this.drawRibbons(f); this.drawCollapseFill(f)
    gl.disable(gl.BLEND)
    this.blur(l, lamps.slice(1), 1.1)
  }

  private drawField(f: Frame): void {
    const { gl, p } = this, q = p.field
    this.common(q, f)
    gl.uniform1f(q.at('uEdge'), EDGE); gl.uniform1f(q.at('uClock'), f.clock); gl.uniform1f(q.at('uUrgent'), f.urgent)
    gl.uniform1f(q.at('uContour'), f.contour); gl.uniform1f(q.at('uPx'), this.px); gl.uniform1f(q.at('uRing'), f.ring)
    const mass = new Float32Array(48); let n = 0
    for (const b of f.bodies) if (b.gm && n < 12) mass.set([b.x, b.y, b.gm, b.kind === 'hole' ? -2 : b.r * .8], n++ * 4)
    gl.uniform4fv(q.at('uMass'), mass); gl.uniform1i(q.at('uCount'), n)
    const beam = f.pulsar && f.bodies.some(b => b.kind === 'pulsar') ? 1 : 0, a = f.beam + f.spin * f.blend / 120
    gl.uniform4f(q.at('uBeam'), Math.cos(a), Math.sin(a), LIGHT_CYLINDER, beam * Math.sign(f.pulsar))
    gl.uniform2f(q.at('uBlast'), f.blast, Math.max(0, 1 - f.blast / (EDGE * 1.7)))
    this.screen()
  }

  private drawBodies(f: Frame, lerp: (a: number, b: number) => number): void {
    const { gl, p } = this, q = this.bodies, hole = f.bodies.find(b => b.kind === 'hole')
    q.clear()
    // Whatever comets orbit, their tails point away from it.
    const sun = f.bodies.find(b => b.gm > 0 && b.kind === 'star') ?? null
    for (const b of f.bodies) {
      if (b.kind === 'hole') continue
      const x = lerp(b.px, b.x), y = lerp(b.py, b.y), seed = b.id * 1.37 + f.seed % 89, armed = f.armed.has(b.id) ? 1 : 0
      if (b.kind === 'comet') {
        const dx = sun ? x - sun.x : -b.vx, dy = sun ? y - sun.y : -b.vy, d = Math.hypot(dx, dy) || 1
        q.push(x, y, b.r, 26, b.temp, seed, 3, Math.min(1, .3 + 70 / d) * (1 + armed * .25), dx / d, dy / d, 1, 1 + armed * .5)
      } else if (b.kind === 'giant') q.push(x, y, b.r, 2.3, b.temp * (1 + .12 * Math.max(0, f.time / FUSE - .8) * 5), seed, 1, Math.max(armed * .3, Math.max(0, (f.time / FUSE - .55) / .45) ** 2), 1, 0, 1, 1)
      else if (b.kind === 'pulsar') q.push(x, y, b.r, 10, b.temp, seed, 4, armed, Math.cos(f.beam), Math.sin(f.beam), 1, 1)
      else if (b.kind === 'dwarf') q.push(x, y, b.r, 9, b.temp, seed, 2, armed, 1, 0, 1, 1)
      else {
        // Near the hole a sun is drawn out along the line to it, as the inverse cube of distance.
        const dx = hole ? hole.x - x : 1, dy = hole ? hole.y - y : 0, d = Math.hypot(dx, dy) || 1, pull = hole ? Math.min(1.1, 9e4 / (d * d * d) * b.r / 18) : 0
        q.push(x, y, b.r, 3.4, b.temp, seed, 0, armed, dx / d, dy / d, 1 + pull, 1)
      }
    }
    for (const c of this.collapses) {
      const k = Math.min(1, c.age / .55), e = k * k
      if (k < 1) for (const s of c.suns) {
        const a = k * k * 3, dx = (s.x - c.mid.x) * (1 - e), dy = (s.y - c.mid.y) * (1 - e)
        q.push(c.mid.x + dx * Math.cos(a) - dy * Math.sin(a), c.mid.y + dx * Math.sin(a) + dy * Math.cos(a), Math.max(2, s.r * (1 - e)), 3.4, s.temp * (1 + k * 2), s.x, s.r < 9 ? 2 : 0, 1 + k * 5, 1, 0, 1, 1)
      }
    }
    if (!q.n) return
    this.common(p.body, f)
    q.use(); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, q.count)
  }

  private drawCollapseFill(f: Frame): void {
    const { gl, p } = this
    for (const c of this.collapses) {
      const k = Math.min(1, c.age / .5), e = 1 - k * k, q = this.fill
      if (k >= 1) continue
      q.clear()
      for (const i of c.tri) q.push(c.mid.x + (c.loop[i].x - c.mid.x) * e, c.mid.y + (c.loop[i].y - c.mid.y) * e)
      this.common(p.fill, f)
      const t = c.suns.reduce((n, s) => n + s.temp, 0) / c.suns.length
      gl.uniform4f(p.fill.at('uColor'), t < 6000 ? 1 : .7, .72, t < 6000 ? .42 : 1, (this.still ? .12 : .34) * (.3 + k) * (1 - k * .4))
      q.use(); gl.drawArrays(gl.TRIANGLES, 0, q.count)
    }
  }

  /** Writes a strip along points. Width and age come from callbacks so every ribbon shares one path. */
  private strip(points: readonly Point[], width: (i: number) => number, age: (i: number) => number, fast: (i: number) => number): void {
    const q = this.ribbon, n = points.length
    q.clear()
    let along = 0
    for (let i = 0; i < n; i++) {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)], p = points[i]
      const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1, w = width(i), g = age(i), v = fast(i)
      if (i) along += Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y)
      q.push(p.x - dy / l * w, p.y + dx / l * w, -1, g, along, v, p.x + dy / l * w, p.y - dx / l * w, 1, g, along, v)
    }
  }
  private ink(f: Frame, kind: number, alpha: number): void {
    const { gl, p } = this
    if (this.ribbon.count < 4) return
    this.common(p.ribbon, f)
    gl.uniform1f(p.ribbon.at('uKind'), kind); gl.uniform1f(p.ribbon.at('uAlpha'), alpha)
    this.ribbon.use(); gl.drawArrays(gl.TRIANGLE_STRIP, 0, this.ribbon.count)
  }
  private drawRibbons(f: Frame): void {
    const min = 1.6 / f.camera.scale
    if (f.ghost.length > 2) {
      const n = f.ghost.length
      this.strip(f.ghost, () => Math.max(2.2, min), i => 1 - i / n, () => 1); this.ink(f, 1, .5)
    }
    if (f.aim.length > 2) { const n = f.aim.length; this.strip(f.aim, () => Math.max(1.8, min), i => i / n, () => 1); this.ink(f, 2, .55) }
    for (const e of this.embers) {
      this.strip(e.wake, () => 6 + e.age * 20, () => .55 + Math.min(.44, e.age * .6), () => .5); this.ink(f, 0, Math.max(0, 1 - e.age / .7))
    }
    const w = f.wake
    if (w.length > 1) {
      const pts: Point[] = f.ship ? [...w, f.ship] : [...w], n = pts.length
      const age = (i: number) => i < w.length ? Math.min(1, (f.wakeNow - w[i].t) / f.wakeLife) : 0
      this.strip(pts, i => { const g = age(i); return Math.max(min * 1.4, 7.5 * Math.min(1, .35 + (n - 1 - i) / 9) * (1 - g * .55)) }, age, i => i < w.length ? w[i].v / f.cruise : 1)
      this.ink(f, 0, 1)
    }
    if (f.fan) this.drawFan(f, min)
    for (const c of this.collapses) {
      const k = Math.min(1, c.age / .5)
      if (k >= 1) continue
      const e = 1 - k * k, pts = [...c.loop, c.loop[0]].map(q => ({ x: c.mid.x + (q.x - c.mid.x) * e, y: c.mid.y + (q.y - c.mid.y) * e }))
      this.strip(pts, () => Math.max(5, min * 2), () => 0, () => 1); this.ink(f, 3, (this.still ? .5 : 1) * (1 - k * .3))
    }
  }

  /** The futures from one moment, growing out of the ship together. The line that pays most is drawn hot. */
  private drawFan(f: Frame, min: number): void {
    const fan = f.fan!, grow = this.still ? 1 : 1 - (1 - Math.min(1, f.fanAge / .9)) ** 3, leave = Math.min(1, Math.max(0, (f.fanLeft - f.fanAge) / .4))
    const points = (p: readonly number[]) => { const n = Math.max(2, Math.ceil(p.length / 2 * grow)), out: Point[] = []; for (let i = 0; i < n && i * 2 + 1 < p.length; i++) out.push({ x: p[i * 2], y: p[i * 2 + 1] }); return out }
    for (const o of fan.options) if (!o.best) { this.strip(points(o.path), () => Math.max(1.9, min * 1.2), () => 0, () => 1); this.ink(f, 4, .26 * leave) }
    if (fan.gain) { this.strip(points(fan.mine), () => Math.max(3, min * 2), () => 0, () => 1); this.ink(f, 5, 1.2 * leave) }
    const best = fan.options.find(o => o.best)
    if (best) { const settle = this.still ? 1 : Math.min(1, Math.max(0, (f.fanAge - .7) / .5)); this.strip(points(best.path), () => 8, () => 0, () => 1); this.ink(f, 4, .3 * leave); this.ink(f, 3, settle * leave * 1.15) }
  }

  private drawSparks(f: Frame): void {
    const { gl, p } = this, q = this.points, dt = f.dt
    q.clear()
    let keep = 0
    for (const s of this.sparks) {
      s.age += dt
      if (s.age >= s.life) continue
      if (s.sink) { const dx = s.sink.x - s.x, dy = s.sink.y - s.y, d = Math.hypot(dx, dy) + 12; s.vx += dx / d * 620 * dt; s.vy += dy / d * 620 * dt }
      const drag = Math.exp(-dt * (s.sink ? 2.6 : 1.8))
      s.vx *= drag; s.vy *= drag; s.x += s.vx * dt; s.y += s.vy * dt
      const left = 1 - s.age / s.life
      q.push(s.x, s.y, s.size * (.5 + left), s.temp * (.4 + .6 * left), s.level * left)
      this.sparks[keep++] = s
    }
    this.sparks.length = keep
    if (!q.n) return
    this.common(p.point, f)
    q.use(); gl.drawArrays(gl.POINTS, 0, q.count)
  }

  private bloom(): void { this.blur(this.scene!, this.mips, .85) }
  /** Halves the picture down a chain and adds it back up, which spreads light widely for little work. */
  private blur(source: Target, chain: Target[], gain: number): void {
    const { gl, dev, p } = this
    gl.useProgram(p.down.id)
    let from = source
    chain.forEach((m, i) => {
      dev.into(m, m.w, m.h); dev.bind(p.down, 'uTex', 0, from.tex)
      gl.uniform2f(p.down.at('uTexel'), 1 / from.w, 1 / from.h); gl.uniform1f(p.down.at('uFirst'), i ? 0 : 1)
      this.screen(); from = m
    })
    gl.useProgram(p.up.id); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE)
    for (let i = chain.length - 1; i > 0; i--) {
      const a = chain[i], b = chain[i - 1]
      dev.into(b, b.w, b.h); dev.bind(p.up, 'uTex', 0, a.tex)
      gl.uniform2f(p.up.at('uTexel'), 1 / a.w, 1 / a.h); gl.uniform1f(p.up.at('uGain'), gain)
      this.screen()
    }
    gl.disable(gl.BLEND)
  }
}
