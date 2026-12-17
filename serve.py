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
import tempfile
import re

ROOT = pathlib.Path(__file__).resolve().parent
DOC = os.environ.get('LEADERBOARD_DOC', 'leaderboard')
MAX_ENTRIES = 50
MAX_BODY = 4096
# One journal per document: a test document must never touch the live journal.
WAL = pathlib.Path(os.environ.get(
    'LEADERBOARD_WAL',
    str(ROOT / ('leaderboard.wal.jsonl' if DOC == 'leaderboard' else f'{DOC}.wal.jsonl'))))
COMMIT_EVERY = 300.0     # seconds between leaderboard.json commits

VALID_CITIES = {'neo', 'kowloon', 'shibuya', 'offshore'}
VALID_SKINS = {'noir', 'vapor', 'ember', 'ghost', 'toxic'}
# Plausibility bounds for public submissions (deliberately generous: a normal
# run is ~2.4 score/m plus near-miss bonuses).
MAX_DIST = 10_000_000
MAX_SCORE = 100_000_000
MAX_SCORE_PER_M = 200
MAX_SCORE_BONUS = 10_000


def _env_num(name, default):
    try:
        return float(os.environ.get(name, default))
    except (TypeError, ValueError):
        return float(default)


RATE_LIMIT_MAX = int(_env_num('LEADERBOARD_RATE_LIMIT_MAX', 30))
RATE_LIMIT_WINDOW = _env_num('LEADERBOARD_RATE_LIMIT_WINDOW', 60)
LOGGING = os.environ.get('LEADERBOARD_LOG', '1').lower() not in ('0', 'false', 'no', 'off', '')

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


_lock = threading.Lock()          # guards _board / _board_seq / _pending
_rate_lock = threading.Lock()
_rate_hits = {}
_metrics = {'requests': 0, 'posts': 0, 'rejected': 0, 'rate_limited': 0, 'duplicates': 0}
_wal_lock = threading.Lock()      # guards every read/write/trim of the WAL file
_load_lock = threading.Lock()     # serialises store reads (the CLI is slow and lock-hungry)
_persist_lock = threading.Lock()  # serialises store writes, mirroring and WAL trimming
_board = None            # {'entries': [...], 'revision': n, 'updated': ms, 'store_loaded': bool}
_board_seq = 0           # bumped on every accepted post
_pending = False         # True when the latest board may not be in the store yet


def _score(e):
    v = e.get('score', 0) if isinstance(e, dict) else 0
    if isinstance(v, bool):
        return 0
    try:
        return int(v)
    except (TypeError, ValueError, OverflowError):
        return 0


def _ts(e):
    v = e.get('ts', 0) if isinstance(e, dict) else 0
    if isinstance(v, bool):
        return 0
    try:
        return int(v)
    except (TypeError, ValueError, OverflowError):
        return 0


def _key(e):
    """Unified dedup identity: the same player with the same score is one row."""
    return (e.get('name'), _score(e))


def _wal_id(e):
    """Exact journal line identity, including the timestamp."""
    return (e.get('name'), _score(e), _ts(e))


def _merge_entries(*lists):
    """De-duplicate by (name, score), keep the newest ts, sort and trim."""
    by = {}
    for lst in lists:
        for e in lst or ():
            if not isinstance(e, dict) or 'name' not in e:
                continue
            k = _key(e)
            prev = by.get(k)
            if prev is None or _ts(e) >= _ts(prev):
                by[k] = e
    out = sorted(by.values(), key=lambda e: (-_score(e), str(e.get('name') or '')))
    return out[:MAX_ENTRIES]


def _read_store():
    """Read the board straight from the archon store (no cache involved).

    Returns (entries, revision, updated, ok). ok is False when the store could
    not be read - the caller must never treat that as an empty board. A missing
    document is reported as ok=True with revision 0 (archon creates on rev 0).
    """
    r = _archon('get', DOC)
    if r is None or r.returncode != 0:
        return [], 0, 0, False
    try:
        j = json.loads(r.stdout)
        value = j.get('value') or {}
        if not isinstance(value, dict):
            return [], 0, 0, False
        entries = value.get('entries', [])
        if not isinstance(entries, list):
            return [], 0, 0, False
        revision = int(j.get('revision', 0) or 0)
        updated = int(value.get('updated', 0) or 0)
    except (json.JSONDecodeError, TypeError, ValueError):
        return [], 0, 0, False
    return entries, revision, updated, True


def load_board(force=False):
    """Return (entries, revision, updated_ms). Cached: the archon CLI costs ~6s.

    A failed store read never locks the cache: the next call retries the store.
    A merge is always performed so journalled / in-memory scores are never lost.
    """
    global _board
    with _lock:
        if _board is not None and _board.get('store_loaded') and not force:
            return list(_board['entries']), _board['revision'], _board['updated']
    with _load_lock:
        with _lock:
            if _board is not None and _board.get('store_loaded') and not force:
                return list(_board['entries']), _board['revision'], _board['updated']
        entries, revision, updated, ok = _read_store()
        wal = _read_wal()
        with _lock:
            if _board is None:
                _board = {'entries': [], 'revision': 0, 'updated': 0, 'store_loaded': False}
            if ok:
                _board['entries'] = _merge_entries(entries, _board['entries'], wal)
                _board['revision'] = revision
                _board['updated'] = max(_board.get('updated') or 0, updated or 0)
                _board['store_loaded'] = True
            else:
                _board['entries'] = _merge_entries(_board['entries'], wal)
            return list(_board['entries']), _board['revision'], _board['updated']


def add_entry(entry):
    """Insert a score into the in-memory board and return (entries, updated)."""
    global _board, _board_seq
    now = int(time.time() * 1000)
    load_board()          # make sure the cache holds the stored board first
    _append_wal(entry)    # durable before we acknowledge the post
    with _lock:
        if _board is None:
            _board = {'entries': [], 'revision': 0, 'updated': 0, 'store_loaded': False}
        entries = _merge_entries(_board['entries'], [entry])
        _board['entries'] = entries
        _board['updated'] = now
        _board_seq += 1
        return list(entries), now


def save_board():
    """Persist the CURRENT board to archon, mirror it and publish it.

    Must be called from a worker thread. The board is snapshotted and merged
    inside _persist_lock, so concurrent workers can never overwrite newer
    scores with an older snapshot.
    """
    global _board_seq, _pending
    persisted = False
    with _persist_lock:
        with _lock:
            if _board is None:
                return False
            current = list(_board['entries'])
            updated = _board['updated']
        for _attempt in range(3):
            stored, rev, _stored_updated, ok = _read_store()
            if not ok:
                time.sleep(0.5)
                continue
            wal_snapshot = _read_wal()
            with _lock:
                latest = list(_board['entries']) if _board else current
                latest_seq = _board_seq
                latest_updated = _board['updated'] if _board else updated
            payload_entries = _merge_entries(stored, latest, wal_snapshot)
            payload = {'entries': payload_entries,
                       'updated': max(int(time.time() * 1000), latest_updated or 0)}
            r = _archon('put', DOC, '--if-revision', str(rev), stdin=json.dumps(payload))
            if r is not None and r.returncode == 0:
                with _lock:
                    if _board is not None:
                        _board['revision'] = rev + 1
                        _board['updated'] = max(_board['updated'] or 0, payload['updated'])
                        # the store may hold scores this process has not seen yet
                        # (e.g. after a transient startup read failure): merge them in
                        _board['entries'] = _merge_entries(payload_entries, _board['entries'])
                        _board['store_loaded'] = True
                _trim_wal(wal_snapshot)
                write_mirror(payload_entries, payload['updated'])
                with _lock:
                    # only clear the pending flag if no newer post arrived
                    _pending = _board_seq != latest_seq
                persisted = True
                break
            time.sleep(0.3)
        if not persisted:
            with _lock:
                latest = list(_board['entries']) if _board else current
                latest_updated = _board['updated'] if _board else updated
                _pending = True
            # keep the static mirror current even while the store is unavailable
            write_mirror(latest, latest_updated)
            return False
    # git add/commit/push can take up to ~2 minutes: never hold the persist lock
    threading.Thread(target=_commit_worker, daemon=True).start()
    return True


def _read_wal():
    """Entries journalled locally but not yet confirmed in the store."""
    with _wal_lock:
        try:
            text = WAL.read_text()
        except OSError:
            return []
    out = []
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            e = json.loads(line)
            if isinstance(e, dict) and 'name' in e:
                out.append(e)
        except json.JSONDecodeError:
            continue
    return out


def _append_wal(entry):
    with _wal_lock:
        try:
            with WAL.open('a') as f:
                f.write(json.dumps(entry) + '\n')
                f.flush()
                os.fsync(f.fileno())
        except OSError:
            pass


def _trim_wal(snapshot):
    """Drop exactly the journalled lines that were snapshotted before a
    successful PUT (atomic). Lines appended during the PUT stay for the next
    save; scores that fell outside the top-50 are dropped too, so the journal
    cannot grow without bound."""
    ids = {_wal_id(e) for e in (snapshot or [])}
    if not ids:
        return
    with _wal_lock:
        try:
            lines = WAL.read_text().splitlines()
        except OSError:
            return
        keep = []
        for line in lines:
            line = line.strip()
            if not line:
                continue
            try:
                e = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not isinstance(e, dict) or _wal_id(e) not in ids:
                keep.append(line)
        try:
            _atomic_write(WAL, '\n'.join(keep) + ('\n' if keep else ''))
        except OSError:
            pass


def _atomic_write(path, text):
    fd, tmp = tempfile.mkstemp(prefix=path.name + '.', suffix='.tmp', dir=str(path.parent))
    try:
        with os.fdopen(fd, 'w') as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        try:
            if os.path.exists(tmp):
                os.unlink(tmp)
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
    try:
        _atomic_write(ROOT / 'leaderboard.json', json.dumps(doc, indent=2) + '\n')
    except OSError:
        pass


_last_commit = 0.0


def _persist_retry_worker():
    """Retry a write that could not reach the store (locked, slow, ...)."""
    while True:
        time.sleep(20)
        with _lock:
            pending = _pending
        if not pending:
            continue
        save_board()


_persist_event = threading.Event()


def _persist_loop():
    """Single coalescing persist worker: many concurrent posts collapse into
    one or two saves instead of unbounded parallel Archon writes."""
    while True:
        _persist_event.wait()
        _persist_event.clear()
        while True:
            save_board()
            if not _persist_event.is_set():
                break


def _start_retry_worker():
    threading.Thread(target=_persist_retry_worker, daemon=True).start()
    threading.Thread(target=_persist_loop, daemon=True).start()


def _persist_worker(entries=None, updated=None):
    """Request a coalesced background persist after an accepted POST."""
    _persist_event.set()


def _startup_sync():
    """Load the store first, then replay any journalled scores. Never the reverse:
    replaying the journal before loading the store would overwrite the board."""
    load_board()
    if _read_wal():
        save_board()


def _commit_worker():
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


def sanitise_submission(data):
    """Validate and normalise a POST body. Returns (entry, error, status)."""
    if not isinstance(data, dict):
        return None, 'bad json', 400
    raw_name = data.get('name', '')
    raw_name = raw_name if isinstance(raw_name, str) else ''
    name = re.sub(r'[^A-Z0-9 _-]', '', raw_name.upper()).strip()[:12] or 'ANON'
    raw_score = data.get('score', 0)
    raw_dist = data.get('dist', 0)
    if isinstance(raw_score, bool) or isinstance(raw_dist, bool):
        return None, 'bad fields', 400
    try:
        score = int(raw_score)
        dist = int(raw_dist)
    except (TypeError, ValueError, OverflowError):
        return None, 'bad fields', 400
    if score < 0 or dist < 0:
        return None, 'bad values', 400
    if score > MAX_SCORE or dist > MAX_DIST:
        return None, 'bad values', 400
    if score > dist * MAX_SCORE_PER_M + MAX_SCORE_BONUS:
        return None, 'implausible score', 400
    raw_city = data.get('city', '')
    raw_skin = data.get('skin', '')
    city = raw_city.strip().lower() if isinstance(raw_city, str) else ''
    skin = raw_skin.strip().lower() if isinstance(raw_skin, str) else ''
    city = city if city in VALID_CITIES else ''
    skin = skin if skin in VALID_SKINS else ''
    raw_daily = data.get('daily', '')
    daily = raw_daily.strip() if isinstance(raw_daily, str) and re.match(r'^\d{4}-\d{2}-\d{2}$', raw_daily.strip()) else ''
    raw_sid = data.get('submission_id', '')
    sid = re.sub(r'[^A-Za-z0-9_-]', '', raw_sid)[:64] if isinstance(raw_sid, str) else ''
    entry = {'name': name, 'score': score, 'dist': dist,
             'city': city, 'skin': skin, 'ts': int(time.time() * 1000)}
    if daily:
        entry['daily'] = daily
    if sid:
        entry['submission_id'] = sid
    return entry, None, 200


def _rate_allowed(ip):
    if RATE_LIMIT_MAX <= 0:
        return True
    now = time.time()
    with _rate_lock:
        hits = _rate_hits.setdefault(ip, [])
        cutoff = now - RATE_LIMIT_WINDOW
        hits[:] = [t for t in hits if t > cutoff]
        if len(hits) >= RATE_LIMIT_MAX:
            return False
        hits.append(now)
        if len(_rate_hits) > 500:
            for k in [k for k, v in _rate_hits.items() if not v or v[-1] <= cutoff]:
                _rate_hits.pop(k, None)
        return True


def _bump_metric(name, n=1):
    with _lock:
        _metrics[name] = _metrics.get(name, 0) + n


# Explicit static allowlist: unlike SimpleHTTPRequestHandler this never serves
# .git/, serve.py, journals, or anything else in the repository.
STATIC = {
    '/': ('index.html', 'text/html; charset=utf-8'),
    '/index.html': ('index.html', 'text/html; charset=utf-8'),
    '/game.html': ('index.html', 'text/html; charset=utf-8'),
    '/midnight-run.html': ('index.html', 'text/html; charset=utf-8'),
    '/landing.html': ('landing.html', 'text/html; charset=utf-8'),
    '/README.md': ('README.md', 'text/markdown; charset=utf-8'),
    '/HANDOFF.md': ('HANDOFF.md', 'text/markdown; charset=utf-8'),
    '/CHANGELOG.md': ('CHANGELOG.md', 'text/markdown; charset=utf-8'),
    '/docs/screenshot.jpg': ('docs/screenshot.jpg', 'image/jpeg'),
}


class Handler(http.server.BaseHTTPRequestHandler):
    server_version = 'MIDNIGHTRUN'

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        super().end_headers()

    def log_message(self, fmt, *a):
        pass

    # ---- helpers ----
    def _json(self, obj, code=200):
        _bump_metric('requests')
        if LOGGING and self.command in ('GET', 'POST'):
            path = urllib.parse.urlparse(self.path).path
            if path.startswith('/api/') or path == '/leaderboard.json':
                print(f'MIDNIGHT RUN {self.command} {path} {code}', flush=True)
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.end_headers()
        self.wfile.write(body)

    def _serve_static(self, rel, ctype):
        try:
            data = (ROOT / rel).read_bytes()
        except OSError:
            return self.send_error(404)
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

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
        if path == '/api/health':
            with _lock:
                b = _board
                data = {'ok': True, 'doc': DOC,
                        'entries': len(b['entries']) if b else 0,
                        'store_loaded': bool(b and b.get('store_loaded')),
                        'revision': b['revision'] if b else 0,
                        'pending': bool(_pending), 'metrics': dict(_metrics)}
            return self._json(data)
        if path in STATIC:
            rel, ctype = STATIC[path]
            return self._serve_static(rel, ctype)
        return self.send_error(404)

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        if path != '/api/leaderboard':
            return self.send_error(404)
        _bump_metric('posts')
        ip = self.headers.get('CF-Connecting-IP') or self.client_address[0]
        if not _rate_allowed(ip):
            _bump_metric('rate_limited')
            _bump_metric('rejected')
            return self._json({'ok': False, 'error': 'rate limited'}, 429)
        try:
            n = int(self.headers.get('Content-Length', ''))
        except (TypeError, ValueError):
            _bump_metric('rejected')
            return self._json({'ok': False, 'error': 'bad length'}, 400)
        if n <= 0 or n > MAX_BODY:
            _bump_metric('rejected')
            return self._json({'ok': False, 'error': 'bad length'}, 413 if n > MAX_BODY else 400)
        try:
            data = json.loads(self.rfile.read(n))
        except Exception:
            _bump_metric('rejected')
            return self._json({'ok': False, 'error': 'bad json'}, 400)
        entry, err, code = sanitise_submission(data)
        if err:
            _bump_metric('rejected')
            return self._json({'ok': False, 'error': err}, code)
        # idempotent replays: the same submission_id never creates a second row
        sid = entry.get('submission_id')
        if sid:
            load_board()
            duplicate = None
            with _lock:
                if _board:
                    for e in _board['entries']:
                        if e.get('submission_id') == sid:
                            _metrics['duplicates'] = _metrics.get('duplicates', 0) + 1
                            duplicate = {'ok': True, 'entries': list(_board['entries']),
                                         'updated': _board['updated'], 'duplicate': True}
                            break
            if duplicate is not None:
                return self._json(duplicate)
        entries, now = add_entry(entry)
        # the archon write and the git publish are slow: do them in the background
        _persist_worker()
        return self._json({'ok': True, 'entries': entries, 'updated': now})


def main():
    port = int(os.environ.get('PORT', '8090'))
    _start_retry_worker()
    # Load the store and replay the journal in the background (store first!).
    threading.Thread(target=_startup_sync, daemon=True).start()
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer(('0.0.0.0', port), Handler) as httpd:
        httpd.daemon_threads = True
        print(f'MIDNIGHT RUN serving {ROOT} on http://0.0.0.0:{port}', flush=True)
        httpd.serve_forever()


if __name__ == '__main__':
    main()
