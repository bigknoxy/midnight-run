#!/usr/bin/env python3
"""
MIDNIGHT RUN — static server with a small leaderboard API.

The game itself is a single self-contained HTML file; this process only
serves it (with caching disabled) and exposes the leaderboard endpoints
that the game talks to:

    GET  /leaderboard.json   -> {endpoint, updated, entries[]}
    GET  /api/leaderboard    -> same
    POST /api/leaderboard    -> {name, score, dist, city, skin}

Scores are stored in the archon durable state store (project scoped,
revision tracked, audited) and mirrored into leaderboard.json so a
static host such as GitHub Pages can serve the same board.
"""
import http.server
import socketserver
import os
import json
import time
import subprocess
import pathlib
import urllib.parse
import threading

ROOT = pathlib.Path(__file__).resolve().parent
DOC = os.environ.get('LEADERBOARD_DOC', 'leaderboard')
MAX_ENTRIES = 50
COMMIT_EVERY = 300.0     # seconds between leaderboard.json commits

os.chdir(ROOT)


def _archon(*args, stdin=None):
    return subprocess.run(['archon', 'state', *args], input=stdin, capture_output=True,
                          text=True, cwd=str(ROOT))


_lock = threading.Lock()
_board = None            # {'entries': [...], 'revision': n, 'updated': ms}
_persist_lock = threading.Lock()


def _read_store():
    """Read the board straight from the archon store (no cache involved)."""
    r = _archon('get', DOC)
    entries, revision, updated = [], 0, 0
    if r.returncode == 0:
        try:
            j = json.loads(r.stdout)
            value = j.get('value') or {}
            entries = value.get('entries', [])
            revision = j.get('revision', 0)
            updated = value.get('updated', 0)
        except json.JSONDecodeError:
            pass
    return entries, revision, updated


def load_board(force=False):
    """Return (entries, revision, updated_ms). Cached: the archon CLI costs ~6s.

    A forced refresh only picks up a newer revision - it never replaces the
    in-memory entries with an older snapshot, so a background write cannot
    roll the board back.
    """
    global _board
    with _lock:
        if _board is not None and not force:
            return _board['entries'], _board['revision'], _board['updated']
    entries, revision, updated = _read_store()
    with _lock:
        if _board is None:
            _board = {'entries': entries, 'revision': revision, 'updated': updated}
        else:
            _board['revision'] = revision
    return _board['entries'], _board['revision'], _board['updated']


def add_entry(entry):
    """Insert a score into the in-memory board and return (entries, updated)."""
    global _board
    now = int(time.time() * 1000)
    load_board()          # make sure the cache holds the stored board first
    with _lock:
        entries = list(_board['entries']) if _board else []
        entries = [e for e in entries
                   if not (e.get('name') == entry.get('name') and e.get('score') == entry.get('score'))]
        entries.append(entry)
        entries.sort(key=lambda e: -e.get('score', 0))
        entries = entries[:MAX_ENTRIES]
        _board = {'entries': entries,
                  'revision': _board['revision'] if _board else 0,
                  'updated': now}
    return entries, now


def save_board(entries):
    """Write the board to the archon store (slow - call from a worker thread)."""
    with _persist_lock:
        for _attempt in range(3):
            _e, rev, _u = _read_store()
            payload = {'entries': entries[:MAX_ENTRIES], 'updated': int(time.time() * 1000)}
            r = _archon('put', DOC, '--if-revision', str(rev), stdin=json.dumps(payload))
            if r.returncode == 0:
                with _lock:
                    if _board is not None:
                        _board['revision'] = rev + 1
                        _board['updated'] = payload['updated']
                return True
            time.sleep(0.3)
    return False


def tunnel_endpoint():
    """The public base URL other devices can post scores to."""
    p = ROOT / 'TUNNEL_URL.txt'
    try:
        u = p.read_text().strip()
        return u if u.startswith('http') else ''
    except OSError:
        return ''


def write_mirror(entries, updated):
    """Mirror the board into the repository so static hosts can serve it."""
    if DOC != 'leaderboard':
        return                      # never publish a test document
    doc = {'endpoint': tunnel_endpoint(), 'updated': updated, 'entries': entries[:MAX_ENTRIES]}
    p = ROOT / 'leaderboard.json'
    p.write_text(json.dumps(doc, indent=2) + '\n')


_last_commit = 0.0


def _persist_worker(entries, updated):
    """Push the board into the archon store, mirror it and publish it."""
    save_board(entries)
    write_mirror(entries, updated)
    _commit_worker(entries, updated)


def _commit_worker(entries, updated):
    """Push the mirrored board to the repository, at most every few minutes."""
    global _last_commit
    now = time.time()
    if now - _last_commit < COMMIT_EVERY:
        return
    _last_commit = now
    try:
        subprocess.run(['git', 'add', 'leaderboard.json'], cwd=str(ROOT), capture_output=True, timeout=20)
        st = subprocess.run(['git', 'status', '--porcelain', 'leaderboard.json'],
                            cwd=str(ROOT), capture_output=True, text=True, timeout=20)
        if not st.stdout.strip():
            return
        subprocess.run(['git', 'commit', '-m', 'chore: sync leaderboard'],
                       cwd=str(ROOT), capture_output=True, timeout=30)
        subprocess.run(['git', 'push', 'origin', 'HEAD:main'],
                       cwd=str(ROOT), capture_output=True, timeout=60)
    except Exception:
        pass


class Handler(http.server.SimpleHTTPRequestHandler):
    server_version = 'MIDNIGHTRUN'

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        super().end_headers()

    def log_message(self, fmt, *a):
        pass

    # ---- helpers ----
    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.end_headers()
        self.wfile.write(body)

    def _board_doc(self):
        entries, _rev, updated = load_board()
        return {'endpoint': tunnel_endpoint(), 'updated': updated, 'entries': entries}

    # ---- routes ----
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Max-Age', '600')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path in ('/leaderboard.json', '/api/leaderboard'):
            return self._json(self._board_doc())
        return super().do_GET()

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        if path != '/api/leaderboard':
            return self.send_error(404)
        try:
            n = int(self.headers.get('Content-Length', 0))
            data = json.loads(self.rfile.read(n) or b'{}')
        except Exception:
            return self._json({'ok': False, 'error': 'bad json'}, 400)
        try:
            name = str(data.get('name', 'ANON'))[:12].upper() or 'ANON'
            score = int(data.get('score', 0))
            dist = int(data.get('dist', 0))
        except Exception:
            return self._json({'ok': False, 'error': 'bad fields'}, 400)
        if score < 0 or dist < 0:
            return self._json({'ok': False, 'error': 'bad values'}, 400)
        entry = {'name': name, 'score': score, 'dist': dist,
                 'city': str(data.get('city', ''))[:16],
                 'skin': str(data.get('skin', ''))[:16],
                 'ts': int(time.time() * 1000)}
        entries, now = add_entry(entry)
        # the archon write and the git publish are slow: do them in the background
        threading.Thread(target=_persist_worker, args=(entries, now), daemon=True).start()
        return self._json({'ok': True, 'entries': entries, 'updated': now})


def main():
    port = int(os.environ.get('PORT', '8090'))
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer(('0.0.0.0', port), Handler) as httpd:
        print(f'MIDNIGHT RUN serving {ROOT} on http://0.0.0.0:{port}', flush=True)
        httpd.serve_forever()


if __name__ == '__main__':
    main()
