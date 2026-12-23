import { blackbody } from '../sim/stars.ts'

export interface Target { fbo: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number }
export interface Program { id: WebGLProgram; at(name: string): WebGLUniformLocation | null }

/** The few WebGL2 calls the game needs, with programs compiled off the main thread where the browser allows it. */
export class Device {
  readonly gl: WebGL2RenderingContext
  readonly body: WebGLTexture
  private readonly half: boolean
  private readonly parallel: { COMPLETION_STATUS_KHR: number } | null
  private pending: WebGLProgram[] = []

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' })
    if (!gl) throw new Error('WebGL2 is not available')
    this.gl = gl
    this.half = !!(gl.getExtension('EXT_color_buffer_float') ?? gl.getExtension('EXT_color_buffer_half_float'))
    this.parallel = gl.getExtension('KHR_parallel_shader_compile')
    this.body = this.texture(256, 1, new Float32Array(Array.from({ length: 256 }, (_, i) => [...blackbody(1000 * 40 ** (i / 255)), 1]).flat()))
  }

  program(vs: string, fs: string): Program {
    const gl = this.gl, id = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(id, s)
    }
    gl.linkProgram(id)
    this.pending.push(id)
    const cache = new Map<string, WebGLUniformLocation | null>()
    return { id, at: name => { let u = cache.get(name); if (u === undefined) { u = gl.getUniformLocation(id, name); cache.set(name, u) } return u } }
  }
  /** True once every program has linked. Asking for the status any earlier would block the page. */
  ready(): boolean {
    const { gl, parallel } = this
    if (parallel && this.pending.some(p => !gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR))) return false
    for (const p of this.pending) if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
      const logs = gl.getAttachedShaders(p)!.map(s => gl.getShaderInfoLog(s)).join('\n')
      throw new Error(`Shader failed to link: ${gl.getProgramInfoLog(p)}\n${logs}`)
    }
    this.pending = []
    return true
  }

  texture(w: number, h: number, data: Float32Array | null = null): WebGLTexture {
    const gl = this.gl, tex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, tex)
    if (data) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.FLOAT, data)
    else gl.texStorage2D(gl.TEXTURE_2D, 1, this.half ? gl.RGBA16F : gl.RGBA8, w, h)
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR)
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE)
    return tex
  }
  target(w: number, h: number): Target {
    const gl = this.gl, tex = this.texture(w, h), fbo = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT)
    return { fbo, tex, w, h }
  }
  free(t: Target | null): void { if (t) { this.gl.deleteFramebuffer(t.fbo); this.gl.deleteTexture(t.tex) } }

  into(t: Target | null, w: number, h: number): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fbo : null); gl.viewport(0, 0, w, h)
  }
  bind(p: Program, name: string, unit: number, tex: WebGLTexture): void {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(p.at(name), unit)
  }

  /** A growable vertex stream. Attributes are floats laid out back to back. */
  stream(sizes: number[], instanced = false): Stream { return new Stream(this.gl, sizes, instanced) }
}

export class Stream {
  data = new Float32Array(1024)
  n = 0
  private readonly gl: WebGL2RenderingContext
  private readonly vao: WebGLVertexArrayObject
  private readonly buf: WebGLBuffer
  readonly stride: number
  private room = 0
  constructor(gl: WebGL2RenderingContext, sizes: number[], instanced: boolean) {
    this.gl = gl; this.vao = gl.createVertexArray(); this.buf = gl.createBuffer(); this.stride = sizes.reduce((a, b) => a + b, 0)
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf)
    let at = 0
    sizes.forEach((s, i) => {
      gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, s, gl.FLOAT, false, this.stride * 4, at * 4)
      if (instanced) gl.vertexAttribDivisor(i, 1)
      at += s
    })
    gl.bindVertexArray(null)
  }
  clear(): void { this.n = 0 }
  push(...v: number[]): void {
    if (this.n + v.length > this.data.length) { const d = new Float32Array(this.data.length * 2); d.set(this.data); this.data = d }
    for (let i = 0; i < v.length; i++) this.data[this.n++] = v[i]
  }
  get count(): number { return this.n / this.stride }
  /** Uploads and binds. */
  use(): void {
    const gl = this.gl
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf)
    if (this.room < this.data.length) { gl.bufferData(gl.ARRAY_BUFFER, this.data.length * 4, gl.DYNAMIC_DRAW); this.room = this.data.length }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.n)
  }
}
