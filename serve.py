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
WAL = ROOT / 'leaderboard.wal.jsonl'
COMMIT_EVERY = 300.0     # seconds between leaderboard.json commits

os.chdir(ROOT)


ARCHON_TIMEOUT = float(os.environ.get('ARCHON_TIMEOUT', '25'))


def _archon(*args, stdin=None):
    """Run an archon state command. Never blocks forever: a locked or slow
    store must not hang the HTTP request."""
    try:
        return subprocess.run(['archon', 'state', *args], input=stdin, capture_output=True,
                              text=True, cwd=str(ROOT), timeout=ARCHON_TIMEOUT)
    except subprocess.TimeoutExpired:
        return None
    except OSError:
        return None


_lock = threading.Lock()
_board = None            # {'entries': [...], 'revision': n, 'updated': ms}
_persist_lock = threading.Lock()


def _read_store():
    """Read the board straight from the archon store (no cache involved).

    Returns (entries, revision, updated, ok). ok is False when the store could
    not be read - the caller must never treat that as an empty board.
    """
    r = _archon('get', DOC)
    if r is None or r.returncode != 0:
        return [], 0, 0, False
    try:
        j = json.loads(r.stdout)
        value = j.get('value') or {}
        entries = value.get('entries', [])
        revision = j.get('revision', 0)
        updated = value.get('updated', 0)
    except json.JSONDecodeError:
        return [], 0, 0, False
    return entries, revision, updated, True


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
    entries, revision, updated, ok = _read_store()
    with _lock:
        if _board is None:
            if not ok:
                # the store was unreachable: fall back to the journal, never to an empty board
                _board = {'entries': _read_wal(), 'revision': 0, 'updated': 0}
            else:
                _board = {'entries': entries, 'revision': revision, 'updated': updated}
        elif ok:
            _board['revision'] = revision
        # the journal always wins for anything the store has not confirmed yet
        merged = _merge_wal(_board['entries'])
        if merged:
            _board['entries'] = merged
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
            _e, rev, _u, ok = _read_store()
            if not ok:
                time.sleep(0.5)
                continue
            payload = {'entries': entries[:MAX_ENTRIES], 'updated': int(time.time() * 1000)}
            r = _archon('put', DOC, '--if-revision', str(rev), stdin=json.dumps(payload))
            if r is not None and r.returncode == 0:
                with _lock:
                    if _board is not None:
                        _board['revision'] = rev + 1
                        _board['updated'] = payload['updated']
                _trim_wal(payload['entries'])
                return True
            time.sleep(0.3)
    return False


def _read_wal():
    """Entries journalled locally but not yet confirmed in the store."""
    out = []
    try:
        for line in WAL.read_text().splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                e = json.loads(line)
                if isinstance(e, dict) and 'name' in e:
                    out.append(e)
            except json.JSONDecodeError:
                continue
    except OSError:
        pass
    return out


def _append_wal(entry):
    try:
        with WAL.open('a') as f:
            f.write(json.dumps(entry) + '\n')
    except OSError:
        pass


def _merge_wal(stored):
    """Merge journalled entries into the board (they are not in the store yet)."""
    have = {(e.get('name'), e.get('score'), e.get('ts')) for e in stored}
    merged = list(stored)
    for e in _read_wal():
        key = (e.get('name'), e.get('score'), e.get('ts'))
        if key not in have:
            have.add(key)
            merged.append(e)
    merged.sort(key=lambda e: -e.get('score', 0))
    return merged[:MAX_ENTRIES]


def _trim_wal(stored):
    """Drop journalled entries that are now safely in the store."""
    try:
        lines = WAL.read_text().splitlines()
        keep = []
        stored_keys = {(e.get('name'), e.get('score'), e.get('ts')) for e in stored}
        for line in lines:
            line = line.strip()
            if not line:
                continue
            try:
                e = json.loads(line)
            except json.JSONDecodeError:
                continue
            if (e.get('name'), e.get('score'), e.get('ts')) not in stored_keys:
                keep.append(line)
        WAL.write_text('\n'.join(keep) + ('\n' if keep else ''))
    except OSError:
        pass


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
    tmp = p.with_suffix('.json.tmp')
    tmp.write_text(json.dumps(doc, indent=2) + '\n')
    tmp.replace(p)      # atomic


_last_commit = 0.0
_pending = None          # entries that still have to reach the archon store


def _persist_retry_worker():
    """Retry a write that could not reach the store (locked, slow, ...)."""
    global _pending
    while True:
        time.sleep(20)
        with _lock:
            pending = _pending
        if pending is None:
            continue
        if save_board(pending):
            with _lock:
                if _pending is not None and _pending == pending:
                    _pending = None


def _start_retry_worker():
    t = threading.Thread(target=_persist_retry_worker, daemon=True)
    t.start()


def _persist_worker(entries, updated):
    """Push the board into the archon store, mirror it and publish it.

    Always persists the CURRENT board (never the snapshot it was handed) so
    concurrent posts cannot overwrite each other.
    """
    global _pending
    with _lock:
        current = list(_board['entries']) if _board else list(entries)
    if not save_board(current):
        with _lock:
            _pending = current
    else:
        with _lock:
            _pending = None
    write_mirror(current, updated)
    _commit_worker(current, updated)


def _commit_worker(entries, updated):
    """Push the mirrored board to the repository, at most every few minutes."""
    global _last_commit
    if DOC != 'leaderboard':
        return                      # never publish a test document
    now = time.time()
    with _lock:
        if now - _last_commit < COMMIT_EVERY:
            return
        _last_commit = now
    try:
        subprocess.run(['git', 'add', '--', 'leaderboard.json'], cwd=str(ROOT), capture_output=True, timeout=20)
        st = subprocess.run(['git', 'status', '--porcelain', '--', 'leaderboard.json'],
                            cwd=str(ROOT), capture_output=True, text=True, timeout=20)
        if not st.stdout.strip():
            return
        subprocess.run(['git', 'commit', '-m', 'chore: sync leaderboard', '--', 'leaderboard.json'],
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
        try:
            entries, _rev, updated = load_board()
        except Exception:
            entries, updated = [], 0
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
        _append_wal(entry)
        # the archon write and the git publish are slow: do them in the background
        threading.Thread(target=_persist_worker, args=(entries, now), daemon=True).start()
        return self._json({'ok': True, 'entries': entries, 'updated': now})


def main():
    port = int(os.environ.get('PORT', '8090'))
    _start_retry_worker()
    # replay anything the journal still holds (a restart may have interrupted a write)
    pending = _read_wal()
    if pending:
        threading.Thread(target=_persist_worker, args=(pending, int(time.time() * 1000)), daemon=True).start()
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer(('0.0.0.0', port), Handler) as httpd:
        print(f'MIDNIGHT RUN serving {ROOT} on http://0.0.0.0:{port}', flush=True)
        httpd.serve_forever()


if __name__ == '__main__':
    main()
