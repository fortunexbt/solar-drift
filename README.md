# Solar Drift

You fly a ship that never stops, through real gravity. Loop your wake around a sun and it's yours. When the run ends, the game goes back to each moment you started a new line, copies that exact state, and flies the lines you didn't take.

**Play it: [solar-drift-zeta.vercel.app](https://solar-drift-zeta.vercel.app/)** (also on [GitHub Pages](https://fortunexbt.github.io/solar-drift/))

**Zero dependencies.** The game is TypeScript on the browser's own WebGL2 and Web Audio: no packages and no game engine. TypeScript, Vite, Vitest and Playwright build and test it, and none of them ship.

![The title screen. A sun lights the words Solar Drift, and a fan of possible flight paths leaves one ship.](./docs/images/title.webp)

## The line you missed

A finished run is stored as its inputs, 60 a second. The simulation gives the same bits every time, so any moment of a run can be rebuilt exactly. After each system a worker does this:

1. It finds every moment you started a new line: a launch, a closed loop, a crash.
2. From a copy of that state, it flies up to 16 other lines with the nine rudder positions and surge that you have.
3. It keeps a line only if it made more light than you did in the same seconds, with at least as many suns.
4. It flies the best one eight more times with shaky hands: a tenth of a second late, 15% off, on a keyboard. You see how many of those still beat you.

![A finished run. An orange dashed line shows two suns for 1,245 light, a white line from the same spot shows four for 4,091.](./docs/images/missed.webp)

You can watch that line against your own, or take over from the moment it starts. You can also scrub any replay, including one somebody sent you, and take over wherever you like.

A suggested line is itself a recorded run, so the claim is checkable. The tests decode each tape, fly it from nothing and compare the light.

### How well it works

I measured it on 60 runs by synthetic pilots of three strengths, 20 skies each, on 23 December 2026. `node scripts/measure.ts 20` repeats it.

| Pilot | Median light | Moments where a better line was found | Biggest miss, against the run's light | Still better with shaky hands |
| --- | --- | --- | --- | --- |
| Beginner: 0.15 s late, 20% off, picks among 4 plans | 1,839 | 241 of 278 (87%) | 139% | 84% of flights |
| Practised: 0.1 s late, 15% off, picks among 3 plans | 11,755 | 380 of 577 (66%) | 47% | 69% of flights |
| Autopilot: exact, always takes its first plan | 27,955 | 313 of 776 (40%) | 39% | 43% of flights |

All 934 suggested tapes reproduced the exact gain when flown cold. The better you fly, the less it finds and the more precise its suggestions get. For the autopilot's own runs, more than half the shaky flights of the top suggestion failed, so for a strong run read the "times out of 8" before you believe the line. Analysis took 0.9 to 2.2 seconds of CPU a run, in a worker, while the run was still going.

Synthetic pilots aren't people. The search also only considers near-circular loops round up to four suns, so "nothing better found" means nothing better of that shape. It never plans a slingshot on purpose.

### What's close to it

- [Street Fighter 6](https://dashfight.com/news/street-fighter-6-is-getting-the-best-replay-feature-6316) and Tekken 8 let you take control at any point in a replay. You have to know what to try.
- [TMInterface](https://sai-moen.github.io/TMInterface-AS-SaiMoen/blog/bf_intuition) searches for better inputs in Trackmania by brute force. It's a separate tool for building tool-assisted runs, and you pick the moment and the target.
- Chess sites mark the move that lost the game and play out a better one. That works because a board is easy to copy. Here the board is a ship at speed.

## Flying

| Action | Keyboard | Touch or mouse |
| --- | --- | --- |
| Steer | Left and Right, or A and D | Hold a pad, or drag where you want to go |
| Surge | Space, Shift, Up or W | Hold Surge, or put a second finger down |
| Pause | Escape | Pause |
| Sound | M | Sound |

You start with 60 seconds, drawn as the ring round the system. Each sun gives back three. Touching a sun costs five and your wake. Skimming one refills surge.

`light = (light of the suns × how many + area ÷ 100) × roundness × chain`

Roundness is 4πA ÷ P², so a circle is 100%. Two suns in one loop pay four times what one does.

Three suns in each system carry an upgrade with a price attached, such as a wake that lasts 40% longer on a ship that turns 14% wider. You can keep one from the suns you caught.

## Six systems

| System | What's different |
| --- | --- |
| Open cluster | Fixed suns. Gravity bends your heading and hands back the speed it lent. |
| Binary | Two heavy suns orbit each other. Pass behind one and it throws you, as in a real gravity assist. |
| Comet fall | Comets on long ellipses cut your wake. Catch their star and they fly off. |
| Pulsar | Two beams sweep round every eight seconds and burn wake. Inside the light cylinder they can't reach. |
| Red giant | It swells for 30 seconds and blows. Loop it first for the biggest single sun in the game. |
| Black hole | It winds your wake round and swallows suns. Your clock runs slow near it. |

The first is always the cluster and the sixth always the hole. The order between depends on the sky. After six, they come round again a quarter heavier.

![A run round the black hole. The wake cools from blue-white to orange and the disc bends over the top of the hole.](./docs/images/hole.webp)

There's one shared sky a day, seeded by the date in UTC. Your best run on a sky comes back as a ghost, and before you have one you race the autopilot.

## What's real

- Gravity is Newton's inverse square law, proportional to mass, integrated 120 times a second with a symplectic step. A binary keeps its energy to within 0.01% over ten minutes and comets obey Kepler's second and third laws, both tested.
- The black hole uses the [Paczyński and Wiita](https://ui.adsabs.harvard.edu/abs/1980A%26A....88...23P) potential. A test confirms orbits hold at 3.6 Schwarzschild radii and fall in from 2.7.
- The sky around the hole is ray traced along light paths in Schwarzschild's metric, and its disc is brighter on the side coming toward you.
- Star colours are Planck's law through the CIE 1931 eye response, tested against illuminant A and the 6500 K point. The interface takes its colours from the same function.

The distances aren't real. I also compressed the sizes and brightness of stars so a red dwarf and a blue star fit one screen. The blast that follows the red giant is drawn, not simulated.

## Run it

Node 20.19 or newer.

```bash
npm ci
npm run dev
npm run check          # types, tests, build
npm run test:browser   # drives the build in Chromium and WebKit, needs Node 24
```

| Path | What it does |
| --- | --- |
| `src/sim/` | The simulation, replay format, autopilot and search. No browser APIs, no clock, no unseeded randomness. |
| `src/gl/` | WebGL2 renderer: star surfaces, plasma wake, lensing, bloom |
| `src/audio/score.ts` | The score. Each caught sun adds a voice, lower for heavier stars |
| `src/ui/` | Input, ghosts, plates, saved bests |
| `src/main.ts` | Ties them together |

Shared links hold the whole flight, usually 5 to 8 KB of text after the `#`, so it never reaches a server. Old `?seed=` links still open, though a seed now makes a different sky.

## Data and credits

Nothing leaves your browser. There are no accounts, analytics or cookies. Your best runs and sound setting stay in local storage. Sound starts off.

The typeface is [Anybody](https://github.com/Etcetera-Type-Co/Anybody) under the SIL Open Font License, in `src/fonts/OFL.txt`. Everything else is drawn or synthesised by the code here, under the [MIT License](./LICENSE). Made by fortunexbt.
