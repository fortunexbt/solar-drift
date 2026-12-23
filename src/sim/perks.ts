/** Everything about the ship and its wake that an upgrade can change. */
export interface Tuning {
  cruise: number; turn: number
  surge: number; surgeDrain: number; surgeFill: number; graze: number
  wakeLife: number; wakeDrift: number
  /** Scales every pull on the ship. */
  gravity: number
  /** How fast speed above cruise bleeds away, per second. Lower keeps a slingshot longer. */
  bleed: number
  refund: number; drain: number; hitCost: number
  /** Pay is scaled by roundBonus × roundness^roundPower. roundPower is a whole number. */
  roundPower: number; roundBonus: number; soloPay: number; groupPay: number; areaPay: number
  hardened: boolean
}
export const STOCK: Readonly<Tuning> = {
  cruise: 158, turn: 3.05, surge: 1.65, surgeDrain: 34, surgeFill: 7, graze: 75, wakeLife: 8, wakeDrift: 1,
  gravity: 1, bleed: .55, refund: 3, drain: 1, hitCost: 5, roundPower: 1, roundBonus: 1, soloPay: 1, groupPay: 1, areaPay: 1, hardened: false,
}
export interface Perk { name: string; gain: string; cost: string; apply(t: Tuning): void }

/** Order is part of the replay format: only ever append. */
export const PERKS: readonly Perk[] = [
  { name: 'Long wake', gain: 'Your wake lasts 40% longer.', cost: 'You turn 14% wider.', apply: t => { t.wakeLife *= 1.4; t.turn *= .86 } },
  { name: 'Hard rudder', gain: 'You turn 30% tighter.', cost: 'Your wake fades 20% sooner.', apply: t => { t.turn *= 1.3; t.wakeLife *= .8 } },
  { name: 'Heavy keel', gain: 'You keep slingshot speed three times as long.', cost: 'Gravity pulls you 40% harder.', apply: t => { t.bleed /= 3; t.gravity *= 1.4 } },
  { name: 'Light sail', gain: 'Starlight cancels half the gravity on you.', cost: 'Slingshots fade twice as fast.', apply: t => { t.gravity *= .5; t.bleed *= 2 } },
  { name: 'Afterburner', gain: 'Surge is 30% faster.', cost: 'It burns fuel 45% faster.', apply: t => { t.surge *= 1.3; t.surgeDrain *= 1.45 } },
  { name: 'Skimmer', gain: 'Grazing a star fills surge twice as fast.', cost: 'Surge no longer refills on its own.', apply: t => { t.graze *= 2; t.surgeFill = 0 } },
  { name: 'True circle', gain: 'Loops rounder than 82% pay more, up to half again.', cost: 'Rougher loops pay much less.', apply: t => { t.roundPower += 2; t.roundBonus *= 1.5 } },
  { name: 'Shepherd', gain: 'Loops with two or more suns pay 40% more.', cost: 'A sun caught alone pays half.', apply: t => { t.groupPay *= 1.4; t.soloPay *= .5 } },
  { name: 'Lone hunter', gain: 'A sun caught alone pays double.', cost: 'Loops with company pay 25% less.', apply: t => { t.soloPay *= 2; t.groupPay *= .75 } },
  { name: 'Slow clock', gain: 'Your clock runs 20% slower.', cost: 'Each sun gives back a third less time.', apply: t => { t.drain *= .8; t.refund *= .67 } },
  { name: 'Hardened wake', gain: 'Beams, comets and blast waves can\u2019t cut your wake.', cost: 'Gravity bends it three times as far.', apply: t => { t.hardened = true; t.wakeDrift *= 3 } },
  { name: 'Wide net', gain: 'Area pays three times as much.', cost: 'You fly 8% slower.', apply: t => { t.areaPay *= 3; t.cruise *= .92 } },
]
export function tune(perks: readonly number[]): Tuning {
  const t = { ...STOCK }
  for (const p of perks) PERKS[p].apply(t)
  return t
}
