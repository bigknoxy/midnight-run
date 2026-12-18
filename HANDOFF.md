# MIDNIGHT RUN — Handoff

Everything a fresh session needs to continue without missing a beat.
Written at the end of a long session; the work is **mid-flight** (see §1).

---

## 0. The one-minute version

* **What it is**: an endless 3D night racer in a **single self-contained `index.html`** — raw WebGL 1, procedural
  geometry and shaders, Web Audio synthesis, zero dependencies, no network at runtime.
* **Where it lives**: `/root/code/midnight-run` → GitHub `bigknoxy/midnight-run` (public, `main` protected).
* **Live**: <https://bigknoxy.github.io/midnight-run/> (landing) and `…/game.html` (the game).
  Also served locally on `:8090` and via a `cloudflared` quick tunnel.
* **How it is verified**: `node test/run.mjs` drives the real game in headless Chrome; CI runs it and
  **blocks the deploy if it fails**. `agy --model gemini-4-neon-high` is used as an independent reviewer.
* **Right now**: the game, the CI, the Pages deploy, the releases, the versioning and the leaderboard
  service all work. The full suite is green: **83 passed, 0 failed** (static + Python service unit +
  58 desktop + 3 phone + landscape + short-portrait + 320px + WebGL-unavailable + perf probe + 12 service).
  Four independent `agy` review rounds have been run and every BLOCKER/MAJOR fixed. All issues in
  the backlog (#7–#50) are implemented and closed **except #8**, the manual physical-device pass.

---

## 1. Current state — what works, what does not

### Working and verified
| Area | State |
|---|---|
| Gameplay (throttle, brake, steer, drift, nitrous, collisions, near-miss chains, crash → restart) | working, covered by tests |
| Renderer (wet asphalt, procedural building windows, night sky, additive light pools, bloom/vignette/CA/motion-blur post chain) | working; verified by reading back the scene framebuffer |
| Pause button + panel, settings panel, leaderboard panel | working; panels take real pointer events |
| km/h ↔ mph, callsign, audio/bloom toggles, persistence (`localStorage` key `mr.save.v2`) | working |
| 5 car skins, 4 cities, unlocked by distance travelled | working |
| Global leaderboard: `serve.py` API → **archon** durable state store → mirrored to `leaderboard.json` → served by Pages | working, with a write-ahead journal (`leaderboard.wal.jsonl`) so an acknowledged score survives a restart |
| CI: validation + Python unit + browser/viewport/perf/service tests → build → Pages deploy → tag/release → auto version-bump PR | green on `main` |
| Releases | v1.0.0 … v1.0.5, each with `index.html` attached |

### Open
**Nothing known.** The full suite is green: **83 passed, 0 failed**
(`node test/run.mjs --api` — static + Python service unit tests + 58 desktop + 3 phone + landscape +
short-portrait + 320px + WebGL-unavailable + perf probe + 12 leaderboard-service tests). Reviewer rounds 3
and 4 found and all fixes are landed:
* **Leaderboard service**: WAL is scoped per `LEADERBOARD_DOC`; startup loads Archon *before*
  replaying the WAL; `save_board()` merges store + latest + journal under `_persist_lock` and
  refreshes the in-memory board from the merge; transient store failures never lock the cache;
  WAL trimming removes exactly the snapshotted journal lines (out-of-top-50 entries are dropped);
  persist work is coalesced through one worker; git commit/push runs off the request lock path;
  the HTTP server uses an explicit static allowlist (no `.git/`, `serve.py`, journals) and
  validates/bounds POST bodies and sanitises names/city/skin; duplicate `(name, score)` rows collapse.
* **Game**: geometry emitters are bounds-guarded and `batchToMesh` drops out-of-range triangles;
  glow strips are baked per chunk/city into a static batch; attrib locations/offsets are cached and
  a global attribute mask disables unused slots; nitro uses hysteresis and an audio edge trigger;
  touch inputs use a pointer map with window/lost-capture cleanup and are cleared on pause/crash/
  start/menu; WebGL-unavailable shows a fatal message and halts cleanly; safe-area/landscape/short-
  portrait CSS no longer overlaps; leaderboard POST prefers same-origin then falls back to the
  published endpoint, with timeouts and honest refresh toasts.
* **Tests**: `mobileSuite` actually runs (the previous import aliased desktop `suite`), plus
  landscape/short-portrait/WebGL-off sections; API tests delete the WAL and restart to prove
  Archon persistence; reset-confirmation, city-rebuild, paused-hotkeys and touch-release
  assertions are now real.

The suite takes **≈10–11 min** on this host; the CI runner does it in ~2 min.

Implemented from the GitHub backlog (closed #7, #9–#20, #21–#26): random default callsigns,
daily seeded runs + Daily board tab, deterministic boost strips, missions with score rewards,
personal-best ghost replay, leaderboard filters/rank/badges, service sanity bounds + idempotent
`submission_id` + per-IP rate limiting + `/api/health` + logging/metrics, offline submission queue,
first-run touch tutorial + handedness + steering sensitivity, master/music volume sliders +
reduce-motion, Gamepad API, background auto-pause + unload guard, weather/sky distance progression,
adaptive music intensity + per-skin engine voices, photo capture + refreshed landing screenshot,
save export/import, Python unit tests for `serve.py`, and the adaptive-quality cooldown plus
`test/perf-probe.mjs`. **Remaining open issue: #8 (manual real-device verification).** P2/P3 items #43–#48 are now also completed: `src/` module split + zero-dep build + expanded validation, tiered/career-reward missions + Garage + cycling atmosphere/city differences, ghost pace HUD/compacted storage/daily separation, HUD/boost/gamepad/audio/landing polish, serve ops hardening, and van traffic archetype.

---

## 2. Repository layout

```
index.html            THE GAME — generated single-file artefact (do not edit by hand; edit src/ and run tools/build.py)
src/template.html     HTML shell with {{STYLE}} / {{SCRIPT}} placeholders
src/style.css         all game CSS
src/js/*.js           ordered authored JS modules (math, device, save, GL, mesh, world, input, traffic, audio, update, panels, HUD, render, loop)
tools/build.py        zero-dependency bundler: src/ -> index.html (`--check` verifies sync)
landing.html          landing page deployed at /
serve.py              no-cache static server + leaderboard API (GET/POST /api/leaderboard)
leaderboard.json      mirrored global board (static hosts read this)
leaderboard.wal.jsonl write-ahead journal (git-ignored)
tools/validate.py     static validation: parses, proves self-containment, checks runtime hooks
test/harness.mjs      reusable headless-Chrome (DevTools Protocol) harness
test/suite.mjs        behavioural suite — drives the real game
test/mobile-suite.mjs phone/landscape/short suites (exported from suite.mjs)
test/api-suite.mjs    leaderboard service suite (needs the archon CLI)
test/run.mjs          runner: static checks + browser suite + phone viewport (+ `--api`)
test/smoke.mjs        quick smoke test
test/cdp.mjs          interactive harness CLI (screenshots, probes)
test/ascii.py         renders a PNG as ASCII (used to "see" frames without eyes)
docs/screenshot.jpg   documentation art
VERSION               semver, bumped automatically by CI
.github/workflows/ci.yml   validate → build → deploy → release
HANDOFF.md            this file
```

### Architecture of `index.html`
* **Data model**: `SKINS` (5 liveries) and `CITIES` (4 palettes) drive car colour and world palette.
  `SAVE` (localStorage `mr.save.v2`) holds units, callsign, skin, city, best, totals and the score table.
  `loadSave()` deep-validates every field; corrupt data degrades to defaults instead of throwing.
* **Rendering**: 8 GLSL programs — solid, building-windows, road, glow, sky, post, bright-pass, blur.
  The road normal is **analytic** (computed from the curve equations, not interpolated) — do not regress that.
  The ground light pools are **strips that follow the road surface**.
* **Post chain**: scene FBO → bright pass → separable blur bloom → composite (vignette, chromatic
  aberration, radial motion blur, speed streaks, grain, ACES-ish tonemap).
* **Panel system**: one `#panel` container, `PANEL` state, delegated clicks, `setPaused()` suspends the
  `AudioContext`, `syncBodyClass()` toggles `body.playing` (the touch pads only show while driving).

---

## 3. Tooling and how to use it

### Build + run the tests
```bash
cd /root/code/midnight-run
python3 tools/build.py            # rebuild index.html from src/
python3 tools/build.py --check    # CI/validation verifies the artifact is in sync
node test/run.mjs --api           # static validation + browser/viewports + perf probe + HTTP/service tests
```
`serve.py` supports `LEADERBOARD_STORE=archon|file|memory`; the API suite now uses the file store and needs no
Archon CLI, so CI runs `--api` on every push.
The suite takes **≈12–15 min** on this host (SwiftShader software rendering). It writes a page screenshot
with `test/cdp.mjs` and can dump the canvas with `window.__png()`.

### Use the `agy` reviewer (this is the requested workflow)
```bash
cd /root/code/midnight-run
agy --model gemini-4-neon-high --dangerously-skip-permissions \
    --add-dir /root/code/midnight-run --print="$(cat /tmp/review_prompt.txt)"
```
Ask for a **BLOCKER / MAJOR / MINOR** review with `file:line` evidence and a SHIP / DO NOT SHIP verdict.
Four rounds have been run this way; all BLOCKER/MAJOR findings from every round are fixed.
Save the prompt to a file first so it can be re-run verbatim.

### Deploy
Push to `main` → CI validates → builds `site/` → deploys to Pages → tags a release → opens a
version-bump PR. The release job skips commits whose message contains `chore: sync leaderboard`.

**Merging the version-bump PR needs `--admin`:**
```bash
gh pr merge <n> --squash --admin --delete-branch
```
The bump PR is opened by `github-actions`, and a PR run cannot approve itself, so GitHub parks those
runs as `action_required` and reports *no checks*. The admin bypass exists precisely for this, and it
is why the branch protection is configured with `enforce_admins: false`.

### Local services
```bash
python3 serve.py                                   # :8090 static + leaderboard API
nohup /usr/local/bin/cloudflared tunnel --url http://localhost:8090 > /tmp/cloudflared-mr.log 2>&1 &
# the public URL goes into TUNNEL_URL.txt and is published inside leaderboard.json
```

---

### Performance probe
```bash
node test/perf-probe.mjs            # desktop 640x360 + phone 412x689, ~5s each
node test/perf-probe.mjs --quick    # desktop only, ~3s (also run by `test/run.mjs`)
```
It reports software-rendered rAF FPS, synchronous script/render time per frame, adaptive
`resScale`, canvas size and WebGL errors. Baseline on this shared SwiftShader host (load ~19):
`scriptMsPerFrame` ≈ 2.5–9 ms, rAF `avgFps` ≈ 0.5–1.8 (software GPU is the limit), `glError` 0,
no console errors. The probe asserts only catastrophic thresholds (`scriptMsPerFrame ≤ 50`,
frames progress, no GL/console errors) so a busy host cannot make it flaky. Adaptive resolution
now has a 3 s cooldown and 34/58 FPS hysteresis so it cannot thrash.

## 4. Known issues and how to reproduce them

### Test-suite gotchas (cost a lot of time — do not repeat them)
* **Do not probe `window.G`** — `G` is a top-level `const`, so it is **not** a property of `window`.
  The harness waits for `window.__ready === true`, a flag the game sets at the end of its script.
* **A navigation must be awaited properly**: mark the old document (`window.__stale = 1`), navigate with a
  unique `?r=<timestamp>` marker and wait for `location.href` to contain it. Otherwise an eval can land on
  the document that is being replaced (the symptom is `getElementById(...)` returning `null`).
* **Programmatic `.click()` hides CSS bugs** — it bypasses `pointer-events`. Use real pointer events
  (`harness.clickEl(selector)` clicks the element's centre via CDP `Input.dispatchMouseEvent`) for anything
  that a human touches.
* **The game correctly refuses to pause on the crash screen** — a test that crashes and then clicks Pause
  will find no panel. Start a fresh run first.

### Environment gotchas (this host is shared and busy)
* **Load average is routinely 17–26** from other tenants (`lune-org` test runners). Page loads can take
  30 s+. If the suite times out, check `uptime` and `ps aux --sort=-%cpu | head` before assuming a bug.
* **Stale Chrome processes leak** and pile up (40+ seen once). Clean with
  `ps aux | grep "[c]hrome" | awk '{print $2}' | xargs -r kill -9`. The harness now kills the whole
  process group, but old runs can survive.
* **The `archon` CLI takes ~6–8 s per call** and blocks on a SQLite lock when several processes use the
  store. Hence: the service caches the board, persists in a background thread, and journals writes.
* **The archon state store is project-scoped**: `archon state list` inside this repo shows documents for
  `bigknoxy/midnight-run`. `archon state get leaderboard` is the live board.
* `archon workflow list` currently errors on a bad tier binding in `/root/.archon/config.yaml`
  (unrelated to this project) — `archon state …` still works.

### Do not regress these
* The road's **analytic normal** (not interpolated) — interpolated normals facet every 6 m and produce
  transverse bands on bends.
* The road ribbon's **mitred cross-sections** and the **triangle winding** (`q,q+1,q+3` / `q,q+3,q+2`).
  Reversed winding = half the road culled = the "shadows moving with you".
* `#panel { pointer-events: auto }` — `#ui` inherits `pointer-events: none`, so without it the modals
  are dead to real users (programmatic `.click()` hides this — use CDP `Input.dispatchMouseEvent`).
* The key handler must keep bailing out when `isTyping(e)` and when `PANEL` is open.
* Every string interpolated into panel HTML must go through `esc()`.

---

## 5. Next steps (in priority order)

1. **Verify on a real phone (#8)**: open the live URL (or the tunnel URL in `TUNNEL_URL.txt`), check the
   pause button, the settings panel, the unit toggle, a skin/city unlock, daily run, touch tutorial,
   ghost, and a leaderboard submission from a second device. Headless phone/landscape/short-portrait
   suites and real CDP pointer clicks are green, but no physical device has been used yet.
2. **Play it on a desktop** briefly as well (gamepad, photo key F, volume/reduce-motion).
3. Optional polish: HUD "Best" is metres-only; the leaderboard has no device/region label;
   crash-screen instant replay (the optional follow-up noted on #23); `?debug=1` documentation.
* Note: the live Archon `leaderboard` document was already empty when this stretch began (an earlier
  startup-WAL overwrite); it could not be recovered. The current code cannot repeat it, and the
  polluted test entries were removed from the local WAL.

---

## 6. Facts worth keeping

* GitHub: `bigknoxy/midnight-run`, default branch `main`, **protected**: pull requests required, admin
  bypass **enabled** (and `bigknoxy` is the only collaborator/admin), force-pushes and deletions blocked,
  linear history required, conversation resolution required.
* `gh` is authenticated with the scopes `gist, read:org, repo, workflow`.
* The repo description is set and the **homepage points at the Pages landing page**, so the GitHub URL
  links to the site.
* The leaderboard's write endpoint is published *inside* `leaderboard.json` (`endpoint` field), so the
  static site always knows where to POST without a rebuild.
* `serve.py` refuses to publish a test document: the mirror and the git commit are skipped unless
  `LEADERBOARD_DOC` is `leaderboard`.
