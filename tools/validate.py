#!/usr/bin/env python3
"""Static validation for the MIDNIGHT RUN single-file build.

- the inline script must parse as valid JavaScript
- the document must be fully self-contained (no network dependencies)
- the expected runtime hooks must be present
"""
import re, subprocess, sys, tempfile, os, pathlib

SRC = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "index.html").read_text(encoding="utf-8")
fail = []

# ---- 1. inline script parses ----
m = re.search(r"<script>(.*?)</script>", SRC, re.S)
if not m:
    fail.append("no inline <script> block found")
else:
    js = m.group(1)
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False, encoding="utf-8") as f:
        f.write(js); tmp = f.name
    r = subprocess.run(["node", "--check", tmp], capture_output=True, text=True)
    os.unlink(tmp)
    if r.returncode != 0:
        fail.append("inline script failed to parse:\n" + r.stderr[:800])

# ---- 2. self-contained: no remote sub-resources ----
remote = []
for pat in (r'src\s*=\s*["\'](https?:)?//', r'href\s*=\s*["\'](https?:)?//',
            r'@import\s', r'url\(\s*["\']?(https?:)?//'):
    for hit in re.finditer(pat, SRC):
        line = SRC[:hit.start()].count("\n") + 1
        remote.append(f"line {line}: {hit.group(0)!r}")
if remote:
    fail.append("external resource reference(s):\n  " + "\n  ".join(remote))

# ---- 3. required runtime pieces ----
required = {
    "webgl context": r"getContext\(\s*['\"]webgl",
    "shader program": r"createProgram|compileShader",
    "requestAnimationFrame loop": r"requestAnimationFrame\s*\(\s*loop",
    "audio synthesis": r"createOscillator|AudioContext",
    "canvas element": r"<canvas",
    "resize handling": r"addEventListener\(\s*['\"]resize",
}
for label, pat in required.items():
    if not re.search(pat, SRC):
        fail.append(f"missing {label}")

# ---- 4. sanity: size + balanced script tags ----
if len(SRC) < 40000:
    fail.append(f"file suspiciously small ({len(SRC)} bytes)")
if SRC.count("<script>") != SRC.count("</script>"):
    fail.append("unbalanced <script> tags")

if fail:
    print("VALIDATION FAILED")
    for f in fail:
        print("  -", f)
    sys.exit(1)
print(f"validation OK ({len(SRC):,} bytes, self-contained, {SRC.count('<script>')} inline script)")
