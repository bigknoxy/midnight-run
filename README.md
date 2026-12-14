# MIDNIGHT RUN

A self-contained, offline 3D night racer. One HTML file, native WebGL, no dependencies,
no external assets, no network calls at runtime.

![genre](https://img.shields.io/badge/renderer-native%20WebGL1-5ff0ff) ![deps](https://img.shields.io/badge/dependencies-none-ff3d8b)

## Play

Open `index.html` in any WebGL-capable browser, or serve the folder:

```bash
python3 serve.py          # http://0.0.0.0:8090
```

**Controls**

| Action | Keyboard | Touch |
|---|---|---|
| Throttle | `W` / `↑` | ▲ pad (bottom right) |
| Brake / reverse | `S` / `↓` | ▼ pad |
| Steer | `A` `D` / `←` `→` | ◀ ▶ pads |
| Nitrous | `Space` | NITRO pad |
| Camera | `C` | — |
| Pause | `P` | — |
| Mute | `M` | — |
| Restart | `R` | — |

## What's inside

- **Rendering** — native WebGL1, 8 hand-written GLSL programs. Procedural wet-asphalt shader
  with distance-faded detail, procedural building-window shader, ray-based night sky, additive
  glow quads for light pools and neon, and a post chain of bright-pass → separable blur bloom →
  composite with vignette, chromatic aberration, radial motion blur, speed streaks, grain and an
  ACES-style tonemap.
- **World** — an endless highway with analytic curvature and elevation, chunk-streamed city
  (buildings, segmented neon signage, streetlights, overhead gantries, tunnels), traffic that
  thickens with distance.
- **Car** — a lofted low-poly supercar with glass canopy, aero, diffuser, wing, quad taillight
  bar, spoked wheels and a procedural engine synth (6 gears), tyre squeal, wind, nitrous,
  impacts, an ambient pad and a synthwave sequencer, all Web Audio synthesis.
- **Gameplay** — frame-rate-independent handling, grip-based drift with slip angle and tyre smoke,
  nitrous with FOV kick, near-miss chaining, barrier scrapes, impact debris, three camera modes
  and a full HUD with an SVG tachometer.

## Diagnostics

Append query parameters to the URL:

| Param | Effect |
|---|---|
| `?debug=1` | FPS, frame count, buffer size, FBO status, GL error and GPU renderer overlay |
| `?wet=0` | Disable the wet-road reflection layer |
| `?pud=0` | Disable puddle variation |
| `?glow=0` | Disable all additive glow quads |
| `?nrm=0` | Use interpolated (faceted) road normals instead of the analytic ones |

## Validation harness

`test/` holds a headless-Chrome DevTools-Protocol harness used to verify the game
end-to-end — driving it with synthetic input, capturing frames straight off the canvas and
reading back the scene framebuffer to assert on what was actually rasterised.

```bash
node test/cdp.mjs 'file:///root/code/midnight-run/index.html' /tmp/shot.png 5000 \
  "window.__start(); window.__key('KeyW',true); JSON.stringify(window.__step(120));"
```

## Notes

- Developed and validated against a software WebGL rasteriser (SwiftShader); the renderer is
  GPU-light (~30 draw calls, ~35k triangles, four fullscreen post passes) and holds 60 FPS on
  ordinary hardware.
- The page is fully self-contained — it runs from `file://` with no server.
