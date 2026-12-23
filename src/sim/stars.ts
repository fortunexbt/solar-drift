/** What a star is made of, in game units. One solar mass pulls with gm = 110,000 units³/s². */
export const G = 110_000

export interface StarClass { name: string; mass: number; temp: number; radius: number; light: number }

/**
 * Main-sequence stars. Temperatures are the usual ones for each spectral type. Pull is linear in mass. Two things are
 * compressed so a screen can hold them: drawn radius goes as mass^0.45 instead of about mass^0.8, and light as
 * mass^0.875, the fourth root of the mass-luminosity relation L = M^3.5. The numbers are written out because the
 * simulation can't call Math.pow and stay identical between browsers. physics.test.ts holds them to those laws.
 */
export const CLASSES: readonly StarClass[] = [
  { name: 'M2', mass: .45, temp: 3500, radius: 11.9, light: 50 },
  { name: 'K5', mass: .7, temp: 4400, radius: 14.5, light: 73 },
  { name: 'G2', mass: 1, temp: 5770, radius: 17, light: 100 },
  { name: 'F5', mass: 1.3, temp: 6500, radius: 19.1, light: 126 },
  { name: 'A0', mass: 2.3, temp: 9700, radius: 24.7, light: 207 },
  { name: 'B8', mass: 3.4, temp: 12500, radius: 29.5, light: 292 },
  { name: 'B5', mass: 5.5, temp: 15500, radius: 36.6, light: 444 },
]

/** CIE 1931 colour matching, the piecewise-Gaussian fit from Wyman, Sloan and Shirley (2013). */
function cie(nm: number): [number, number, number] {
  const g = (m: number, a: number, b: number) => { const t = (nm - m) * (nm < m ? a : b); return Math.exp(-.5 * t * t) }
  return [
    1.056 * g(599.8, .0264, .0323) + .362 * g(442, .0624, .0374) - .065 * g(501.1, .049, .0382),
    .821 * g(568.8, .0213, .0247) + .286 * g(530.9, .0613, .0322),
    1.217 * g(437, .0845, .0278) + .681 * g(459, .0385, .0725),
  ]
}
/** Planck's law summed over the visible band, as CIE xy chromaticity. */
export function planckXY(kelvin: number): [number, number] {
  let X = 0, Y = 0, Z = 0
  for (let nm = 380; nm <= 780; nm += 5) {
    const power = 1 / (nm ** 5 * (Math.exp(1.438777e7 / (nm * kelvin)) - 1))
    const [x, y, z] = cie(nm)
    X += power * x; Y += power * y; Z += power * z
  }
  return [X / (X + Y + Z), Y / (X + Y + Z)]
}
/** Linear sRGB of a black body, scaled so its brightest channel is 1. Colours outside the gamut are clipped. */
export function blackbody(kelvin: number): [number, number, number] {
  const [x, y] = planckXY(kelvin), X = x / y, Z = (1 - x - y) / y
  const rgb = [3.2406 * X - 1.5372 - .4986 * Z, -.9689 * X + 1.8758 + .0415 * Z, .0557 * X - .204 + 1.057 * Z].map(v => Math.max(0, v))
  const top = Math.max(...rgb)
  return [rgb[0] / top, rgb[1] / top, rgb[2] / top]
}
export function css(kelvin: number): string {
  return '#' + blackbody(kelvin).map(v => Math.round(255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055)).toString(16).padStart(2, '0')).join('')
}
