import './style.css'
import { Score } from './audio/score.ts'
import { type Frame, Renderer } from './gl/renderer.ts'
import type { Fork } from './sim/analyst.ts'
import type { Body } from './sim/bodies.ts'
import type { Point } from './sim/geometry.ts'
import { PERKS } from './sim/perks.ts'
import { Pilot } from './sim/pilot.ts'
import { decode, encode, fingerprint, refly } from './sim/replay.ts'
import { FORK, HOLD, NEUTRAL, PICK, type Phase, Run, SKIP, TICK, type RunEvent } from './sim/run.ts'
import { css } from './sim/stars.ts'
import { EDGE, FUSE, SYSTEMS, type SystemKind } from './sim/systems.ts'
import { Analysis } from './ui/analysis.ts'
import type { Answer, Ask } from './ui/analyst.worker.ts'
import { Controls } from './ui/controls.ts'
import { $, clock, num, skyName, suns, today } from './ui/dom.ts'
import { Ghost } from './ui/ghost.ts'
import opening from './ui/opening.json'
import { drawPlate, drawSheet } from './ui/plate.ts'
import { Store } from './ui/store.ts'

const STEP = TICK * HOLD
const canvas = $<HTMLCanvasElement>('space'), calm = matchMedia('(prefers-reduced-motion: reduce)')
const store = new Store(), score = new Score(), analysis = new Analysis()
const controls = new Controls(canvas, { left: $('pad-left'), right: $('pad-right'), surge: $('pad-surge') })

let renderer: Renderer | null = null
type Mode = 'title' | 'run' | 'watch' | 'result'
let mode: Mode = 'title'
let run = new Run(1)
let ghost: Ghost | null = null
let paused = false
/** A taken-over flight waits for the first touch of the rudder. */
let held = false
let acc = 0, last = performance.now(), now = 0
let slow = 0, punch = 0, shake = 0, flash = 0, fade = 0
/** Something to do once an animation has had its moment. */
let after: { at: number; go: () => void } | null = null
let aim: Point[] = [], armed = new Set<number>(), aimAt = 0
let shown = 0, lastSay = 0, hudAt = 0

// ---------------------------------------------------------------- camera

const view = { x: 0, y: 0, scale: 1 }
let W = innerWidth, H = innerHeight
const touch = () => matchMedia('(pointer: coarse)').matches
/** Screen space the pads and readouts take from the top and bottom. */
function insets(): [number, number] { return W <= 760 ? [mode === 'title' ? 0 : 108, touch() && mode === 'run' ? 118 : 0] : [0, 0] }

function aimCamera(dt: number, snap = false): void {
  const s = run.ship, [top, bottom] = insets()
  let scale: number, x: number, y: number
  if (mode === 'title') {
    const wide = W > 760
    scale = wide ? Math.max(W / 1330, H / 860) : W / 640
    // The arena sits right of the name on a wide screen and below it on a phone.
    x = wide ? -W * .215 / scale : 0
    y = wide ? 0 : -(H * .035) / scale
  } else {
    const fit = Math.min(W, H - top - bottom) / (2 * EDGE + 74)
    scale = Math.max(fit, W <= 760 ? W / 640 : .6)
    const halfW = W / 2 / scale, halfH = (H - top - bottom) / 2 / scale, reach = EDGE + 36
    const near = (v: number, half: number) => Math.max(-Math.max(0, reach - half), Math.min(Math.max(0, reach - half), v))
    x = near(s.x + s.vx * .3, halfW); y = near(s.y + s.vy * .3, halfH) + (bottom - top) / 2 / scale
  }
  const k = snap ? 1 : 1 - Math.exp(-dt * 3.2)
  view.x += (x - view.x) * k; view.y += (y - view.y) * k; view.scale += (scale - view.scale) * (snap ? 1 : 1 - Math.exp(-dt * 4))
}
const toWorld = (x: number, y: number): Point => ({ x: (x - W / 2) / view.scale + view.x, y: (y - H / 2) / view.scale + view.y })
const toScreen = (p: Point): Point => ({ x: (p.x - view.x) * view.scale + W / 2, y: (p.y - view.y) * view.scale + H / 2 })
controls.toWorld = toWorld

// ---------------------------------------------------------------- words over the scene

/** `side` hangs the words off the lower or upper right of a point instead of centring them on it. */
interface Mark { el: HTMLElement; at: Point; rise: number; age: number; life: number; side?: 'above' | 'below' }
let marks: Mark[] = []
function pop(at: Point, text: string, small: string, color: string): void {
  const el = document.createElement('span'), s = document.createElement('small')
  el.className = 'pop'; el.textContent = text; el.style.color = color; s.textContent = small; el.append(s)
  $('marks').append(el); marks.push({ el, at: { ...at }, rise: 30, age: 0, life: 1.7 })
}
const gifts = new Map<number, HTMLElement>()
function placeMarks(dt: number): void {
  for (const m of marks) {
    m.age += dt
    const p = toScreen(m.at), k = m.age / m.life, inX = m.side ? Math.min(W - m.el.offsetWidth - 24, p.x + 12) : Math.max(80, Math.min(W - 80, p.x)), inY = Math.max(90, Math.min(H - 60, p.y - (calm.matches ? 0 : m.rise * (1 - (1 - k) ** 3))))
    m.el.style.transform = `translate(${inX}px, ${inY}px) translate(${m.side ? '0, ' + (m.side === 'above' ? '-70%' : '20%') : '-50%, -50%'})`; m.el.style.opacity = String(Math.min(1, (1 - k) * 3))
    if (k >= 1) m.el.remove()
  }
  marks = marks.filter(m => m.age < m.life)
  const show = mode === 'run' && (run.phase === 'ready' || run.phase === 'flying') && !paused
  for (const [id, el] of gifts) if (!show || !run.system.bodies.some(b => b.id === id && b.gift >= 0)) { el.remove(); gifts.delete(id) }
  if (!show) return
  for (const b of run.system.bodies) if (b.gift >= 0 && !run.perks.includes(b.gift)) {
    let el = gifts.get(b.id)
    if (!el) { el = document.createElement('span'); $('marks').append(el); gifts.set(b.id, el) }
    if (el.textContent !== PERKS[b.gift].name) el.textContent = PERKS[b.gift].name
    const p = toScreen(b), below = p.y + (b.r + 9) * view.scale
    el.style.transform = `translate(${p.x}px, ${below}px) translate(-50%, 0)`
    // Half a name at the edge of a phone tells you nothing.
    el.style.opacity = Math.abs(p.x - W / 2) > W / 2 - 46 ? '0' : run.phase === 'ready' ? '1' : '.62'
  }
}
function clearMarks(): void { $('say').classList.remove('on'); for (const m of marks) m.el.remove(); marks = []; for (const el of gifts.values()) el.remove(); gifts.clear() }

let sayTimer = 0
function say(text: string, ms = 1900): void {
  if (performance.now() - lastSay < 250) return
  lastSay = performance.now()
  $('say').textContent = text; $('say').classList.add('on')
  clearTimeout(sayTimer); sayTimer = window.setTimeout(() => $('say').classList.remove('on'), ms)
}

// ---------------------------------------------------------------- modes

const panels = ['title', 'hud', 'brief', 'pads', 'draft', 'paused', 'result', 'watching', 'pause'] as const
function show(...ids: (typeof panels)[number][]): void { for (const p of panels) $(p).hidden = !ids.includes(p) }
function layoutFor(): void {
  document.body.dataset.mode = mode
  if (mode === 'title') show('title')
  else if (mode === 'result') show('result')
  else if (mode === 'watch') show('hud', 'watching')
  else if (paused) show('hud', 'paused')
  else if (run.phase === 'draft' && !after) show('draft')
  else show('hud', 'pause', ...(touch() ? ['pads' as const] : []), ...(run.phase === 'ready' || held ? ['brief' as const] : []))
  controls.enabled = mode === 'run' && !paused && run.phase !== 'draft'
}

function enterSystem(): void {
  renderer?.clearEffects(); aim = []; armed.clear(); acc = 0; fade = calm.matches ? .6 : 1
  score.enter(run.system.kind)
  const info = SYSTEMS[run.system.kind], lap = Math.floor(run.depth / 6)
  $('sky-name').textContent = info.name
  $('brief-name').textContent = lap ? `${info.name}, ${lap === 1 ? 'heavier' : `${lap} times heavier`}` : info.name
  $('brief-rule').textContent = info.rule
  $('brief-keys').innerHTML = keysHint()
  drawPips()
}
function keysHint(): string {
  if (held) return 'The flight is yours. It moves when you do.'
  if (run.depth > 0) return 'Nothing moves until you steer.'
  return touch() ? 'Hold a pad to steer and launch, or drag where you want to go.' : '<kbd>Left</kbd> and <kbd>Right</kbd> steer, <kbd>Space</kbd> surges. You can also drag. Nothing moves until you steer.'
}
function drawPips(): void {
  $('pips').replaceChildren(...run.prey.sort((a, b) => b.mass - a.mass).map(b => {
    const li = document.createElement('li'), d = Math.max(6, Math.min(18, b.r * .42))
    li.style.cssText = `width:${d}px;height:${d}px;background:${b.kind === 'comet' ? '#9fe8c4' : css(b.temp)}`
    li.ariaLabel = b.kind === 'comet' ? 'comet' : b.kind
    return li
  }))
}

function startRun(from: Run, rival: Ghost | null, waiting = false): void {
  mode = 'run'; run = from; ghost = rival; held = waiting; paused = false; after = null; slow = 0; shown = run.light
  analysis.reset(); clearMarks(); score.begin()
  enterSystem(); if (waiting) fade = 0
  aimCamera(0, !waiting || W <= 760); layoutFor(); updateHud(true); canvas.focus({ preventScroll: true })
  if (run.phase === 'draft') openDraft()
}

function rivalFor(seed: number): Ghost {
  const best = store.sky(seed)
  return best ? new Ghost(seed, 'your best', best.code) : new Ghost(seed, 'the autopilot', null)
}
function flySky(seed: number, rival = rivalFor(seed)): void { startRun(new Run(seed), rival) }

function takeOver(source: { seed: number; log: readonly number[] }, at: number, original: string | null): void {
  let from = refly(source.seed, source.log, at)
  // The last instant of a run is no place to start from. Give them ten seconds.
  if (from.phase === 'over') from = refly(source.seed, source.log, Math.max(0, at - 600))
  from.step(FORK)
  startRun(from, original ? new Ghost(source.seed, 'the first flight', original) : null, from.phase === 'flying')
}

function setPaused(on: boolean): void {
  if (mode !== 'run' || run.phase === 'over' || run.phase === 'draft' || paused === on) return
  paused = on; controls.release(); acc = 0; layoutFor()
  if (on) $('resume').focus(); else canvas.focus({ preventScroll: true })
}

// ---------------------------------------------------------------- title: a flight that keeps showing its other futures

interface Title { run: Run; tape: number[]; at: number; fork: Fork | null; hold: number; linger: number; pilot: Pilot; waiting: boolean }
let title: Title
let titleWorker: Worker | null = null, titleId = 0
function openTitle(): void {
  mode = 'title'; ghost = null; paused = false; after = null; held = false
  analysis.reset(); clearMarks(); score.begin()
  const tape = decode(opening.code)!, fork = opening.fork as Fork
  run = refly(tape.seed, tape.log)
  title = { run, tape: decode(opening.next)!.log, at: run.log.length, fork, hold: 0, linger: HOLD_FIRST, pilot: new Pilot(), waiting: false }
  renderer?.clearEffects(); score.enter(run.system.kind)
  aimCamera(0, true); fade = 0; layoutFor(); titleNote(); labelFork()
}
function titleNote(): void {
  const seed = link?.seed ?? today(), best = store.sky(seed), old = store.firstVersionBest
  $('fly').textContent = link?.log ? 'Race this run' : link ? `Fly ${skyName(link.seed)}` : 'Fly today\u2019s sky'
  $('fly-other').textContent = link?.log ? 'Watch it' : 'Fly a random sky'
  $('title-note').textContent = link?.log ? `Someone sent you ${skyName(link.seed)}, flown for ${num(link.light)} light. I re-flew their inputs here to get that number.`
    : best ? `Your best on ${skyName(seed)} is ${num(best.light)} light.`
      : old && !store.flights ? `The rules are new, so your old best of ${num(old)} stays with the old game.` : 'Everyone gets the same sky until midnight UTC.'
}
/** Asks the worker what else could be flown from where the title flight is now. */
function askTitle(): void {
  title.waiting = true
  const seen = title.run
  if (!titleWorker) {
    titleWorker = new Worker(new URL('./ui/analyst.worker.ts', import.meta.url), { type: 'module' })
    titleWorker.onmessage = (e: MessageEvent<Answer>) => {
      if (e.data.id !== titleId || !e.data.done || mode !== 'title') return
      const f = e.data.forks[0]
      title.waiting = false; title.fork = f; title.hold = 0; title.linger = HOLD_FAN
      if (f) { title.tape = f.log.length ? f.log.filter(s => s !== FORK) : []; labelFork() }
    }
  }
  titleWorker.postMessage({ id: ++titleId, seed: seen.seed, log: [...seen.log], depth: seen.depth, tries: 22, ahead: 14 } satisfies Ask)
}
function labelFork(): void {
  const f = title.fork
  if (!f || W <= 760) return
  const best = f.options.find(o => o.best)
  if (!best) return
  // Each label hangs off its own line on the side away from the name.
  const label = (path: number[], side: 'above' | 'below', light: number, small: string, k: number): void => {
    let at = { x: path[0] ?? 0, y: path[1] ?? 0 }
    for (let i = 2; i < path.length; i += 2) { const q = { x: path[i], y: path[i + 1] }, d = side === 'above' ? -1 : 2; if (q.x + d * q.y > at.x + d * at.y) at = q }
    pop(at, num(light), small, css(k)); Object.assign(marks[marks.length - 1], { life: title.linger, rise: 0, side }); marks[marks.length - 1].el.classList.add('hung')
  }
  label(best.path, 'above', f.theirs, `${suns(f.theirSuns)}, from the same spot`, 9000)
  label(f.mine, 'below', f.yours, `${suns(f.yourSuns)}, the obvious line`, 2700)
}
const HOLD_FAN = 3
/** The fan the page opens on stays long enough to read. */
const HOLD_FIRST = 7
function stepTitle(dt: number): void {
  const t = title
  if (t.fork) { t.hold += dt; if (t.hold > t.linger) t.fork = null; return }
  if (t.waiting) return
  acc += dt
  while (acc >= STEP && !t.fork && !t.waiting) {
    acc -= STEP
    const input = t.at < t.tape.length ? t.tape[t.at] : t.pilot.input(t.run)
    t.at++
    const events = t.run.step(input)
    effects(events)
    if (t.run.phase !== 'flying') { after = { at: now + 1.6, go: openTitle }; return }
    if (events.some(e => e.type === 'catch') && t.run.prey.length > 1 && t.run.system.bodies.some(b => b.kind === 'giant')) askTitle()
  }
}

// ---------------------------------------------------------------- flying

const CUTS = { beam: 'The beam burned your wake.', comet: 'A comet cut your wake.', blast: 'The blast took your wake.' }
function effects(events: readonly RunEvent[]): void {
  const playing = mode !== 'title'
  for (const e of events) {
    if (e.type === 'catch') {
      const c = e.catch, mid = { x: c.loop.reduce((n, p) => n + p.x, 0) / c.loop.length, y: c.loop.reduce((n, p) => n + p.y, 0) / c.loop.length }
      renderer?.caught(c); score.catch(c.suns, c.chain)
      if (playing) pop(mid, `+${num(c.light)}`, `${c.suns.length === 1 ? '1 sun' : `${c.suns.length} suns`}, ${Math.round(c.round * 100)}% round${c.hole ? ', hole doubled it' : ''}`, css(c.suns[0].temp + 1500))
      if (!calm.matches) { slow = .16; punch = Math.min(1, .35 + c.suns.length * .2) }
      if (playing) { drawPips(); navigator.vibrate?.(12 + 8 * c.suns.length) }
    } else if (e.type === 'cut') { renderer?.cut(e.wake); if (e.wake.length > 6) { score.cut(); if (playing) say(CUTS[e.by]) } }
    else if (e.type === 'empty') { score.empty(); if (playing) say('Nothing inside. The chain is back to one.') }
    else if (e.type === 'hit') { renderer?.burst(e.x, e.y, 5000, 60, 220); score.hit(); shake = 1; if (playing) { say(`Too close. ${run.tuning.hitCost} seconds and your wake are gone.`); navigator.vibrate?.([15, 30, 25]) } }
    else if (e.type === 'swallowed') { renderer?.burst(e.x, e.y, 12000, 80, 120); score.hit(); shake = 1; if (playing) say(`Swallowed. ${run.tuning.hitCost * 2} seconds gone.`) }
    else if (e.type === 'lost') { if (playing) { say(e.body.x ** 2 + e.body.y ** 2 < 1e4 ? 'The hole took a sun.' : 'One flew off. Nothing was holding it.'); drawPips() } score.lost(); renderer?.burst(e.body.x, e.body.y, e.body.temp, 40, 60) }
    else if (e.type === 'nova') { score.nova(); if (!calm.matches) { flash = 1; shake = 1.4 } if (playing) { say('It blew. A small hot core is left.'); drawPips() } renderer?.burst(0, 0, 9000, 260, 420) }
    else if (e.type === 'clear') score.clear()
    else if (e.type === 'over') score.over()
  }
}
function stepRun(dt: number): void {
  if (paused || after || run.phase === 'draft' || run.phase === 'over') return
  if (held || run.phase === 'ready') {
    if (controls.read(run) === NEUTRAL) { acc = 0; return }
    held = false; layoutFor()
    const first = run.phase === 'ready'; if (first) { run.step(controls.read(run)); layoutFor() }
  }
  acc += dt
  while (acc >= STEP) {
    acc -= STEP
    const events = run.step(controls.read(run))
    effects(events)
    if (run.phase as Phase !== 'flying') {
      analysis.study(run); controls.release(); acc = 0
      const over = run.phase as Phase === 'over'
      after = { at: now + (over ? 1.4 : 1.1), go: over ? finish : openDraft }
      layoutFor()
      return
    }
  }
}
/** Flies a copy ahead with the rudder held as it is. What it catches is what you'd catch. */
function foresee(): void {
  aim = []; armed.clear()
  if (mode !== 'run' || run.phase !== 'flying' || paused || held) return
  const c = run.clone(), input = controls.read(run)
  for (let i = 0; i < 46 && c.phase === 'flying'; i++) {
    const hit = c.step(input).find(e => e.type === 'catch')
    aim.push({ x: c.ship.x, y: c.ship.y })
    if (hit?.type === 'catch') { for (const b of run.system.bodies) if (hit.catch.suns.some(s => Math.hypot(s.x - b.x, s.y - b.y) < 40)) armed.add(b.id); break }
  }
}

// ---------------------------------------------------------------- choosing an upgrade

let chosen = 0
const offerStars = (): { temp: number; mass: number; r: number }[] => run.offers.map(p => {
  const s = run.catches.flatMap(c => c.depth === run.depth ? c.suns : []).find(q => q.gift === p)
  return s ?? { temp: 5770, mass: 1, r: 17 }
})
function openDraft(): void {
  after = null
  const s = run.split
  if (!run.offers.length) { nextSystem(SKIP); return }
  $('draft-name').textContent = `${SYSTEMS[s.kind].name} cleared`
  $('draft-tally').textContent = `${s.suns} of ${s.suns + s.lost} suns in ${s.loops} loops, ${num(s.light)} light. Keep one star’s gift.`
  $('offers').replaceChildren(...run.offers.map((p, i) => {
    const b = document.createElement('button'), slot = document.createElement('i')
    b.type = 'button'; b.append(slot)
    for (const [tag, cls, text] of [['b', '', PERKS[p].name], ['span', '', PERKS[p].gain], ['span', 'cost', PERKS[p].cost]]) { const el = document.createElement(tag); el.className = cls; el.textContent = text; b.append(el) }
    b.addEventListener('click', () => nextSystem(PICK + i))
    for (const type of ['pointerenter', 'focus']) b.addEventListener(type, () => { chosen = i })
    return b
  }))
  chosen = 0; layoutFor(); ($('offers').firstElementChild as HTMLElement).focus({ preventScroll: true })
}
function nextSystem(symbol: number): void {
  if (symbol !== SKIP) score.pick()
  run.step(symbol); enterSystem(); aimCamera(0, true); layoutFor(); canvas.focus({ preventScroll: true })
}
/** The offered stars, placed in the world behind their buttons. */
function draftBodies(): Body[] {
  const stars = offerStars()
  return [...$('offers').querySelectorAll('i')].map((el, i) => {
    const r = el.getBoundingClientRect(), p = toWorld(r.x + r.width / 2, r.y + r.height / 2), s = stars[i], size = r.width / view.scale * (i === chosen ? .33 : .28)
    return { id: 50 + i, kind: 'star', x: p.x, y: p.y, px: p.x, py: p.y, vx: 0, vy: 0, mass: s.mass, gm: 0, r: size, temp: s.temp, light: 0, pulledBy: [], drag: 0, gift: -1 }
  })
}

// ---------------------------------------------------------------- the end of a run

let picked = 0
function finish(): void {
  after = null; mode = 'result'
  const branched = run.log.includes(FORK), old = store.sky(run.seed)?.light ?? 0, record = branched ? null : store.finish(run)
  $('total').innerHTML = `${num(run.light)}<small>light from ${skyName(run.seed)}</small>`
  const rival = ghost?.done && !branched ? ghost : null, gap = rival ? run.light - rival.run.light : 0
  $('verdict').textContent = branched ? `You took this flight over at ${clock(forkTime(run.log))}, so it isn’t kept as a best.${old ? ` Your best here is ${num(old)}.` : ''}`
    : record!.ever && store.flights > 1 ? 'Your best run on any sky.' : rival ? (gap > 0 ? `You beat ${rival.name} by ${num(gap)}.` : `${rival.name[0].toUpperCase()}${rival.name.slice(1)} made ${num(rival.run.light)}.`) : record!.sky ? 'Your best on this sky.' : ''
  const facts = [
    run.sling.times > 1.12 ? `Your best slingshot was in the ${SYSTEMS[run.splits[run.sling.depth].kind].name.toLowerCase()}, leaving ${Math.round((run.sling.times - 1) * 100)}% faster than your engine flies.` : '',
    run.perks.length ? `You carried ${new Intl.ListFormat('en').format(run.perks.map(p => PERKS[p].name))}.` : '',
  ]
  $('carried').textContent = facts.filter(Boolean).join(' ')
  document.body.dataset.fingerprint = fingerprint(run)
  picked = run.splits.reduce((b, s, i) => s.light > run.splits[b].light ? i : b, 0); touchedStrip = false
  layoutFor(); drawStrip(); drawResult(); $('again').focus({ preventScroll: true })
}
const forkTime = (log: readonly number[]): number => refly(run.seed, log, log.lastIndexOf(FORK)).total
let touchedStrip = false
function fitCanvas(c: HTMLCanvasElement): [CanvasRenderingContext2D, number, number] {
  const dpr = Math.min(2, devicePixelRatio), w = c.clientWidth || 76, px = Math.round(w * dpr)
  if (c.width !== px) c.width = c.height = px
  const g = c.getContext('2d')!; g.clearRect(0, 0, px, px)
  return [g, px, dpr]
}
function drawStrip(): void {
  $('strip').replaceChildren(...run.splits.map((s, d) => {
    const b = document.createElement('button'), c = document.createElement('canvas'), dpr = Math.min(2, devicePixelRatio)
    b.type = 'button'; b.setAttribute('aria-pressed', String(d === picked)); c.width = c.height = 76 * dpr
    drawPlate(c.getContext('2d')!, run, d, 38 * dpr, 38 * dpr, 37 * dpr, dpr)
    b.append(c, SYSTEMS[s.kind].name, document.createElement('br'), num(s.light))
    b.addEventListener('click', () => { picked = d; touchedStrip = true; drawResult() })
    return b
  }))
}
function drawResult(): void {
  if (mode !== 'result') return
  // Until somebody chooses a system, show the one with the costliest miss found so far.
  const worst = analysis.worst()
  if (!touchedStrip && worst) picked = worst.depth
  ;[...$('strip').children].forEach((b, i) => b.setAttribute('aria-pressed', String(i === picked)))
  const f = analysis.worst(picked), forks = analysis.forks[picked] ?? [], c = $<HTMLCanvasElement>('plate'), [g, px, dpr] = fitCanvas(c)
  drawPlate(g, run, picked, px / 2, px / 2, px / 2 - dpr, dpr, f)
  const kind = SYSTEMS[run.splits[picked].kind].name, tried = forks.reduce((n, q) => n + q.tried, 0)
  $('branch').hidden = $('show-line').hidden = !f
  if (f) {
    $('missed-name').textContent = `The line you missed at ${clock(f.total)}`
    $('missed').textContent = `From here to the end of the ${kind.toLowerCase()} you caught ${suns(f.yourSuns)} for ${num(f.yours)}. The white line starts in the same spot and takes ${suns(f.theirSuns)} for ${num(f.theirs)} in the same time. Flown with shaky hands, it beat you ${f.held} ${f.held === 1 ? 'time' : 'times'} out of ${f.flights}.`
    $('branch').textContent = `Take over from ${clock(f.total)}`
  } else if (!analysis.done[picked]) {
    $('missed-name').textContent = 'Flying your other lines'
    $('missed').textContent = picked < firstOwn() ? 'This part was flown before you took over.' : `${tried} flown so far from the moments where you started a new one.`
  } else {
    $('missed-name').textContent = 'Nothing better found'
    $('missed').textContent = tried ? `I flew ${tried} other lines through this system from the moments where you started a new one. None made more light in the same time.` : 'There was no time left to try anything else here.'
  }
  c.setAttribute('aria-label', `${kind}: your flight path${f ? ', with a better line drawn from the moment it was missed' : ''}`)
}
const firstOwn = (): number => { const at = run.log.lastIndexOf(FORK); return at < 0 ? 0 : refly(run.seed, run.log, at).depth }
analysis.onChange = () => { if (mode === 'result') drawResult() }

async function share(): Promise<void> {
  const url = `${location.origin}${location.pathname}#r=${encode(run.seed, run.log)}`, text = `${num(run.light)} light on ${skyName(run.seed)} in Solar Drift. The link holds the whole flight.`
  if (navigator.share && touch()) { try { await navigator.share({ title: 'Solar Drift', text, url }) } catch (e) { if ((e as Error).name !== 'AbortError') throw e } return }
  await navigator.clipboard.writeText(`${text} ${url}`)
  $('share').textContent = 'Link copied'; setTimeout(() => { $('share').textContent = 'Share this run' }, 1800)
}

// ---------------------------------------------------------------- watching a tape

interface Watch { seed: number; log: number[]; at: number; rate: number; playing: boolean; back: 'result' | 'title'; result: Run | null; forks: Fork[]; starts: number[]; original: string }
let watch: Watch
function openWatch(seed: number, log: readonly number[], at: number, back: Watch['back'], note: string, original = encode(seed, log)): void {
  const result = back === 'result' ? run : null
  watch = { seed, log: [...log], at: 0, rate: 1, playing: true, back, result, forks: back === 'result' ? analysis.forks.flat().filter(f => f.gain > 0) : [], starts: [], original }
  mode = 'watch'; paused = false; after = null; clearMarks(); score.begin()
  ghost = original === encode(seed, log) ? null : new Ghost(seed, 'the first flight', original)
  const seek = $<HTMLInputElement>('seek'); seek.max = String(log.length)
  $('watch-note').textContent = note; $('play').textContent = 'Pause'; $('rate').textContent = '1x'
  const top = Math.max(1, ...watch.forks.map(f => f.gain))
  $('ticks').replaceChildren(...(ghost ? [] : watch.forks).map(f => { const i = document.createElement('i'); i.style.left = `${100 * f.at / log.length}%`; i.style.height = `${4 + 34 * Math.sqrt(f.gain / top)}px`; return i }))
  seekTo(at); layoutFor()
}
function seekTo(at: number): void {
  watch.at = Math.max(0, Math.min(watch.log.length, at)); acc = 0; after = null
  run = refly(watch.seed, watch.log, watch.at); shown = run.light
  renderer?.clearEffects(); clearMarks(); aimCamera(0, true); score.enter(run.system.kind); $('sky-name').textContent = SYSTEMS[run.system.kind].name; drawPips(); updateHud(true)
}
function stepWatch(dt: number): void {
  const w = watch
  if (!w.playing || after) return
  acc += dt * w.rate
  while (acc >= STEP) {
    acc -= STEP
    if (w.at >= w.log.length) { w.playing = false; $('play').textContent = 'Play again'; return }
    const depth = run.depth, events = run.step(w.log[w.at++])
    effects(events)
    if (run.phase === 'draft' && run.log.length < w.log.length) { after = { at: now + .9 / w.rate, go: () => { after = null } }; acc = 0; return }
    if (run.depth !== depth) { enterSystem(); aimCamera(0, true); if (run.perks.length) say(`Kept ${PERKS[run.perks[run.perks.length - 1]].name}.`) }
  }
}
function leaveWatch(): void {
  if (watch.back === 'result' && watch.result) { run = watch.result; mode = 'result'; ghost = null; clearMarks(); layoutFor(); drawResult() } else openTitle()
}

// ---------------------------------------------------------------- readouts

function updateHud(force = false): void {
  if (mode !== 'run' && mode !== 'watch') return
  shown = force ? run.light : shown + (run.light - shown) * .24
  if (Math.abs(shown - run.light) < 2) shown = run.light
  const text = num(shown); if ($('light-value').textContent !== text) $('light-value').textContent = text
  if (now - hudAt < .1 && !force) return
  hudAt = now
  const s = String(Math.ceil(run.clock)); if ($('seconds-value').textContent !== s) $('seconds-value').textContent = s
  document.body.classList.toggle('urgent', run.clock <= 10 && run.phase === 'flying')
  $('chain').hidden = run.chain < 2; $('chain').textContent = `Chain of ${run.chain}, pays ${(1 + (run.chain - 1) * .25).toFixed(2).replace(/0$/, '')} times`
  const theirs = ghost?.light(run.depth, run.time) ?? null
  $('against').textContent = theirs === null || (!theirs && !run.light) ? '' : run.light >= theirs ? `${num(run.light - theirs)} ahead of ${ghost!.name}` : `${num(theirs - run.light)} behind ${ghost!.name}`
  if (mode === 'watch') { const seek = $<HTMLInputElement>('seek'); if (document.activeElement !== seek || watch.playing) seek.value = String(watch.at); seek.setAttribute('aria-valuetext', clock(run.total)); $('take').textContent = `Take over from ${clock(run.total)}` }
}

// ---------------------------------------------------------------- the frame

const NONE: Point[] = [], NOBODY = new Set<number>()
function compose(dt: number, stepping: boolean): Frame {
  const drafting = mode === 'run' && run.phase === 'draft' && !after, blend = stepping ? Math.min(1, acc / STEP) : 1, s = run.ship, kind: SystemKind = run.system.kind
  const x = s.px + (s.x - s.px) * blend, y = s.py + (s.y - s.py) * blend, v = run.speed || 1
  // The newest wake point can sit a hair in front of the ship as drawn. Leave it out until the ship gets there.
  const w = run.wake, tail = w.length && (w[w.length - 1].x - x) * s.vx / v + (w[w.length - 1].y - y) * s.vy / v > 0 ? w.slice(0, -1) : w
  const resting = mode === 'result', ready = run.phase === 'ready' || held, wob = shake > 0 && !calm.matches ? shake * shake * 9 : 0
  const title1 = mode === 'title', over = run.phase === 'over', fan = title1 ? title.fork : null
  return {
    now, dt, seed: run.seed + run.depth * 31, kind, blend,
    camera: { x: view.x + Math.sin(now * 71) * wob / view.scale, y: view.y + Math.cos(now * 83) * wob / view.scale, scale: view.scale * (1 + punch * punch * .022) },
    bodies: drafting ? draftBodies() : run.system.bodies,
    ship: drafting || resting || over ? null : { x, y, vx: s.vx, vy: s.vy, surging: run.surging && run.phase === 'flying', safe: run.safe, charge: mode === 'title' ? -1 : run.charge / 100 },
    wake: drafting ? [] : tail, wakeNow: run.time, wakeLife: run.tuning.wakeLife, cruise: run.tuning.cruise,
    ghost: ghost && !drafting && run.phase === 'flying' ? ghost.trail(run.depth, run.time) : NONE, aim, armed: drafting ? new Set([50 + chosen]) : fan ? NOBODY : armed,
    fan, fanAge: fan ? title.hold : 0, fanLeft: title.linger,
    time: run.time, beam: run.system.beam, spin: stepping ? run.system.spin : 0, pulsar: run.system.spin, blast: run.blast,
    clock: Math.min(1, run.clock / 60), urgent: Math.max(0, Math.min(1, (12 - run.clock) / 6)), ring: drafting || title1 ? 0 : 1, contour: drafting ? 0 : ready ? 1 : title1 ? .3 : .42,
    title: title1 ? 1 : 0, dim: (1 - fade) * (paused ? .45 : 1), expose: (1 + flash * flash * 1.6) * (drafting ? .85 : 1),
  }
}
let beamSide = 0, budget = 0, frames = 0
/** Main-thread milliseconds per frame, kept for the performance check in the README. */
const cost = { frames: 0, total: 0, worst: 0 }
Object.assign(window, { solarDrift: { cost, get run() { return run }, get mode() { return mode } } })

function frame(t: number): void {
  requestAnimationFrame(frame)
  const began = performance.now(), dt = Math.min(.05, Math.max(0, (t - last) / 1000)); last = t
  if (!renderer || document.hidden) return
  if (!renderer.ready() || renderer.lost) return
  now += dt
  if (!document.body.classList.contains('lit')) document.body.classList.add('lit')
  slow = Math.max(0, slow - dt); punch = Math.max(0, punch - dt * 2.4); shake = Math.max(0, shake - dt * 2.6); flash = Math.max(0, flash - dt * .7); fade = Math.max(0, fade - dt * 2.2)
  const flow = dt * (slow > 0 ? .3 : 1)
  if (after && now >= after.at) { const go = after.go; after.go = () => {}; go() }
  if (mode === 'title') { if (!after) stepTitle(flow) } else if (mode === 'run') stepRun(flow); else if (mode === 'watch') stepWatch(flow)
  const stepping = run.phase === 'flying' && !paused && !held && !(mode === 'title' && (title.fork !== null || title.waiting)) && !(mode === 'watch' && !watch.playing)
  if (mode !== 'result') {
    aimCamera(dt)
    if (now - aimAt > .03) { aimAt = now; foresee() }
    renderer.still = calm.matches
    renderer.draw(compose(dt, stepping))
    placeMarks(dt); updateHud()
  }
  if (ghost && !ghost.done && mode !== 'result') ghost.work(3)
  const hear = run.system.spin && run.system.bodies.some(b => b.kind === 'pulsar') ? Math.sign(Math.sin(run.system.beam - Math.atan2(run.ship.y, run.ship.x))) : 0
  if (hear && beamSide && hear !== beamSide && stepping) score.pulse(1 - Math.min(1, Math.hypot(run.ship.x, run.ship.y) / EDGE))
  beamSide = hear
  score.update({ speed: run.speed / run.tuning.cruise, surging: run.surging, grazing: run.grazing > .2, clockRate: run.clockRate, fuse: run.system.bodies.some(b => b.kind === 'giant') ? FUSE - run.time : 99, seconds: mode === 'title' ? 60 : run.clock, flying: stepping })
  const spent = performance.now() - began
  cost.frames++; cost.total += spent; cost.worst = Math.max(cost.worst, spent)
  adapt(dt)
}
/** Drops resolution when frames keep arriving late, and never raises it again mid-visit. */
function adapt(dt: number): void {
  budget += dt; frames++
  if (frames < 90) return
  if (budget / frames > .024 && renderer && renderer.quality > .5) { renderer.quality *= .84; renderer.resize(W, H, devicePixelRatio) }
  budget = 0; frames = 0
}

function resize(): void {
  W = innerWidth; H = innerHeight
  renderer?.resize(W, H, devicePixelRatio)
  aimCamera(0, true); drawTitle()
  if (mode === 'result') drawResult()
}
/** Draws the name for the scene to light, exactly where the heading sits. */
function drawTitle(): void {
  const h = $('name'), spans = [...h.querySelectorAll('span')], hidden = $('title').hidden
  if (!renderer) return
  $('title').hidden = false
  const px = Math.min(2, devicePixelRatio), box = h.getBoundingClientRect(), style = getComputedStyle(h), size = parseFloat(style.fontSize), pad = Math.ceil(size * .15)
  const c = document.createElement('canvas'), g = c.getContext('2d')!, w = box.width + pad * 2, hh = box.height + pad * 2
  c.width = Math.ceil(w * px); c.height = Math.ceil(hh * px); g.scale(px, px)
  g.font = `900 ${size}px 'Drift Title', sans-serif`; g.fillStyle = '#fff'; g.textBaseline = 'alphabetic'
  if ('letterSpacing' in g) g.letterSpacing = style.letterSpacing
  for (const s of spans) {
    const r = s.getBoundingClientRect(), m = g.measureText(s.textContent!), asc = m.fontBoundingBoxAscent, desc = m.fontBoundingBoxDescent
    g.fillText(s.textContent!, r.x - box.x + pad, r.y - box.y + pad + (r.height - asc - desc) / 2 + asc)
  }
  $('title').hidden = hidden
  renderer.setTitle(c, { x: box.x - pad, y: box.y - pad, w, h: hh })
}

// ---------------------------------------------------------------- links and wiring

interface Link { seed: number; log: number[] | null; light: number; code: string }
function readLink(): Link | null {
  const code = new URLSearchParams(location.hash.slice(1)).get('r')
  if (code) { const t = decode(code); if (t) { const r = refly(t.seed, t.log); document.body.dataset.fingerprint = fingerprint(r); return { ...t, light: r.light, code } } }
  const seed = Number(new URLSearchParams(location.search).get('seed'))
  return Number.isInteger(seed) && seed >= 1 && seed <= 2147483646 ? { seed, log: null, light: 0, code: '' } : null
}
let link = readLink()
const randomSeed = () => 1 + Math.floor(Math.random() * 2147483645)
const click = (id: string, go: () => void) => $(id).addEventListener('click', go)

click('fly', () => { if (link?.log) flySky(link.seed, new Ghost(link.seed, 'their run', link.code)); else flySky(link?.seed ?? today()) })
click('fly-other', () => { if (link?.log) openWatch(link.seed, link.log, 0, 'title', `${num(link.light)} light on ${skyName(link.seed)}`); else flySky(randomSeed()) })
click('takeover', () => { const t = title.run; takeOver({ seed: t.seed, log: t.log }, t.log.length, null) })
click('again', () => flySky(run.seed))
click('home', () => { link = null; if (location.hash || location.search) history.replaceState(null, '', location.pathname); openTitle(); $('fly').focus() })
click('share', () => void share())
click('watch', () => openWatch(run.seed, run.log, 0, 'result', 'Your run. The bars mark where a better line was found.'))
click('save', () => drawSheet(run, `light from ${skyName(run.seed)}`).toBlob(b => {
  if (!b) return
  const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `solar-drift-${run.seed}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}, 'image/png'))
click('branch', () => { const f = analysis.worst(picked); if (f) takeOver({ seed: run.seed, log: run.log }, f.at, encode(run.seed, run.log)) })
click('show-line', () => { const f = analysis.worst(picked); if (f) openWatch(run.seed, f.log, f.at + 1, 'result', `${num(f.theirs)} against your ${num(f.yours)}, from ${clock(f.total)}`, encode(run.seed, run.log)) })
click('skip', () => nextSystem(SKIP))
click('pause', () => setPaused(true)); click('resume', () => setPaused(false))
click('quit', () => { paused = false; if (run.light) { analysis.study(run); finish() } else openTitle() })
click('play', () => { if (watch.at >= watch.log.length) seekTo(0); watch.playing = !watch.playing; $('play').textContent = watch.playing ? 'Pause' : 'Play' })
click('rate', () => { watch.rate = watch.rate >= 4 ? 1 : watch.rate * 2; $('rate').textContent = `${watch.rate}x` })
click('stop', leaveWatch)
click('take', () => { const w = watch; if (w.back === 'result' && w.result) run = w.result; takeOver({ seed: w.seed, log: w.log }, w.at, w.original) })
$('seek').addEventListener('input', () => { watch.playing = false; $('play').textContent = 'Play'; seekTo(Number($<HTMLInputElement>('seek').value)) })

function soundLabel(): void { $('sound').textContent = store.sound ? 'Sound on' : 'Sound off'; $('sound').setAttribute('aria-pressed', String(store.sound)) }
click('sound', () => { store.setSound(!store.sound); soundLabel(); void score.enable(store.sound) })
// A remembered "on" can only start once the page has been touched.
addEventListener('pointerdown', () => { if (store.sound && !score.on) void score.enable(true) }); addEventListener('keydown', () => { if (store.sound && !score.on) void score.enable(true) })

const guide = $<HTMLDialogElement>('guide')
$('almanac').replaceChildren(...Object.values(SYSTEMS).flatMap(s => { const t = document.createElement('dt'), d = document.createElement('dd'); t.textContent = s.name; d.textContent = `${s.rule} ${s.physics}`; return [t, d] }))
click('guide-open', () => { setPaused(true); guide.showModal(); guide.scrollTop = 0 })
guide.addEventListener('click', e => { if (e.target === guide) guide.close() })

addEventListener('keydown', e => {
  if (guide.open || e.metaKey || e.ctrlKey || e.altKey) return
  const k = e.key.toLowerCase()
  if (k === 'm' && !e.repeat) $('sound').click()
  else if (k === 'escape' && !e.repeat) { if (mode === 'watch') leaveWatch(); else setPaused(!paused) }
  else if (mode === 'run' && run.phase === 'draft' && !after) {
    const n = Number(k), list = [...$('offers').children] as HTMLElement[]
    if (n >= 1 && n <= list.length) nextSystem(PICK + n - 1)
    else if (k === 'arrowright' || k === 'arrowdown') list[(chosen + 1) % list.length].focus()
    else if (k === 'arrowleft' || k === 'arrowup') list[(chosen + list.length - 1) % list.length].focus()
  } else if (mode === 'watch' && k === ' ' && document.activeElement?.tagName !== 'BUTTON') { e.preventDefault(); $('play').click() }
})
addEventListener('blur', () => { controls.release(); setPaused(true) })
document.addEventListener('visibilitychange', () => { if (document.hidden) { setPaused(true); score.suspend() } else { last = performance.now(); score.wake() } })
addEventListener('resize', resize)
addEventListener('hashchange', () => { const l = readLink(); if (l) { link = l; openTitle() } })
canvas.addEventListener('webglcontextrestored', () => location.reload())

soundLabel()
try { renderer = new Renderer(canvas) } catch {
  const p = document.createElement('p'); p.id = 'unsupported'; p.textContent = 'Solar Drift draws with WebGL2, and this browser has it switched off or doesn’t support it.'; document.body.append(p)
}
openTitle(); resize()
void document.fonts.load("900 100px 'Drift Title'", 'Solar Drift').then(() => { drawTitle(); requestAnimationFrame(frame) })
