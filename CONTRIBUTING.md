# Contributing

Use Node 20.19 or newer. `npm ci`, then `npm run dev`. Run `npm run check` before you open a pull request.

- Read the simulation rules in [AGENTS.md](./AGENTS.md) before touching `src/sim/`. One stray `Math.sin` breaks shared replays between browsers, and a test looks for it.
- Keep keyboard, pointer and touch working, with visible focus and useful labels.
- Don't add analytics, accounts or remote storage.
- Don't add fonts, recordings or images without a source and a licence that allows redistribution.
- Describe what the player will notice, say whether old replays still play, and include a screenshot for visual changes.

Your work is licensed under the project's MIT License.
