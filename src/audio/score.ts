import type { SystemKind } from '../sim/systems.ts'

/** Semitones above the root. Each system has its own mode, all built on the same low A. */
const MODES: Record<SystemKind, number[]> = {
  cluster: [0, 2, 4, 7, 9], binary: [0, 2, 3, 7, 9], comets: [0, 2, 4, 6, 9],
  pulsar: [0, 1, 5, 7, 8], giant: [0, 2, 3, 7, 8], hole: [0, 1, 3, 6, 7],
}
const ROOT = 55, BEAT = .31, MAX_VOICES = 12

interface Voice { degree: number; every: number; next: number; bright: number; level: number; pan: number }
/** What the score listens to, read from the simulation once a frame. */
export interface Heard { speed: number; surging: boolean; grazing: boolean; clockRate: number; fuse: number; seconds: number; flying: boolean }

/** Which step of the scale a star sings: a dwarf sits near the top, a giant near the bottom. */
export function degreeFor(mass: number): number {
  return Math.max(0, Math.min(14, Math.round(11 - 3.1 * Math.log2(Math.max(.2, mass)))))
}
/** Beats between a star's notes. Heavier stars ring less often, and no two neighbours share a length, so the pattern keeps shifting. */
export function beatsFor(mass: number, index: number): number {
  return [5, 7, 8, 9, 11, 13, 16][Math.max(0, Math.min(6, Math.round(Math.log2(Math.max(.4, mass)) * 1.4 + 1.6)))] + index % 2
}

/** The whole score is synthesised. Every sun you catch joins in and stays for the rest of the run. */
export class Score {
  private ctx: AudioContext | null = null
  private out!: GainNode
  private tone!: BiquadFilterNode
  private wet!: GainNode
  private noise!: AudioBuffer
  private wind!: { gain: GainNode; filter: BiquadFilterNode }
  private drone!: { gain: GainNode; filter: BiquadFilterNode; oscs: OscillatorNode[] }
  private shimmer!: GainNode
  private voices: Voice[] = []
  private mode = MODES.cluster
  private timer = 0
  private shift = 0
  private tickAt = 99
  private rumble: { gain: GainNode } | null = null
  on = false

  /** Must run inside a tap or key press the first time. */
  async enable(on: boolean): Promise<void> {
    this.on = on
    if (on && !this.ctx) this.build()
    if (!this.ctx) return
    if (on) await this.ctx.resume()
    this.out.gain.setTargetAtTime(on ? .75 : 0, this.ctx.currentTime, .08)
    if (!on) setTimeout(() => { if (!this.on) void this.ctx?.suspend() }, 400)
  }
  suspend(): void { if (this.ctx?.state === 'running') void this.ctx.suspend() }
  wake(): void { if (this.on) void this.ctx?.resume() }

  private build(): void {
    const c = this.ctx = new AudioContext({ latencyHint: 'interactive' }), g = (v: number) => { const n = c.createGain(); n.gain.value = v; return n }
    this.out = g(0)
    const press = c.createDynamicsCompressor()
    press.threshold.value = -16; press.ratio.value = 5; press.release.value = .2
    this.out.connect(press).connect(c.destination)
    this.tone = c.createBiquadFilter(); this.tone.type = 'lowpass'; this.tone.frequency.value = 9000; this.tone.connect(this.out)
    // A four-second hall made from decaying noise.
    const n = c.sampleRate * 4, hall = c.createBuffer(2, n, c.sampleRate)
    for (let ch = 0; ch < 2; ch++) { const d = hall.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3.4 * Math.min(1, i / 900) }
    const verb = c.createConvolver(); verb.buffer = hall
    this.wet = g(.5); this.wet.connect(verb).connect(this.tone)
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate)
    const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1

    const loop = c.createBufferSource(); loop.buffer = this.noise; loop.loop = true
    const wf = c.createBiquadFilter(); wf.type = 'bandpass'; wf.Q.value = .8; wf.frequency.value = 300
    const wg = g(0); loop.connect(wf).connect(wg).connect(this.tone); loop.start(); this.wind = { gain: wg, filter: wf }

    const df = c.createBiquadFilter(); df.type = 'lowpass'; df.frequency.value = 180; df.Q.value = .7
    const dg = g(0), oscs = [ROOT, ROOT * 1.003, ROOT * 1.5].map((f, i) => { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; const l = g(i === 2 ? .3 : .5); o.connect(l).connect(df); o.start(); return o })
    df.connect(dg).connect(this.tone); dg.connect(this.wet); this.drone = { gain: dg, filter: df, oscs }

    const so = c.createOscillator(), so2 = c.createOscillator(); so.frequency.value = ROOT * 24; so2.frequency.value = ROOT * 24 * 1.503
    this.shimmer = g(0); so.connect(this.shimmer); so2.connect(this.shimmer); this.shimmer.connect(this.wet); so.start(); so2.start()
    this.timer = window.setInterval(() => this.schedule(), 60)
  }

  private pitch(degree: number): number {
    const m = this.mode, octave = Math.floor(degree / m.length)
    return ROOT * 2 * 2 ** (octave + m[degree % m.length] / 12)
  }
  /** One bell: two sine partials and an FM strike whose brightness follows the star's temperature. */
  private ring(at: number, freq: number, level: number, bright: number, pan: number, length = 2.2): void {
    const c = this.ctx!, amp = c.createGain(), side = c.createStereoPanner(), o = c.createOscillator(), m = c.createOscillator(), depth = c.createGain()
    side.pan.value = pan; o.frequency.value = freq; m.frequency.value = freq * (bright > .5 ? 3.01 : 2.005)
    o.detune.value = m.detune.value = this.shift
    depth.gain.setValueAtTime(freq * (.4 + bright * 2.4), at); depth.gain.exponentialRampToValueAtTime(1, at + length * .35)
    amp.gain.setValueAtTime(0, at); amp.gain.linearRampToValueAtTime(level, at + .008); amp.gain.exponentialRampToValueAtTime(.0005, at + length)
    m.connect(depth).connect(o.frequency); o.connect(amp).connect(side); side.connect(this.tone); side.connect(this.wet)
    o.start(at); m.start(at); o.stop(at + length); m.stop(at + length)
  }
  private hiss(at: number, from: number, to: number, length: number, level: number, q = 1.2, swell = false): void {
    const c = this.ctx!, s = c.createBufferSource(), f = c.createBiquadFilter(), a = c.createGain()
    s.buffer = this.noise; f.type = 'bandpass'; f.Q.value = q
    f.frequency.setValueAtTime(from, at); f.frequency.exponentialRampToValueAtTime(to, at + length)
    a.gain.setValueAtTime(swell ? .0005 : level, at); a.gain.exponentialRampToValueAtTime(swell ? level : .0005, at + length * (swell ? .8 : 1)); if (swell) a.gain.linearRampToValueAtTime(0, at + length)
    s.connect(f).connect(a); a.connect(this.tone); a.connect(this.wet)
    s.start(at, Math.random()); s.stop(at + length + .02)
  }
  private thud(at: number, from: number, to: number, length: number, level: number): void {
    const c = this.ctx!, o = c.createOscillator(), a = c.createGain()
    o.frequency.setValueAtTime(from, at); o.frequency.exponentialRampToValueAtTime(to, at + length * .7)
    a.gain.setValueAtTime(level, at); a.gain.exponentialRampToValueAtTime(.0005, at + length)
    o.connect(a).connect(this.out); o.start(at); o.stop(at + length)
  }
  private schedule(): void {
    const c = this.ctx
    if (!c || c.state !== 'running') return
    this.voices.forEach((v, i) => {
      if (v.next < c.currentTime - .5) v.next = c.currentTime + .05
      while (v.next < c.currentTime + .15) {
        const old = (this.voices.length - i) / MAX_VOICES
        this.ring(v.next, this.pitch(v.degree), v.level * (1 - .55 * old), v.bright, v.pan)
        v.next += v.every * BEAT
      }
    })
  }

  private get live(): AudioContext | null { return this.on && this.ctx?.state === 'running' ? this.ctx : null }

  begin(): void {
    this.voices = []; this.tickAt = 99
    if (this.ctx) for (const o of this.drone.oscs) o.detune.cancelScheduledValues(0)
  }
  enter(kind: SystemKind): void { this.mode = MODES[kind]; this.stopRumble() }

  update(h: Heard): void {
    const c = this.live
    if (!c) return
    const t = c.currentTime
    // Light and sound climbing out of the hole's gravity lose pitch together.
    this.shift = 1200 * Math.log2(Math.max(.25, h.clockRate))
    for (const o of this.drone.oscs) o.detune.setTargetAtTime(h.flying ? this.shift : 0, t, .1)
    this.tone.frequency.setTargetAtTime(h.flying ? 900 + 9500 * h.clockRate ** 6 : 2600, t, .12)
    this.wind.gain.gain.setTargetAtTime(h.flying ? .012 + .05 * Math.max(0, h.speed - .8) + (h.surging ? .05 : 0) : 0, t, .12)
    this.wind.filter.frequency.setTargetAtTime(240 + 700 * h.speed + (h.surging ? 700 : 0), t, .1)
    this.drone.gain.gain.setTargetAtTime(h.flying ? .16 : .09, t, .5)
    this.drone.filter.frequency.setTargetAtTime(130 + 190 * h.speed * (h.surging ? 1.8 : 1), t, .25)
    this.shimmer.gain.setTargetAtTime(h.flying && h.grazing ? .035 : 0, t, .06)
    if (h.fuse < 5 && h.fuse > 0 && h.flying) {
      if (!this.rumble) { const g = c.createGain(), s = c.createBufferSource(), f = c.createBiquadFilter(); s.buffer = this.noise; s.loop = true; f.type = 'lowpass'; f.frequency.value = 90; g.gain.value = 0; s.connect(f).connect(g).connect(this.out); s.start(); this.rumble = { gain: g } }
      this.rumble.gain.gain.setTargetAtTime(1.1 * (1 - h.fuse / 5) ** 2, t, .1)
    } else this.stopRumble()
    const s = Math.ceil(h.seconds)
    if (h.flying && s <= 10 && s < this.tickAt && s > 0) this.thud(t, 180, 90, .12, .3)
    this.tickAt = s
  }
  private stopRumble(): void { if (this.rumble && this.ctx) { this.rumble.gain.gain.setTargetAtTime(0, this.ctx.currentTime, .05); this.rumble = null } }

  catch(suns: readonly { mass: number; temp: number; x: number }[], chain: number): void {
    const c = this.live, t = c?.currentTime ?? 0
    const joined = [...suns].sort((a, b) => b.mass - a.mass).map((s, i) => {
      const degree = degreeFor(s.mass), bright = Math.min(1, Math.log2(s.temp / 2500) / 3), pan = Math.max(-.8, Math.min(.8, s.x / 420))
      if (c) this.ring(t + i * .09, this.pitch(degree), .3, bright, pan, 3.4)
      const every = beatsFor(s.mass, this.voices.length + i)
      return { degree, every, next: Math.ceil(t / BEAT + every / 2) * BEAT, bright: bright * .6, level: .085, pan }
    })
    this.voices.push(...joined); if (this.voices.length > MAX_VOICES) this.voices.splice(0, this.voices.length - MAX_VOICES)
    if (!c) return
    this.thud(t, 130, 38, .5, .5)
    this.hiss(t, 400, 3800, .34, .1, 1.5, true)
    for (let i = 1; i < Math.min(5, chain); i++) this.ring(t + .12 + i * .06, this.pitch(10 + i * 2), .06, .8, 0, 1.2)
  }
  empty(): void { const c = this.live; if (c) this.hiss(c.currentTime, 900, 220, .3, .08) }
  hit(): void { const c = this.live; if (c) { this.thud(c.currentTime, 90, 30, .7, .8); this.hiss(c.currentTime, 2600, 160, .5, .22, .6) } }
  cut(): void { const c = this.live; if (c) for (let i = 0; i < 6; i++) this.hiss(c.currentTime + i * .03 * Math.random() * 2, 3000 + Math.random() * 3000, 900, .07, .12, 4) }
  /** A pulsar sweeping past, heard as the short pulse a radio telescope hears. */
  pulse(near: number): void { const c = this.live; if (c) { this.thud(c.currentTime, 74, 58, .16, .25 + .3 * near); this.hiss(c.currentTime, 1800, 1200, .06, .05 + .12 * near, 3) } }
  nova(): void { const c = this.live; if (c) { const t = c.currentTime; this.thud(t, 70, 19, 3.4, 1); this.hiss(t, 3200, 60, 3.2, .5, .4); this.stopRumble() } }
  lost(): void { const c = this.live; if (c) { const t = c.currentTime; this.ring(t, this.pitch(3), .16, .1, 0, 1.6); this.ring(t + .16, this.pitch(1), .16, .1, 0, 2) } }
  clear(): void { const c = this.live; if (c) [0, 2, 4, 5, 7].forEach((d, i) => this.ring(c.currentTime + .25 + i * .11, this.pitch(5 + d), .13, .5, (i - 2) * .3, 3)) }
  pick(): void { const c = this.live; if (c) { this.ring(c.currentTime, this.pitch(7), .2, .7, 0, 2); this.ring(c.currentTime + .08, this.pitch(9), .2, .7, 0, 2.6) } }
  /** The clock runs out: everything still ringing sinks an octave. */
  over(): void {
    const c = this.live
    if (!c) return
    for (const o of this.drone.oscs) o.detune.setTargetAtTime(-1200, c.currentTime, .7)
    this.hiss(c.currentTime, 1400, 90, 1.6, .16, .8); this.voices.forEach((v, i) => { if (i % 2) v.next += 4 })
  }
  dispose(): void { clearInterval(this.timer); void this.ctx?.close(); this.ctx = null }
}
