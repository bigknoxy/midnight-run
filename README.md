<div align="center">

# MIDNIGHT RUN

**An endless 3D night racer written in raw WebGL — one HTML file, no engine, no assets, no dependencies.**

[![Live demo](https://img.shields.io/badge/live_demo-5ff0ff?style=for-the-badge)](https://bigknoxy.github.io/midnight-run/)
[![CI](https://github.com/bigknoxy/midnight-run/actions/workflows/ci.yml/badge.svg)](https://github.com/bigknoxy/midnight-run/actions/workflows/ci.yml)
[![Pages](https://img.shields.io/badge/pages-live-ff3d8b?style=for-the-badge)](https://bigknoxy.github.io/midnight-run/)
[![Dependencies](https://img.shields.io/badge/dependencies-none-ffc24a?style=for-the-badge)](#)
[![Licence](https://img.shields.io/badge/licence-MIT-5ff0ff?style=for-the-badge)](#licence)

[**Play it in the browser →**](https://bigknoxy.github.io/midnight-run/game.html)

</div>

![Gameplay](docs/screenshot.jpg)

<div align="center">

**Neon-lit expressway · procedural city · synthesised engine note · runs completely offline**

</div>

---

## Play

| | |
|---|---|
| **In your browser** | [bigknoxy.github.io/midnight-run](https://bigknoxy.github.io/midnight-run/) — landing page with the game one click away |
| **Straight to the game** | [bigknoxy.github.io/midnight-run/game.html](https://bigknoxy.github.io/midnight-run/game.html) |
| **Offline, forever** | Download `index.html` from the [latest release](https://github.com/bigknoxy/midnight-run/releases/latest), open it in any browser. It never touches the network. |
| **From source** | `git clone && python3 serve.py` → `http://localhost:8090` |

---

## What's in the box

<div align="center">

| Rendering | World | Feel | Sound |
|---|---|---|---|
| Eight hand-written GLSL programs. Wet-asphalt shader with distance-faded detail, procedural building windows, ray-based night sky, additive glow quads for every pool of light. | An endless curving highway with analytic elevation. Chunk-streamed skyscrapers, segmented neon signage, streetlights, overhead gantries and tunnels — plus **four cities** you unlock by travelling. | Grip-based drift with true slip angle, body lean, tyre smoke, a six-speed gearbox and nitrous that kicks the camera out. | Engine, gear changes, tyre squeal, wind, impacts and an ambient synthwave score — all generated live by the Web Audio API. |

### Progress, unlocks and the leaderboard

| | |
|---|---|
| **Pause** | The `II` button in the HUD (or `P`) freezes the run, suspends the audio and opens a panel with Resume, Settings, Scores, Restart and Menu. On a phone the same panel is a single tap away. |
| **Settings** | Speed units (**km/h ↔ mph**), callsign, audio and bloom. Everything is written to `localStorage` under `mr.save.v2` and survives a reload. |
| **Car skins** | Five liveries — Midnight Noir, Vapor Wave, Ember, Ghost Pearl and Toxic — unlocked at 0 / 2.5k / 7k / 16k / 32k metres. The car mesh is rebuilt with the new paint and light colours. |
| **Cities** | Four cities — Neo-Tokyo, Kowloon Deep, Shibuya Rain and Offshore Mile — unlocked at 0 / 5k / 12k / 25k metres. Each repaints the neon palette, fog, streetlights, skyline and sky glow. |
| **Scores** | Every run is recorded locally; your best twelve are kept. |
| **Global leaderboard** | The board is served by `serve.py` from the **archon** durable state store (revisioned and audited) and mirrored into `leaderboard.json`, which is what the static site serves. Your best run can be submitted to it from the Scores panel. |

</div>

**No engine. No framework. No textures, models or audio files.** Every polygon, every pixel of
light and every sound is generated at runtime from a single HTML document.

---

## Controls

| Action | Keyboard | Touch |
|---|---|---|
| Throttle | `W` / `↑` | ▲ pad, bottom right |
| Brake | `S` / `↓` | ▼ pad |
| Steer | `A` `D` / `←` `→` | ◀ ▶ pads, bottom left |
| Nitrous | `Space` | NITRO pad |
| Camera | `C` | — |
| Pause | `P` | — |
| Mute | `M` | — |
| Restart | `R` | — |

---

## Under the bonnet

A few things worth pointing at, because they aren't obvious:

- **The road is analytic.** The highway's curvature and elevation are real functions, so the
  surface normal is evaluated per-fragment from those functions rather than interpolated across
  the mesh. Get that wrong and the road facets visibly on every bend.
- **The renderer is 8-bit honest.** There is no HDR buffer, so every emissive value, bloom
  threshold and tonemap curve is tuned to stay inside 0–1 without clipping the neon.
- **The ground lights follow the tarmac.** Every light pool is a strip that samples the road's
  surface along its length, so nothing punches through the road on a slope.
- **The city streams by chunk.** Content is generated deterministically per 24 m chunk from a
  seeded PRNG, so the world is infinite, reproducible and free of garbage-collection churn.
- **Traffic is simulated, not scripted.** Cars are spawned with randomised lanes and speeds,
  they overtake, they get passed, and near-misses chain into a score multiplier.

### Diagnostics

Append query parameters to the URL:

| Parameter | Effect |
|---|---|
| `?debug=1` | Live overlay: FPS, frame count, buffer size, FBO status, GL error and the GPU renderer string |
| `?wet=0` | Disable the wet-road reflection layer |
| `?pud=0` | Disable puddle variation |
| `?glow=0` | Disable all additive glow quads |
| `?nrm=0` | Use interpolated (faceted) road normals instead of the analytic ones |

---

## Validation harness

Rendering bugs in this project were subtle — missing geometry, a reversed triangle winding,
a framebuffer format the driver silently rejected. `test/` contains a headless-Chrome
DevTools-Protocol harness that drives the real game, captures frames straight off the canvas
and reads back the scene framebuffer to assert on what was actually rasterised.

```bash
# boot the game, drive it, and assert it renders and advances
node test/smoke.mjs "file://$PWD/index.html"

# full manual harness: frames, state and probes
node test/cdp.mjs "file://$PWD/index.html" /tmp/shot.png 5000 \
  "window.__start(); window.__key('KeyW',true); JSON.stringify(window.__step(120));"

# static checks: parses, self-contained, required runtime hooks
python3 tools/validate.py index.html
```

CI runs the static validation and the smoke test on every pull request, and only deploys
when both are green.

---

## Repository layout

```
index.html          the entire game — this is the artefact that ships
landing.html        the landing page deployed at /
serve.py            no-cache static server + the leaderboard API
leaderboard.json    the mirrored global board (static hosts read this)
tools/validate.py   static validation used by CI
test/harness.mjs    reusable headless-Chrome (DevTools Protocol) harness
test/suite.mjs      behavioural test suite — drives the real game
test/run.mjs        the runner: static checks + browser suite (+ --api)
test/api-suite.mjs  leaderboard service tests
test/smoke.mjs      quick CI smoke test
test/cdp.mjs        interactive harness CLI (screenshots, probes)
docs/screenshot.jpg documentation art
VERSION             semver, bumped automatically by CI
.github/workflows/  CI + Pages deploy + automatic release
```

### The leaderboard

`serve.py` is both the static server and the leaderboard API:

```
GET  /leaderboard.json   -> {endpoint, updated, entries[]}
GET  /api/leaderboard    -> the same document
POST /api/leaderboard    -> {name, score, dist, city, skin}
```

Scores live in the **archon** durable state store (project scoped, revision tracked,
audited). Every accepted score is also appended to a local write-ahead journal, so a
score is never lost if the process restarts mid-write; the journal is replayed on
startup and trimmed once the store confirms the entry. The board is mirrored into
`leaderboard.json`, which is what the static site serves, and the mirror is published
to the repository (debounced) so the GitHub Pages copy stays current.

### The test suite

```bash
node test/run.mjs          # static validation + browser suite + phone viewport
node test/run.mjs --api    # also exercises the leaderboard service (needs archon)
```

The browser tests drive the real game in headless Chrome: they hold the throttle,
steer into the barriers, fire the nitrous, crash into traffic, open the panels with
**real pointer events** (not synthetic `.click()`, which would hide `pointer-events`
bugs), type into the callsign field, feed the leaderboard malformed data and take
the storage away entirely to prove the game still boots.

## Release flow

Every green push to `main` deploys the site to GitHub Pages, tags a release from `VERSION`,
attaches the standalone `index.html` and bumps the patch version. `main` is protected: changes
land through pull requests, and the repository owner can bypass.

---

## Licence

MIT — see [LICENSE](LICENSE).

<div align="center">
<sub>Built with raw WebGL. No engines were harmed.</sub>
</div>
