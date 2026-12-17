# Continuation prompt — MIDNIGHT RUN

Copy everything below into a fresh session.

---

You are continuing work on **MIDNIGHT RUN**, a self-contained 3D night racer that lives in a
single HTML file. The repo is at `/root/code/midnight-run` (GitHub `bigknoxy/midnight-run`, public,
`main` protected: PRs required, admin bypass enabled for `bigknoxy` only).

**Read `/root/code/midnight-run/HANDOFF.md` first** — it has the full architecture, the tooling, the
environment gotchas, the do-not-regress list and the open work. Do not re-derive anything it states.

Current state: everything works and is shipped. The test suite is **green (56 passed, 0 failed)**:
browser suite + phone viewport + leaderboard service. CI runs that suite and blocks the GitHub Pages
deploy if it fails. Live at <https://bigknoxy.github.io/midnight-run/> (landing) and `…/game.html`
(the game). A local copy is served on `:8090` via `serve.py`, plus a `cloudflared` tunnel.

Your job, in priority order:

1. **Run an independent review with `agy` and the neon model, then act on every BLOCKER and MAJOR.**
   Three previous rounds each found real bugs (4 blockers, then 3, then 3), so treat this as
   mandatory before calling the feature work finished:
   ```bash
   cd /root/code/midnight-run
   agy --model gemini-4-neon-high --dangerously-skip-permissions \
       --add-dir /root/code/midnight-run --print="$(cat /tmp/review_prompt.txt)"
   ```
   Write the prompt to a file first so it can be re-run verbatim. Ask for a BLOCKER/MAJOR/MINOR
   review with `file:line` evidence and a SHIP / DO NOT SHIP verdict. Then fix what it finds and
   re-run the suite.

2. **Verify it on real devices**: open the live URL on a phone and on a desktop. Check the pause
   button, the settings panel, the km/h ↔ mph toggle, a skin/city unlock, and a leaderboard
   submission from a second device. Everything so far has been verified headless.

3. **Keep the suite green**: `node test/run.mjs --api` (browser + phone + service; the `--api` part
   is skipped when the `archon` CLI is unavailable). Never weaken a test to make it pass — if a test
   is wrong, fix the test and say so.

4. Optional polish: the HUD "Best" readout says metres only; the leaderboard has no device/region
   label; the landing page does not mention the touch controls; `?debug=1` is developer-facing.

House rules that cost real time to learn — do not repeat them:

* **Never regress**: the road's *analytic* normal (not interpolated), the mitred ribbon and its
  triangle winding (`q,q+1,q+3` / `q,q+3,q+2`), `#panel{pointer-events:auto}`, the hotkey guard
  while typing or while a panel is open, and `esc()` on every string interpolated into panel HTML.
* `G` is a top-level `const` — it is **not** on `window`. Use `window.__ready` for readiness.
* A navigation must be awaited with a unique `?r=<timestamp>` marker, otherwise an eval can land on
  the document being replaced (symptom: `getElementById` returning `null`).
* Programmatic `.click()` hides CSS `pointer-events` bugs — use real CDP pointer events
  (`harness.clickEl(selector)`) for anything a human touches.
* The host is shared and busy (load 17–26). Page loads can take 30 s+; kill stale Chrome
  (`ps aux | grep "[c]hrome" | awk '{print $2}' | xargs -r kill -9`) before blaming your code.
  The `archon` CLI takes 6–8 s per call and blocks on a SQLite lock when several processes use it.
* Merging the automated version-bump PR needs `gh pr merge <n> --squash --admin --delete-branch`
  (a PR run cannot approve itself, so GitHub parks it as `action_required` with no checks).

When you finish a slice: commit, push to `main`, watch the CI (it validates, builds, deploys, tags a
release and opens the next bump PR), and verify the live site.
