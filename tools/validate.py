#!/usr/bin/env python3
"""Static validation for the MIDNIGHT RUN single-file build.

- the inline script must parse as valid JavaScript
- the document must be fully self-contained (no network dependencies)
- the expected runtime hooks must be present
"""
import re, subprocess, sys, tempfile, os, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC_PATH = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "index.html")
SRC = SRC_PATH.read_text(encoding="utf-8")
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

# ---- 3b. build artifact matches src/ ----
if (ROOT / 'src').is_dir():
    br = subprocess.run(["python3", str(ROOT / "tools" / "build.py"), "--check"], capture_output=True, text=True)
    if br.returncode != 0:
        fail.append("build check failed: " + ((br.stdout or "") + (br.stderr or "")).strip()[:400])

# ---- 3c. serve.py syntax + client/server constants parity ----
if (ROOT / 'serve.py').is_file():
    cr = subprocess.run(["python3", "-m", "py_compile", str(ROOT / "serve.py")], capture_output=True, text=True)
    if cr.returncode != 0:
        fail.append("serve.py failed to compile: " + (cr.stderr or "")[:400])
    sv = (ROOT / "serve.py").read_text(encoding="utf-8")
    def py_set(name):
        m = re.search(r"VALID_%s\s*=\s*\{([^}]*)\}" % name, sv)
        return set(re.findall(r"'([^']+)'", m.group(1))) if m else set()
    def js_ids(const):
        m = re.search(r"const %s=\[(.*?)\n\];" % const, SRC, re.S)
        return set(re.findall(r"id:'([^']+)'", m.group(1))) if m else set()
    if py_set("CITIES") != js_ids("CITIES"):
        fail.append("CITIES mismatch between serve.py and index.html: %s vs %s" % (sorted(py_set("CITIES")), sorted(js_ids("CITIES"))))
    if py_set("SKINS") != js_ids("SKINS"):
        fail.append("SKINS mismatch between serve.py and index.html: %s vs %s" % (sorted(py_set("SKINS")), sorted(js_ids("SKINS"))))

# ---- 3d. landing.html + duplicate ids + SVG url(#) refs ----
landing = ROOT / "landing.html"
if landing.is_file():
    lh = landing.read_text(encoding="utf-8")
    if "<html" not in lh or "<main" not in lh:
        fail.append("landing.html is missing <html> or <main>")
    for pat in (r'src\s*=\s*["\'](https?:)?//', r'@import\s', r'url\(\s*["\']?(https?:)?//'):
        if re.search(pat, lh):
            fail.append("landing.html references a remote sub-resource")
for name, html in (("index.html", SRC), ("landing.html", landing.read_text(encoding="utf-8") if landing.is_file() else "")):
    if not html:
        continue
    ids = re.findall(r'\bid="([^"]+)"', html)
    dup = sorted({i for i in ids if ids.count(i) > 1})
    if dup:
        fail.append(f"{name} has duplicate ids: {dup}")
    refs = set(re.findall(r'url\(#([^)]+)\)', html))
    for ref in refs:
        if ref not in ids:
            fail.append(f"{name} references missing url(#{ref})")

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
