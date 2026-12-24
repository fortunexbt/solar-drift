import { TAU, dcos, dsin, len, stream } from './det.ts'
import { type Body, type Kind, body } from './bodies.ts'
import { CLASSES } from './stars.ts'
import { PERKS } from './perks.ts'

/** Radius of the heliopause, the soft edge of every system. */
export const EDGE = 460

export type SystemKind = 'cluster' | 'binary' | 'comets' | 'pulsar' | 'giant' | 'hole'
export interface SystemInfo { name: string; rule: string; physics: string }
export const SYSTEMS: Readonly<Record<SystemKind, SystemInfo>> = {
  cluster: {
    name: 'Open cluster', rule: 'Suns stay put. Heavier ones bend your line more.',
    physics: 'Pull falls with the square of distance and rises in step with mass. Fixed stars give back exactly the speed they lend, so a pass changes your heading and not your speed.',
  },
  binary: {
    name: 'Binary', rule: 'Two heavy suns circle each other. Pass behind one and it throws you.',
    physics: 'The pair move under each other\u2019s gravity. A star that is moving can hand you some of its orbital speed, which is how a real gravity assist works. Swing behind it to gain and ahead of it to lose.',
  },
  comets: {
    name: 'Comet fall', rule: 'Comets cut your wake when they cross it. Close the loop while they\u2019re inside.',
    physics: 'Each comet falls round the star on its own long ellipse and sweeps equal areas in equal times, so it crawls far out and races close in. The tails point away from the star, never backwards along the path.',
  },
  pulsar: {
    name: 'Pulsar', rule: 'The beams burn your wake. Close loops between sweeps, or circle the pulsar inside the ring, where they can\u2019t reach.',
    physics: 'The core of a dead star, spinning, with light leaving from its magnetic poles. The ring marks its light cylinder, where field lines turning with the star would have to outrun light. Inside it they close and hold plasma. This one turns once in eight seconds. The fastest known turns 716 times a second.',
  },
  giant: {
    name: 'Red giant', rule: 'It swells, then it blows. Loop it first, or keep your wake clear of the blast.',
    physics: 'A star of eight solar masses that has run out of hydrogen. It grows as you fly and collapses after 30 seconds. The blast front crosses the system and leaves a small, hot, dense core.',
  },
  hole: {
    name: 'Black hole', rule: 'It drags your wake round and swallows suns. A loop with the hole inside pays double.',
    physics: 'Twenty solar masses with no surface. Below three times its radius no orbit holds. Your clock runs slow near it by the square root of 1 minus rs over r, so flying close buys time.',
  },
}

export interface System {
  kind: SystemKind; bodies: Body[]
  /** Pulsar beam angle and turn rate, zero elsewhere. */
  beam: number; spin: number
  /** Seconds until the giant blows, or Infinity. */
  fuse: number
}
/** Inside this radius a pulsar's field lines close on themselves and trap plasma, so the beams can't touch a wake. */
export const LIGHT_CYLINDER = 84
export const FUSE = 30
export const GIANT_R0 = 74, GIANT_R1 = 118

/** Which system sits at a given depth. The first is always the cluster and every sixth is the hole. */
export function kindAt(seed: number, depth: number): SystemKind {
  const lap = Math.floor(depth / 6), place = depth % 6
  if (place === 0) return 'cluster'
  if (place === 5) return 'hole'
  const middle: SystemKind[] = ['binary', 'comets', 'pulsar', 'giant'], random = stream(seed, 900 + lap)
  for (let i = 3; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [middle[i], middle[j]] = [middle[j], middle[i]] }
  return middle[place - 1]
}

export function buildSystem(seed: number, depth: number): System {
  const kind = kindAt(seed, depth), random = stream(seed, depth), bodies: Body[] = []
  // Each lap of six makes every mass a quarter heavier than the lap before.
  const weight = 1 + .25 * Math.floor(depth / 6)
  const system: System = { kind, bodies, beam: 0, spin: 0, fuse: Infinity }
  let id = 0
  const add = (k: Kind, x: number, y: number, mass: number, r: number, temp: number, light: number) => {
    const b = body(id++, k, x, y, mass, r, temp, light)
    b.gm *= weight; bodies.push(b); return b
  }
  const addStar = (x: number, y: number, c: number) => { const s = CLASSES[c]; return add('star', x, y, s.mass, s.radius, s.temp, s.light) }
  const polar = (r: number, a: number) => ({ x: r * dcos(a), y: r * dsin(a) })
  /** Scatter fixed stars in loose groups, leaving room for a ship to pass between any two. */
  const scatter = (groups: number[][], inner: number, outer: number) => {
    const turn = random() * TAU
    groups.forEach((classes, g) => {
      let anchor = polar(inner + random() * (outer - inner), turn + (g + random() * .5) * TAU / groups.length)
      classes.forEach((c, i) => {
        for (let tries = 0; tries < 200; tries++) {
          const near = i ? polar(58 + CLASSES[c].radius + random() * (26 + tries * .4), random() * TAU) : { x: 0, y: 0 }
          const spot = i ? { x: anchor.x + near.x, y: anchor.y + near.y } : anchor
          const d = len(spot.x, spot.y)
          if (d < EDGE - 62 && d > inner * .8 && bodies.every(b => len(b.x - spot.x, b.y - spot.y) > b.r + CLASSES[c].radius + 30)) { addStar(spot.x, spot.y, c); break }
          if (!i) anchor = polar(inner + random() * (outer - inner), turn + (g + random()) * TAU / groups.length)
        }
      })
    })
  }
  /** Puts a body on an orbit starting at its far point, with a given speed as a fraction of circular. */
  const orbit = (b: Body, around: Body, a: number, fraction: number) => {
    const r = len(b.x - around.x, b.y - around.y), reach = around.kind === 'hole' ? r / (r - 16) : 1
    const v = Math.sqrt(around.gm / r) * reach * fraction
    b.vx = -dsin(a) * v; b.vy = dcos(a) * v; b.pulledBy = [around.id]
  }

  if (kind === 'cluster') scatter([[4, 1, 0], [2, 1], [3, 0]], 120, 330)
  if (kind === 'binary') {
    const a = random() * TAU, d = 190, m1 = CLASSES[6], m2 = CLASSES[4], total = m1.mass + m2.mass
    const p1 = polar(d * m2.mass / total, a), p2 = polar(d * m1.mass / total, a + TAU / 2)
    const heavy = addStar(p1.x, p1.y, 6), light = addStar(p2.x, p2.y, 4)
    // Slightly slower than circular at the widest point, so the orbit is a mild ellipse.
    const v = Math.sqrt((heavy.gm + light.gm) / d) * .9
    heavy.vx = -dsin(a) * v * m2.mass / total; heavy.vy = dcos(a) * v * m2.mass / total
    light.vx = dsin(a) * v * m1.mass / total; light.vy = -dcos(a) * v * m1.mass / total
    heavy.pulledBy = [light.id]; light.pulledBy = [heavy.id]
    scatter([[1, 0], [2], [0, 1]], 300, 385)
  }
  if (kind === 'comets') {
    const star = addStar(0, 0, 5), turn = random() * TAU
    for (let i = 0; i < 4; i++) {
      const a = turn + (i + random() * .5) * TAU / 4, far = 260 + random() * 120, p = polar(far, a)
      const c = add('comet', p.x, p.y, 0, 7, 9000, 90)
      orbit(c, star, a, .62 + random() * .16)
    }
    scatter([[0], [2], [1]], 300, 380)
  }
  if (kind === 'pulsar') {
    add('pulsar', 0, 0, 1.4, 9, 30000, 300)
    system.spin = TAU / 8 * (random() < .5 ? 1 : -1); system.beam = random() * TAU
    scatter([[3, 0], [4], [1, 1], [2]], 150, 340)
  }
  if (kind === 'giant') {
    add('giant', 0, 0, 8, GIANT_R0, 2950, 617); system.fuse = FUSE
    scatter([[0, 1], [4], [2, 0], [1]], 235, 370)
  }
  if (kind === 'hole') {
    const hole = add('hole', 0, 0, 20, 16, 0, 0), turn = random() * TAU, way = random() < .5 ? 1 : -1
    const classes = [3, 0, 2, 1, 4, 0, 2]
    classes.forEach((c, i) => {
      const a = turn + (i + random() * .4) * TAU / classes.length * 2, p = polar(170 + i * 34 + random() * 14, a)
      const s = addStar(p.x, p.y, c)
      orbit(s, hole, a, 1); s.vx *= way; s.vy *= way; s.drag = .02 + .004 * random()
    })
  }

  // Three catchable suns carry upgrades. Lose the sun and you lose the offer. All twelve go round in four systems.
  const carriers = bodies.filter(b => b.light > 0), deal = stream(seed, 700 + Math.floor(depth / 4)), deck = PERKS.map((_, i) => i)
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(deal() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]] }
  for (let n = 0; n < 3; n++) carriers.splice(Math.floor(random() * carriers.length), 1)[0].gift = deck[depth % 4 * 3 + n]
  return system
}

