# Changelog

All notable changes to Solar Drift are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses semantic versioning.

## [2.0.0] - Unreleased

A new game on the old idea.

### Added

- Real gravity, and six systems with their own physics: a cluster, a binary, comets, a pulsar, a red giant and a black hole.
- A search that flies the lines you didn't take from the exact moments you could have, tests the best with shaky hands, and lets you watch it or take over.
- Replays stored as inputs, shareable as links, with scrubbing and take-over from any moment.
- One shared sky a day, a ghost of your best run or the autopilot, and twelve upgrades with a price each.
- A WebGL2 renderer with star surfaces, a plasma wake that cools as it ages, traced lensing and restrained bloom.
- A score in which each caught sun becomes a voice.

### Changed

- Loops pay for roundness and area as well as suns. Old scores aren't comparable and stay under their old key.
- A `?seed=` link still opens a sky, but the sky for a given number is different.

### Removed

- The single arena, its red bodies and walls, and the Canvas 2D renderer.

## [1.0.0] - 2026-07-21

### Added

- A first-run flight manual, concise product-truth messaging, and exposed daily/local-score panels.
- Responsive coarse-pointer controls and compact small-screen HUD behavior.
- Semantic buttons, keyboard focus treatment, canvas instructions, live announcements, and zoom-safe viewport behavior.
- Deterministic tests for vector, meta progression, leaderboard, daily seed, formatting, and run-code utilities.
- GitHub Actions workflows for pull-request verification and GitHub Pages deployment.
- Project metadata, original favicon/social-preview artwork, contribution guidance, and MIT licensing.

### Changed

- Renamed the launch package to Solar Drift and updated its current Vite, TypeScript, and test toolchain.
- Replaced unverifiable, malformed audio blobs with a fully procedural WebAudio score.
- Synchronized input state across pause, resume, restart, game-over, and quit transitions.

### Removed

- Four corrupted MP3 files with no usable metadata or substantiated provenance.
